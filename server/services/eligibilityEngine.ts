/**
 * Eligibility engine (Postgres port of the legacy SQLite engine).
 * Deterministic: aggregates raw records → evaluates the subject's ACTIVE
 * policy version → upserts eligibility_results (policy snapshot pinned).
 * Triggered after every Excel sync and any manual academic write.
 */
import db from '../db/db.js';

let cachedMinAttendancePct: { value: number; expiresAt: number } | null = null;

export function invalidateAttendanceCriteriaCache(): void {
  cachedMinAttendancePct = null;
}

/**
 * Resolves active department minimum attendance percentage (default 75).
 * Reads `system_settings['attendance_criteria']`, falling back to active
 * `eligibility_policy_versions.min_attendance_pct`. Cached for 60s.
 */
export async function getMinimumAttendancePct(): Promise<number> {
  if (cachedMinAttendancePct && cachedMinAttendancePct.expiresAt > Date.now()) {
    return cachedMinAttendancePct.value;
  }
  try {
    const { rows: setRows } = await db.query(
      `SELECT value FROM system_settings WHERE key = 'attendance_criteria' LIMIT 1`
    );
    const rawSet = setRows[0]?.value?.min_attendance_pct;
    const setNum = Number(rawSet);
    if (Number.isFinite(setNum) && setNum >= 0 && setNum <= 100) {
      cachedMinAttendancePct = { value: setNum, expiresAt: Date.now() + 60_000 };
      return setNum;
    }

    const { rows: polRows } = await db.query(
      `SELECT min_attendance_pct FROM eligibility_policy_versions WHERE is_active = TRUE ORDER BY version DESC LIMIT 1`
    );
    const polNum = Number(polRows[0]?.min_attendance_pct);
    const resolved = Number.isFinite(polNum) && polNum >= 0 && polNum <= 100 ? polNum : 75;
    cachedMinAttendancePct = { value: resolved, expiresAt: Date.now() + 60_000 };
    return resolved;
  } catch {
    return 75;
  }
}

/** Parses positive numeric remaining fee amount from raw sheet text (e.g. "37600", "37,600", "₹600"). */
export function parseRemainingFeeAmount(feeRaw: unknown): number {
  const cleaned = String(feeRaw ?? '')
    .trim()
    .replace(/^(?:rs\.?|inr|₹)\s*/i, '')
    .replace(/[,\s]/g, '');
  if (!cleaned || !/^\d+(?:\.\d+)?$/.test(cleaned)) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Resolves total remaining dues consistently across TG, HOD, and Student views:
 * explicit dues columns first, falling back to numeric `sheet_data.fee_raw` when fees are not Nil.
 */
export function effectiveTotalDues(tgRow: {
  fees_cleared?: boolean | null;
  library_dues?: unknown;
  hostel_dues?: unknown;
  transport_dues?: unknown;
  other_dues?: unknown;
  sheet_data?: any;
} | null | undefined): number {
  if (!tgRow) return 0;
  const sum = [tgRow.library_dues, tgRow.hostel_dues, tgRow.transport_dues, tgRow.other_dues].reduce<number>(
    (acc, val) => acc + (val === null || val === undefined || val === '' ? 0 : Number(val) || 0),
    0
  );
  if (sum > 0) return sum;
  if (tgRow.fees_cleared === true) return 0;
  return parseRemainingFeeAmount(tgRow.sheet_data?.fee_raw);
}

type Method = 'BEST' | 'AVERAGE' | 'LATEST' | 'TOTAL';

export interface Deficiency {
  criterion: string;
  required: string;
  actual: string;
}

export interface Sem7TgSubjectStatus {
  isProject: boolean;
  cleared: boolean;
  assignmentsCompleted: number;
  assignmentsRequired: number;
  labsCompleted: number;
  labsRequired: number;
  additionalCompleted: number;
  additionalRequired: number;
  finalSubmit: string | null;
  attPa: string | null;
  missingReasons: string[];
}

/**
 * Evaluates 7th Sem TG subject readiness directly from sheet_data:
 * - AD701..AD703: Assignments (5/5), Lab records (10/10), Additional Assessment (5/5 units).
 * - AD706 (Major Project): Final Submit recorded.
 */
export function evaluateSem7TgSubjectStatus(
  code: string,
  name: string | null | undefined,
  sheetData: any
): Sem7TgSubjectStatus {
  const upperCode = String(code || '').toUpperCase();
  const isProject = Boolean(
    upperCode === 'AD706' || /project/i.test(String(name || '')) || sheetData?.is_major_project === true
  );
  if (isProject) {
    const finalSubmit = String(sheetData?.final_submit ?? '').trim() || null;
    const attPa = String(sheetData?.attendance_pa ?? sheetData?.section ?? '').trim().toUpperCase() || null;
    const cleared = Boolean(finalSubmit);
    return {
      isProject: true,
      cleared,
      assignmentsCompleted: 0,
      assignmentsRequired: 0,
      labsCompleted: 0,
      labsRequired: 0,
      additionalCompleted: 0,
      additionalRequired: 0,
      finalSubmit,
      attPa,
      missingReasons: cleared ? [] : ['Major Project Pending'],
    };
  }

  const assignmentsCompleted = Number(sheetData?.assignments_completed ?? 0);
  const assignmentsRequired = 5;
  const labsCompleted = Number(sheetData?.lab_completed ?? 0);
  const labsRequired = 10;
  const units: any[] = Array.isArray(sheetData?.additional_assessment?.units)
    ? sheetData.additional_assessment.units
    : [];
  const additionalCompleted = units.filter(
    (u) => u && u.marks !== null && u.marks !== undefined && Number(u.marks) > 0
  ).length;
  const additionalRequired = 5;

  const missingReasons: string[] = [];
  if (assignmentsCompleted < assignmentsRequired) missingReasons.push(`Assign ${assignmentsCompleted}/${assignmentsRequired}`);
  if (labsCompleted < labsRequired) missingReasons.push(`Labs ${labsCompleted}/${labsRequired}`);
  if (additionalCompleted < additionalRequired) missingReasons.push(`Add. Assess ${additionalCompleted}/${additionalRequired}`);

  return {
    isProject: false,
    cleared: missingReasons.length === 0,
    assignmentsCompleted,
    assignmentsRequired,
    labsCompleted,
    labsRequired,
    additionalCompleted,
    additionalRequired,
    finalSubmit: null,
    attPa: null,
    missingReasons,
  };
}

/**
 * Evaluates all Sem 7 TG prerequisites required before marking "No Dues Form = Yes"
 * or forwarding a student to HOD: Fee Nil (₹0 dues), Total Attendance >= minAttPct,
 * RGPV/PUT Cleared, Internship status recorded, and all Sem 7 subjects cleared.
 */
export function getSem7MasterMissingPrerequisites(
  tgRow: {
    fees_cleared?: boolean | null;
    pua_cleared?: boolean | null;
    erp_attendance_pct?: unknown;
    erp_attendance_present?: unknown;
    erp_attendance_total?: unknown;
    library_dues?: unknown;
    hostel_dues?: unknown;
    transport_dues?: unknown;
    other_dues?: unknown;
    sheet_data?: any;
  } | null | undefined,
  subjectRows: Array<{ code: string; name?: string | null; sheet_data?: any }>,
  minAttPct: number
): string[] {
  const missing: string[] = [];

  if (tgRow?.fees_cleared !== true) {
    const rem = effectiveTotalDues(tgRow);
    missing.push(rem > 0 ? `Fee Nil (₹${rem} due)` : 'Fee Nil');
  } else if (effectiveTotalDues(tgRow) > 0) {
    missing.push(`Clear Dues (₹${effectiveTotalDues(tgRow)})`);
  }

  let attPct: number | null = null;
  const totalAtt = Number(tgRow?.erp_attendance_total);
  const presAtt = Number(tgRow?.erp_attendance_present);
  if (
    tgRow?.erp_attendance_total !== null && tgRow?.erp_attendance_total !== undefined &&
    tgRow?.erp_attendance_present !== null && tgRow?.erp_attendance_present !== undefined &&
    Number.isFinite(totalAtt) && totalAtt > 0 && Number.isFinite(presAtt)
  ) {
    attPct = Math.round((presAtt / totalAtt) * 10000) / 100;
  } else if (tgRow?.erp_attendance_pct !== null && tgRow?.erp_attendance_pct !== undefined) {
    const rawPct = Number(tgRow.erp_attendance_pct);
    if (Number.isFinite(rawPct)) attPct = rawPct;
  }
  if (attPct === null || attPct < minAttPct) {
    missing.push(
      attPct === null ? `Attendance ≥ ${minAttPct}%` : `Attendance ≥ ${minAttPct}% (currently ${attPct}%)`
    );
  }

  if (tgRow?.pua_cleared !== true) {
    missing.push('RGPV / PUT Cleared');
  }

  const internRaw = String(tgRow?.sheet_data?.internship_status ?? '').trim();
  if (!internRaw) {
    missing.push('Internship Status');
  }

  if (!subjectRows || subjectRows.length === 0) {
    missing.push('No active Sem 7 subjects found');
  } else {
    for (const sub of subjectRows) {
      const code = String(sub.code || '').toUpperCase();
      const res = evaluateSem7TgSubjectStatus(code, sub.name, sub.sheet_data);
      if (!res.cleared) {
        missing.push(`${code} (${res.missingReasons.join(', ')})`);
      }
    }
  }

  return missing;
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
      ssr.attendance_total, ssr.attendance_present, ssr.attendance_pct, ssr.sheet_data,
      s.name AS subject_name, s.code AS subject_code, s.credits,
      sem.semester_number,
      pv.id AS policy_version_id,
      pv.min_attendance_pct, pv.min_mst_marks, pv.max_mst_marks,
      pv.mst_calc_method, pv.required_assignments, pv.assignment_completion_pct
    FROM student_subject_records ssr
    JOIN subjects s   ON s.id  = ssr.subject_id
    JOIN semesters sem ON sem.id = s.semester_id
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

  const hasAnyData = mstRows.length > 0 || assignmentsTotal > 0;

  const isSem7 = Number(ctx.semester_number) === 7;
  const sheetData: any = ctx.sheet_data ?? null;
  const isMajorProject = Boolean(
    sheetData?.is_major_project === true || ctx.subject_code?.toUpperCase() === 'AD706'
  );

  // ---- Evaluate criteria (subject MST + Assignments only; overall attendance lives in TG final sheet)
  const deficiencies: Deficiency[] = [];
  let status: EligibilityOutcome['status'];

  if (isSem7 && isMajorProject) {
    // 7th Sem AD706 Major Project: evaluated directly from Attendance (P/A) & Final Submit columns
    const finalSubmit = String(sheetData?.final_submit ?? '').trim();
    const attPa = String(sheetData?.attendance_pa ?? sheetData?.section ?? '').trim().toUpperCase();
    if (finalSubmit) {
      status = 'ELIGIBLE';
    } else if (attPa) {
      deficiencies.push({
        criterion: 'PROJECT',
        required: 'Final Submit',
        actual: attPa === 'A' ? 'Absent / Pending Submit' : 'Pending Submit',
      });
      status = 'NOT_ELIGIBLE';
    } else {
      status = 'DATA_PENDING';
    }
  } else {
    if (hasAnyData && ctx.policy_version_id) {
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

    if (isSem7) {
      // Sem 7 requires both MST I & MST II to be entered in Google Sheet before a subject becomes ELIGIBLE
      const mst1Entered = Boolean(
        sheetData?.mst_1 && (
          sheetData.mst_1.has_marks === true ||
          sheetData.mst_1.co1 !== null ||
          sheetData.mst_1.co2 !== null ||
          (sheetData.mst_1.total_28 !== null && Number(sheetData.mst_1.total_28) > 0) ||
          String(sheetData.mst_1.present ?? '').trim() !== ''
        )
      );
      const mst2Entered = Boolean(
        sheetData?.mst_2 && (
          sheetData.mst_2.has_marks === true ||
          sheetData.mst_2.co3 !== null ||
          sheetData.mst_2.co4 !== null ||
          sheetData.mst_2.co5 !== null ||
          (sheetData.mst_2.total_42 !== null && Number(sheetData.mst_2.total_42) > 0) ||
          String(sheetData.mst_2.present ?? '').trim() !== ''
        )
      );

      if (!hasAnyData) {
        status = 'DATA_PENDING';
      } else if (deficiencies.length > 0) {
        // Numeric deficiency (e.g. Assignments 0/5 or MST marks short)
        if (!mst2Entered) {
          deficiencies.push({
            criterion: 'MST II',
            required: 'Marks entered in sheet',
            actual: 'Awaiting MST II',
          });
        }
        status = 'NOT_ELIGIBLE';
      } else if (!mst1Entered || !mst2Entered) {
        // Passes so far, but MST II (or MST I) marks haven't been conducted/entered yet
        if (!mst2Entered) {
          deficiencies.push({
            criterion: 'MST II',
            required: 'Marks entered in sheet',
            actual: 'Awaiting MST II',
          });
        }
        if (!mst1Entered) {
          deficiencies.push({
            criterion: 'MST I',
            required: 'Marks entered in sheet',
            actual: 'Awaiting MST I',
          });
        }
        status = 'DATA_PENDING';
      } else {
        status = 'ELIGIBLE';
      }
    } else {
      // Sem 5 logic preserved 100% unchanged
      if (!hasAnyData) status = 'DATA_PENDING';
      else if (deficiencies.length === 0) status = 'ELIGIBLE';
      else status = 'NOT_ELIGIBLE';
    }
  }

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
