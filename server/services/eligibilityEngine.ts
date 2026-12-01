/**
 * Eligibility engine (Postgres port of the legacy SQLite engine).
 * Deterministic: aggregates raw records → evaluates the subject's ACTIVE
 * policy version → upserts eligibility_results (policy snapshot pinned).
 * Triggered after every Excel sync and any manual academic write.
 */
import db from '../db/db.js';

type Method = 'BEST' | 'AVERAGE' | 'LATEST' | 'TOTAL';

export interface Deficiency {
  criterion: string;
  required: string;
  actual: string;
}

export interface EligibilityOutcome {
  studentId: string;
  subjectId: string;
  policyVersionId: string | null;
  attendancePct: number | null;
  mstFinal: number | null;
  mstMax: number | null;
  assignmentsCompleted: number;
  assignmentsRequired: number;
  assignmentsTotal: number;
  status: 'DATA_PENDING' | 'DATA_AVAILABLE' | 'ELIGIBLE' | 'NOT_ELIGIBLE';
  deficiencies: Deficiency[];
  extraWorkRequired: boolean;
}

export async function calculateStudentSubjectEligibility(
  studentId: string,
  subjectId: string
): Promise<EligibilityOutcome | null> {
  const { rows: rows } = await db.query(
    `
    SELECT
      ssr.attendance_total, ssr.attendance_present, ssr.attendance_pct,
      s.name AS subject_name, s.code AS subject_code, s.credits,
      pv.id AS policy_version_id,
      pv.min_attendance_pct, pv.min_mst_marks, pv.max_mst_marks,
      pv.mst_calc_method, pv.required_assignments, pv.assignment_completion_pct
    FROM student_subject_records ssr
    JOIN subjects s   ON s.id  = ssr.subject_id
    LEFT JOIN eligibility_policy_versions pv ON pv.id = s.current_policy_version_id
    WHERE ssr.student_id = $1 AND ssr.subject_id = $2
    `,
    [studentId, subjectId]
  );
  const ctx = rows[0];
  if (!ctx) return null;

  const { rows: mstRows } = await db.query(
    `SELECT exam_name, marks_obtained, max_marks FROM mst_records
      WHERE student_id = $1 AND subject_id = $2 ORDER BY exam_name`,
    [studentId, subjectId]
  );

  const { rows: assignmentRows } = await db.query(
    `SELECT assignment_name, marks_obtained, status FROM assignment_records
      WHERE student_id = $1 AND subject_id = $2`,
    [studentId, subjectId]
  );

  // ---- MST aggregation (support SISTec scaled MST /20 and raw MST /28)
  let mstFinal: number | null = null;
  let mstMax: number = Number(ctx.max_mst_marks) || 20;
  if (mstRows.length > 0) {
    const scaledRow = mstRows.find((r) => r.exam_name === 'MST (Scaled)');
    if (scaledRow) {
      mstFinal = Number(scaledRow.marks_obtained);
      mstMax = Number(scaledRow.max_marks) || 20;
    } else {
      mstMax = Number(mstRows[0].max_marks) || mstMax;
      const marks = mstRows.map((r) => Number(r.marks_obtained));
      const method = (ctx.mst_calc_method || 'BEST') as Method;
      if (method === 'BEST') mstFinal = Math.max(...marks);
      else if (method === 'AVERAGE') mstFinal = marks.reduce((a, b) => a + b, 0) / marks.length;
      else if (method === 'TOTAL') mstFinal = marks.reduce((a, b) => a + b, 0);
      else mstFinal = marks[marks.length - 1]; // LATEST by exam order
    }
    mstFinal = Math.round(mstFinal * 100) / 100;
  }

  // ---- Attendance aggregation (totals authoritative; pct fallback)
  let attendancePct: number | null = null;
  if (ctx.attendance_total !== null && Number(ctx.attendance_total) > 0 && ctx.attendance_present !== null) {
    const total = Number(ctx.attendance_total);
    const present = Number(ctx.attendance_present);
    attendancePct = Math.round((present / total) * 10000) / 100;
  } else if (ctx.attendance_pct !== null && ctx.attendance_pct !== undefined) {
    attendancePct = Number(ctx.attendance_pct);
  }

  // ---- Assignment aggregation (mark>0 or explicit COMPLETED)
  const assignmentsTotal = assignmentRows.length;
  const assignmentsCompleted = assignmentRows.filter(
    (a) => a.status === 'COMPLETED' || (a.marks_obtained !== null && Number(a.marks_obtained) > 0)
  ).length;

  const assignmentsRequired = ctx.required_assignments ?? 0;

  const hasAnyData = mstRows.length > 0 || assignmentsTotal > 0 || attendancePct !== null;

  // ---- Evaluate criteria (from ACTIVE policy version; absent policy → no hard gates)
  const deficiencies: Deficiency[] = [];
  if (hasAnyData && ctx.policy_version_id) {
    const minAtt = Number(ctx.min_attendance_pct ?? 75);
    if (attendancePct !== null && attendancePct < minAtt) {
      deficiencies.push({ criterion: 'ATTENDANCE', required: `${minAtt}%`, actual: `${attendancePct}%` });
    }

    // Pure lab and project subjects do not have MST exam requirements
    const isLab = Number(ctx.credits) <= 2 || /lab|project/i.test(ctx.subject_name || '') || /lab|project/i.test(ctx.subject_code || '');
    if (!isLab) {
      const minMst = Number(ctx.min_mst_marks ?? 7);
      if (mstFinal === null || mstFinal < minMst) {
        deficiencies.push({
          criterion: 'MST',
          required: `${minMst}/${mstMax}`,
          actual: mstFinal === null ? 'not recorded' : `${mstFinal}`,
        });
      }
    }

    if (!isLab && assignmentsRequired > 0 && assignmentsCompleted < assignmentsRequired) {
      deficiencies.push({
        criterion: 'ASSIGNMENTS',
        required: `${assignmentsRequired} completed`,
        actual: `${assignmentsCompleted}/${assignmentsTotal}`,
      });
    }
  }

  let status: EligibilityOutcome['status'];
  if (!hasAnyData) status = 'DATA_PENDING';
  else if (deficiencies.length === 0) status = 'ELIGIBLE';
  else status = 'NOT_ELIGIBLE';

  const extraWorkRequired = status === 'NOT_ELIGIBLE' && deficiencies.some(
    (d) => d.criterion === 'MST' || d.criterion === 'ASSIGNMENTS'
  );

  const outcome: EligibilityOutcome = {
    studentId,
    subjectId,
    policyVersionId: ctx.policy_version_id,
    attendancePct,
    mstFinal,
    mstMax,
    assignmentsCompleted,
    assignmentsRequired,
    assignmentsTotal,
    status,
    deficiencies,
    extraWorkRequired,
  };

  // ---- Upsert snapshot
  await db.query(
    `
    INSERT INTO eligibility_results
      (id, student_id, subject_id, policy_version_id, attendance_pct, mst_final_marks,
       assignments_completed, assignments_required, status, deficient_criteria,
       extra_work_required, recalculated_at)
    VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
    ON CONFLICT (student_id, subject_id) DO UPDATE SET
      policy_version_id   = EXCLUDED.policy_version_id,
      attendance_pct      = EXCLUDED.attendance_pct,
      mst_final_marks     = EXCLUDED.mst_final_marks,
      assignments_completed = EXCLUDED.assignments_completed,
      assignments_required  = EXCLUDED.assignments_required,
      status              = EXCLUDED.status,
      deficient_criteria  = EXCLUDED.deficient_criteria,
      extra_work_required = EXCLUDED.extra_work_required,
      recalculated_at     = now()
    `,
    [
      crypto.randomUUID(),
      studentId,
      subjectId,
      outcome.policyVersionId,
      outcome.attendancePct,
      outcome.mstFinal,
      outcome.assignmentsCompleted,
      outcome.assignmentsRequired,
      outcome.status,
      JSON.stringify(outcome.deficiencies),
      outcome.extraWorkRequired,
    ]
  );

  return outcome;
}

/** Batch wrapper for a section×subject (used by imports and reports). */
export async function recalcSubjectEligibility(studentIds: string[], subjectId: string): Promise<void> {
  for (const sid of studentIds) {
    await calculateStudentSubjectEligibility(sid, subjectId);
  }
}
