/**
 * Faculty workspace routes.
 * Phase 3: real assignment lookups for the Excel Sync UI.
 * Phase 4: overview aggregates, subject roster, student detail, eligibility recalc.
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { calculateStudentSubjectEligibility } from '../services/eligibilityEngine.js';
import { writeAudit } from '../services/auditService.js';
import { syncSemestersOnRead } from '../services/googleSheetsSync.js';

const router = Router();

type RosterStatus = 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'DATA_PENDING' | 'NOT_EVALUATED';

interface RosterStudent {
  id: string;
  enrollment_number: string;
  full_name: string;
  mst: Record<string, number>;
  mst_max: number;
  mst_final: number | null;
  assignments: Array<{ name: string; marks: number | null; status: string }>;
  assignments_completed: number;
  assignments_total: number;
  attendance_total: number | null;
  attendance_present: number | null;
  attendance_pct: number | null;
  eligibility: RosterStatus;
  deficiencies: Array<{ criterion: string; required: string; actual: string }>;
  extra_work_required: boolean;
  recalculated_at: string | null;
  clearance_stage: string | null;
  clearance_remarks: string | null;
  clearance_stale_reason: string | null;
  clearance_verified_at: string | null;
  sheet_data?: any;
}

/**
 * Faculty may read a subject×section only if assigned. HOD has department-wide
 * read authority. Resource identity is resolved from the DB, never the wire.
 */
async function isAssignedToSubject(user: AuthenticatedRequest['user'], subjectId: string, sectionId: string): Promise<boolean> {
  if (!user) return false;
  if (user.roles.includes('HOD')) return true;
  if (!user.facultyProfileId) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM faculty_subject_assignments
      WHERE faculty_id = $1 AND subject_id = $2 AND section_id = $3 LIMIT 1`,
    [user.facultyProfileId, subjectId, sectionId]
  );
  return rows.length > 0;
}

async function loadAssignmentContext(subjectId: string, sectionId: string): Promise<{
  subject_id: string; subject_code: string; subject_name: string; credits: number;
  section_id: string; section_name: string; session_name: string; semester_name: string; semester_number: number;
  min_attendance_pct: number | null; min_mst_marks: number | null;
  required_assignments: number | null; max_mst_marks: number | null;
} | null> {
  const { rows } = await db.query(
    `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name, s.credits,
            sec.id AS section_id, sec.name AS section_name,
            sess.session_name, sem.name AS semester_name, sem.semester_number,
            pv.min_attendance_pct, pv.min_mst_marks, pv.required_assignments, pv.max_mst_marks
       FROM subjects s
       JOIN sections sec ON sec.id = $2
       JOIN semesters sem ON sem.id = s.semester_id
       JOIN academic_sessions sess ON sess.id = s.session_id
       LEFT JOIN eligibility_policy_versions pv ON pv.id = s.current_policy_version_id
      WHERE s.id = $1 AND s.status = 'ACTIVE'
      LIMIT 1`,
    [subjectId, sectionId]
  );
  return rows[0] ?? null;
}

async function resolveFacultySemesters(
  user: AuthenticatedRequest['user'],
  scopeAll: boolean
): Promise<number[]> {
  if (!user) return [];
  if (scopeAll && user.roles.includes('HOD')) return [7, 5];
  if (!user.facultyProfileId) return user.roles.includes('HOD') ? [7, 5] : [];
  const { rows } = await db.query<{ semester_number: number }>(
    `SELECT DISTINCT sem.semester_number
       FROM faculty_subject_assignments fsa
       JOIN subjects s ON s.id = fsa.subject_id AND s.status = 'ACTIVE'
       JOIN academic_sessions sess ON sess.id = s.session_id AND sess.is_active = TRUE
       JOIN semesters sem ON sem.id = s.semester_id
      WHERE fsa.faculty_id = $1`,
    [user.facultyProfileId]
  );
  return rows.map((r) => Number(r.semester_number)).filter((n) => Number.isFinite(n));
}

function effectiveAttendancePct(total: unknown, present: unknown, storedPct: unknown): number | null {
  if (total !== null && total !== undefined && Number(total) > 0 && present !== null && present !== undefined) {
    return Math.round((Number(present) / Number(total)) * 10000) / 100;
  }
  if (storedPct !== null && storedPct !== undefined) return Number(storedPct);
  return null;
}

// ---------------------------------------------------------------- overview ---
router.get('/overview', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const isHod = req.user!.roles.includes('HOD');
      const scopeAll = isHod && req.query.scope === 'all';
      const facultySemesters = await resolveFacultySemesters(req.user, scopeAll);
      await syncSemestersOnRead(facultySemesters, req.query.refresh === '1', 'faculty_overview');
      const params: any[] = [];
      let sql = `
        SELECT fsa.id AS assignment_id, fsa.subject_id, s.code AS subject_code, s.name AS subject_name,
               s.credits, fsa.section_id, sec.name AS section_name,
               sess.session_name, sem.name AS semester_name,
               u.full_name AS faculty_name,
               pv.min_attendance_pct, pv.min_mst_marks, pv.required_assignments, pv.max_mst_marks,
               count(DISTINCT st.id) FILTER (WHERE st.status = 'ACTIVE')::int AS student_count,
               count(DISTINCT er.student_id) FILTER (WHERE er.status = 'ELIGIBLE')::int AS eligible_count,
               count(DISTINCT er.student_id) FILTER (WHERE er.status = 'NOT_ELIGIBLE')::int AS not_eligible_count,
               count(DISTINCT er.student_id) FILTER (WHERE er.status = 'DATA_PENDING')::int AS data_pending_count,
               count(DISTINCT er.student_id)::int AS evaluated_count,
               count(DISTINCT sc.student_id) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale_count,
               count(DISTINCT sc.student_id) FILTER (WHERE sc.faculty_stage IN ('VERIFIED','FORWARDED'))::int AS verified_count
          FROM faculty_subject_assignments fsa
          JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
          JOIN users u ON u.id = fp.user_id
          JOIN subjects s ON s.id = fsa.subject_id AND s.status = 'ACTIVE'
          JOIN sections sec ON sec.id = fsa.section_id
          JOIN academic_sessions sess ON sess.id = s.session_id AND sess.is_active = TRUE
          JOIN semesters sem ON sem.id = s.semester_id
          LEFT JOIN eligibility_policy_versions pv ON pv.id = s.current_policy_version_id
          LEFT JOIN students st ON st.section_id = fsa.section_id AND st.status = 'ACTIVE'
          LEFT JOIN eligibility_results er ON er.student_id = st.id AND er.subject_id = fsa.subject_id
          LEFT JOIN subject_clearances sc ON sc.student_id = st.id AND sc.subject_id = fsa.subject_id
         WHERE 1 = 1`;
      if (!scopeAll) {
        if (req.user!.facultyProfileId) {
          params.push(req.user!.facultyProfileId);
          sql += ` AND fsa.faculty_id = $${params.length}`;
        } else if (!isHod) {
          sql += ` AND 1 = 0`;
        }
      }
      sql += `
         GROUP BY fsa.id, fsa.subject_id, s.code, s.name, s.credits, fsa.section_id, sec.name,
                  sess.session_name, sem.name, u.full_name, pv.min_attendance_pct, pv.min_mst_marks,
                  pv.required_assignments, pv.max_mst_marks
         ORDER BY s.code, sec.name`;

      const { rows } = await db.query(sql, params);
      const pairSubjectIds = rows.map((r: any) => r.subject_id);
      const pairSectionIds = rows.map((r: any) => r.section_id);

      // Query section performance averages & top performers scoped strictly to assigned (subject_id, section_id) pairs
      let sectionStatsMap = new Map<string, any>();
      let topPerformers: any[] = [];
      let attentionStudents: any[] = [];
      let lastSyncTime: string | null = null;

      if (pairSubjectIds.length > 0) {
        const [statsRes, topRes, attRes, syncRes] = await Promise.all([
          db.query(
            `WITH pairs AS (
               SELECT DISTINCT unnest($1::uuid[]) AS subject_id, unnest($2::uuid[]) AS section_id
             )
             SELECT ssr.subject_id, st.section_id,
                    round(avg(ssr.mst_best_marks), 2)::float as avg_scaled_mst,
                    max(ssr.mst_best_marks)::float as max_scaled_mst,
                    round(avg(ssr.attendance_pct), 2)::float as avg_att_pct,
                    count(DISTINCT st.id) FILTER (WHERE ssr.mst_best_marks >= 7)::int as mst_pass_count
               FROM student_subject_records ssr
               JOIN students st ON st.id = ssr.student_id AND st.status = 'ACTIVE'
               JOIN pairs p ON p.subject_id = ssr.subject_id AND p.section_id = st.section_id
              GROUP BY ssr.subject_id, st.section_id`,
            [pairSubjectIds, pairSectionIds]
          ),
          db.query(
            `WITH pairs AS (
               SELECT DISTINCT unnest($1::uuid[]) AS subject_id, unnest($2::uuid[]) AS section_id
             )
             SELECT st.enrollment_number, st.full_name, s.code as subject_code, sec.name as section_name,
                    ssr.mst_best_marks, ssr.sheet_data
               FROM student_subject_records ssr
               JOIN students st ON st.id = ssr.student_id AND st.status = 'ACTIVE'
               JOIN pairs p ON p.subject_id = ssr.subject_id AND p.section_id = st.section_id
               JOIN subjects s ON s.id = ssr.subject_id
               JOIN sections sec ON sec.id = st.section_id
              WHERE ssr.mst_best_marks IS NOT NULL
              ORDER BY ssr.mst_best_marks DESC, st.enrollment_number
              LIMIT 5`,
            [pairSubjectIds, pairSectionIds]
          ),
          db.query(
            `WITH pairs AS (
               SELECT DISTINCT unnest($1::uuid[]) AS subject_id, unnest($2::uuid[]) AS section_id
             )
             SELECT st.enrollment_number, st.full_name, s.code as subject_code, sec.name as section_name,
                    ssr.mst_best_marks, ssr.sheet_data
               FROM student_subject_records ssr
               JOIN students st ON st.id = ssr.student_id AND st.status = 'ACTIVE'
               JOIN pairs p ON p.subject_id = ssr.subject_id AND p.section_id = st.section_id
               JOIN subjects s ON s.id = ssr.subject_id
               JOIN sections sec ON sec.id = st.section_id
              WHERE ssr.mst_best_marks IS NULL OR ssr.mst_best_marks < 7
              ORDER BY ssr.mst_best_marks ASC NULLS FIRST, st.enrollment_number
              LIMIT 5`,
            [pairSubjectIds, pairSectionIds]
          ),
          db.query(
            `SELECT created_at FROM audit_logs WHERE action = 'GOOGLE_SHEETS_SYNC' ORDER BY created_at DESC LIMIT 1`
          ),
        ]);

        for (const s of statsRes.rows) {
          sectionStatsMap.set(`${s.subject_id}_${s.section_id}`, s);
        }
        topPerformers = topRes.rows;
        attentionStudents = attRes.rows;
        lastSyncTime = syncRes.rows[0]?.created_at ?? null;
      }

      const assignments = rows.map((r: any) => {
        const stat = sectionStatsMap.get(`${r.subject_id}_${r.section_id}`);
        return {
          ...r,
          student_count: Number(r.student_count ?? 0),
          eligible_count: Number(r.eligible_count ?? 0),
          not_eligible_count: Number(r.not_eligible_count ?? 0),
          data_pending_count: Number(r.data_pending_count ?? 0),
          evaluated_count: Number(r.evaluated_count ?? 0),
          not_evaluated_count: Math.max(0, Number(r.student_count ?? 0) - Number(r.evaluated_count ?? 0)),
          stale_count: Number(r.stale_count ?? 0),
          verified_count: Number(r.verified_count ?? 0),
          avg_scaled_mst: stat?.avg_scaled_mst ?? 0,
          max_scaled_mst: stat?.max_scaled_mst ?? 0,
          avg_att_pct: stat?.avg_att_pct ?? 0,
          mst_pass_count: stat?.mst_pass_count ?? 0,
        };
      });

      res.json({
        assignments,
        top_performers: topPerformers,
        attention_students: attentionStudents,
        last_sync_time: lastSyncTime,
        totals: {
          assignments: assignments.length,
          subjects: new Set(assignments.map((a: any) => a.subject_id)).size,
          student_records: assignments.reduce((n: number, a: any) => n + a.student_count, 0),
          eligible: assignments.reduce((n: number, a: any) => n + a.eligible_count, 0),
          not_eligible: assignments.reduce((n: number, a: any) => n + a.not_eligible_count, 0),
          data_pending: assignments.reduce((n: number, a: any) => n + a.data_pending_count, 0),
          not_evaluated: assignments.reduce((n: number, a: any) => n + a.not_evaluated_count, 0),
          stale: assignments.reduce((n: number, a: any) => n + a.stale_count, 0),
          mst_passed: assignments.reduce((n: number, a: any) => n + (a.mst_pass_count ?? 0), 0),
        },
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------------ roster ---
router.get('/subjects/:subjectId/students', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const subjectId = String(req.params.subjectId);
      const sectionId = String(req.query.sectionId || '');
      if (!sectionId) { res.status(400).json({ error: 'sectionId is required.' }); return; }
      if (!(await isAssignedToSubject(req.user, subjectId, sectionId))) {
        res.status(403).json({ error: 'You are not assigned to this subject and section.' });
        return;
      }

      const context = await loadAssignmentContext(subjectId, sectionId);
      if (!context) { res.status(404).json({ error: 'Subject/section not found in the active session.' }); return; }

      await syncSemestersOnRead(
        [Number(context.semester_number)],
        req.query.refresh === '1',
        'faculty_subject'
      );

      const { rows: students } = await db.query<{ id: string; enrollment_number: string; full_name: string }>(
        `SELECT id, enrollment_number, full_name
           FROM students
          WHERE section_id = $1 AND status = 'ACTIVE'
          ORDER BY enrollment_number`,
        [sectionId]
      );
      const ids = students.map((s) => s.id);

      const [mstRows, asgRows, ssrRows, erRows, clearanceRows] = await Promise.all([
        db.query(
          `SELECT student_id, exam_name, marks_obtained, max_marks
             FROM mst_records WHERE subject_id = $1 AND student_id = ANY($2::uuid[])`,
          [subjectId, ids]
        ),
        db.query(
          `SELECT student_id, assignment_name, marks_obtained, status
             FROM assignment_records WHERE subject_id = $1 AND student_id = ANY($2::uuid[])
            ORDER BY assignment_name`,
          [subjectId, ids]
        ),
        db.query(
          `SELECT student_id, attendance_total, attendance_present, attendance_pct, sheet_data
             FROM student_subject_records WHERE subject_id = $1 AND student_id = ANY($2::uuid[])`,
          [subjectId, ids]
        ),
        db.query(
          `SELECT student_id, status, deficient_criteria, mst_final_marks,
                  assignments_completed, assignments_required, extra_work_required, recalculated_at
             FROM eligibility_results WHERE subject_id = $1 AND student_id = ANY($2::uuid[])`,
          [subjectId, ids]
        ),
        db.query(
          `SELECT student_id, faculty_stage, remarks, stale_reason, verified_at
             FROM subject_clearances WHERE subject_id = $1 AND student_id = ANY($2::uuid[])`,
          [subjectId, ids]
        ),
      ]);

      const mstByStudent = new Map<string, Record<string, number>>();
      const mstMaxByStudent = new Map<string, number>();
      for (const row of mstRows.rows as any[]) {
        const current = mstByStudent.get(row.student_id) ?? {};
        current[String(row.exam_name)] = Number(row.marks_obtained);
        mstByStudent.set(row.student_id, current);
        mstMaxByStudent.set(row.student_id, Number(row.max_marks) || Number(context.max_mst_marks) || 25);
      }

      const asgByStudent = new Map<string, Array<{ name: string; marks: number | null; status: string }>>();
      for (const row of asgRows.rows as any[]) {
        const list = asgByStudent.get(row.student_id) ?? [];
        list.push({
          name: String(row.assignment_name),
          marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
          status: String(row.status),
        });
        asgByStudent.set(row.student_id, list);
      }

      const ssrByStudent = new Map<string, any>();
      for (const row of ssrRows.rows as any[]) ssrByStudent.set(row.student_id, row);

      const erByStudent = new Map<string, any>();
      for (const row of erRows.rows as any[]) erByStudent.set(row.student_id, row);

      const clearanceByStudent = new Map<string, any>();
      for (const row of clearanceRows.rows as any[]) clearanceByStudent.set(row.student_id, row);

      const roster: RosterStudent[] = students.map((s) => {
        const mst = mstByStudent.get(s.id) ?? {};
        const assignments = asgByStudent.get(s.id) ?? [];
        const ssr = ssrByStudent.get(s.id);
        const er = erByStudent.get(s.id);
        const clearance = clearanceByStudent.get(s.id);
        const attendancePct = effectiveAttendancePct(ssr?.attendance_total, ssr?.attendance_present, ssr?.attendance_pct);
        const completed = assignments.filter((a) => a.status === 'COMPLETED' || (a.marks !== null && a.marks > 0)).length;
        const status: RosterStatus = er?.status ?? 'NOT_EVALUATED';
        return {
          id: s.id,
          enrollment_number: s.enrollment_number,
          full_name: s.full_name,
          mst,
          mst_max: mstMaxByStudent.get(s.id) ?? (Number(context.max_mst_marks) || 25),
          mst_final: er?.mst_final_marks === null || er?.mst_final_marks === undefined ? null : Number(er.mst_final_marks),
          assignments,
          assignments_completed: completed,
          assignments_total: assignments.length,
          attendance_total: ssr?.attendance_total === null || ssr?.attendance_total === undefined ? null : Number(ssr.attendance_total),
          attendance_present: ssr?.attendance_present === null || ssr?.attendance_present === undefined ? null : Number(ssr.attendance_present),
          attendance_pct: attendancePct,
          eligibility: status,
          deficiencies: Array.isArray(er?.deficient_criteria) ? er.deficient_criteria : [],
          extra_work_required: !!er?.extra_work_required,
          recalculated_at: er?.recalculated_at ?? null,
          clearance_stage: clearance?.faculty_stage ?? null,
          clearance_remarks: clearance?.remarks ?? null,
          clearance_stale_reason: clearance?.stale_reason ?? null,
          clearance_verified_at: clearance?.verified_at ?? null,
          sheet_data: ssr?.sheet_data ?? null,
        };
      });

      const requested = String(req.query.status || '').toUpperCase();
      const filtered = requested
        ? roster.filter((r) => r.eligibility === requested)
        : roster;

      res.json({
        subject: context,
        students: filtered,
        summary: {
          total: roster.length,
          eligible: roster.filter((r) => r.eligibility === 'ELIGIBLE').length,
          not_eligible: roster.filter((r) => r.eligibility === 'NOT_ELIGIBLE').length,
          data_pending: roster.filter((r) => r.eligibility === 'DATA_PENDING').length,
          not_evaluated: roster.filter((r) => r.eligibility === 'NOT_EVALUATED').length,
          extra_work_required: roster.filter((r) => r.extra_work_required).length,
        },
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------ recalculation ---
router.post('/subjects/:subjectId/recalculate', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const subjectId = String(req.params.subjectId);
      const sectionId = String(req.body?.sectionId || '');
      if (!sectionId) { res.status(400).json({ error: 'sectionId is required.' }); return; }
      if (!(await isAssignedToSubject(req.user, subjectId, sectionId))) {
        res.status(403).json({ error: 'You are not assigned to this subject and section.' });
        return;
      }

      const { rows: students } = await db.query<{ id: string }>(
        `SELECT id FROM students WHERE section_id = $1 AND status = 'ACTIVE' ORDER BY enrollment_number`,
        [sectionId]
      );
      if (students.length === 0) {
        res.json({ recalculated: 0, statuses: { ELIGIBLE: 0, NOT_ELIGIBLE: 0, DATA_PENDING: 0 } });
        return;
      }

      const statuses = { ELIGIBLE: 0, NOT_ELIGIBLE: 0, DATA_PENDING: 0 };
      let recalculated = 0;
      for (let i = 0; i < students.length; i += 8) {
        await Promise.all(students.slice(i, i + 8).map(async (s) => {
          try {
            const outcome = await calculateStudentSubjectEligibility(s.id, subjectId);
            if (outcome) {
              recalculated++;
              if (outcome.status === 'ELIGIBLE') statuses.ELIGIBLE++;
              else if (outcome.status === 'NOT_ELIGIBLE') statuses.NOT_ELIGIBLE++;
              else statuses.DATA_PENDING++;
            }
          } catch {
            // Per-student failure must not abort the whole recalculation.
          }
        }));
      }

      await writeAudit({
        actorId: req.user!.id,
        actorRole: req.user!.roles[0],
        action: 'ELIGIBILITY_RECALCULATED',
        entityType: 'subject',
        entityId: subjectId,
        newValue: { sectionId, recalculated, statuses },
        reason: 'Manual roster recalculation',
        ipAddress: req.ip,
      });

      res.json({ recalculated, statuses });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------- student detail ---
router.get('/students/:studentId', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      const subjectId = String(req.query.subjectId || '');
      if (!subjectId) { res.status(400).json({ error: 'subjectId is required.' }); return; }

      const { rows: studentRows } = await db.query(
        `SELECT st.id, st.enrollment_number, st.full_name, st.email,
                sec.id AS section_id, sec.name AS section_name,
                sem.name AS semester_name, sess.session_name
           FROM students st
           LEFT JOIN sections sec ON sec.id = st.section_id
           LEFT JOIN semesters sem ON sem.id = st.semester_id
           LEFT JOIN academic_sessions sess ON sess.id = st.session_id
          WHERE st.id = $1`,
        [studentId]
      );
      const student = studentRows[0];
      if (!student) { res.status(404).json({ error: 'Student not found.' }); return; }
      if (!student.section_id || !(await isAssignedToSubject(req.user, subjectId, student.section_id))) {
        res.status(403).json({ error: 'You are not assigned to this student\'s subject/section.' });
        return;
      }

      const context = await loadAssignmentContext(subjectId, student.section_id);
      if (!context) { res.status(404).json({ error: 'Subject not found in the active session.' }); return; }

      const [mst, assignments, ssr, er, clearance] = await Promise.all([
        db.query(
          `SELECT exam_name, marks_obtained, max_marks, updated_at
             FROM mst_records WHERE student_id = $1 AND subject_id = $2 ORDER BY exam_name`,
          [studentId, subjectId]
        ),
        db.query(
          `SELECT assignment_name, marks_obtained, status, updated_at
             FROM assignment_records WHERE student_id = $1 AND subject_id = $2 ORDER BY assignment_name`,
          [studentId, subjectId]
        ),
        db.query(
          `SELECT attendance_total, attendance_present, attendance_pct, sheet_data, source_updated_at, updated_at
             FROM student_subject_records WHERE student_id = $1 AND subject_id = $2`,
          [studentId, subjectId]
        ),
        db.query(
          `SELECT status, deficient_criteria, mst_final_marks, assignments_completed, assignments_required,
                  extra_work_required, recalculated_at
             FROM eligibility_results WHERE student_id = $1 AND subject_id = $2`,
          [studentId, subjectId]
        ),
        db.query(
          `SELECT id, faculty_stage, eligibility_status, verified_at, remarks, stale_reason, updated_at
             FROM subject_clearances WHERE student_id = $1 AND subject_id = $2`,
          [studentId, subjectId]
        ),
      ]);

      const attendance = ssr.rows[0] ?? null;
      res.json({
        student,
        subject: context,
        mst: mst.rows,
        assignments: assignments.rows,
        attendance: attendance
          ? {
              ...attendance,
              effective_pct: effectiveAttendancePct(attendance.attendance_total, attendance.attendance_present, attendance.attendance_pct),
            }
          : null,
        eligibility: er.rows[0] ?? null,
        clearance: clearance.rows[0] ?? null,
        sheet_data: attendance?.sheet_data ?? null,
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------- assignment lookup ---
router.get('/my-assignments', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const isHod = req.user!.roles.includes('HOD');
      const scopeAll = isHod && req.query.scope === 'all';
      const params: any[] = [];
      let sql = `
        SELECT fsa.id AS assignment_id,
               fsa.subject_id, s.code AS subject_code, s.name AS subject_name, s.credits,
               fsa.section_id, sec.name AS section_name,
               sess.session_name, sem.name AS semester_name,
               u.full_name AS faculty_name,
               count(DISTINCT st.id) FILTER (WHERE st.status='ACTIVE') AS student_count,
               pv.min_attendance_pct, pv.min_mst_marks, pv.required_assignments, pv.max_mst_marks
          FROM faculty_subject_assignments fsa
          JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
          JOIN users u ON u.id = fp.user_id
          JOIN subjects s   ON s.id = fsa.subject_id AND s.status='ACTIVE'
          JOIN sections sec ON sec.id = fsa.section_id
          JOIN academic_sessions sess ON sess.id = s.session_id
          JOIN semesters sem ON sem.id = s.semester_id
          LEFT JOIN eligibility_policy_versions pv ON pv.id = s.current_policy_version_id
          LEFT JOIN students st ON st.section_id = fsa.section_id AND st.status='ACTIVE'
         WHERE (sess.is_active = TRUE)`;
      if (!scopeAll) {
        if (req.user!.facultyProfileId) {
          sql += ` AND fsa.faculty_id = $${params.length + 1}`;
          params.push(req.user!.facultyProfileId);
        } else if (!isHod) {
          sql += ` AND 1 = 0`;
        }
      }
      sql += `
         GROUP BY fsa.id, fsa.subject_id, s.code, s.name, s.credits, fsa.section_id, sec.name,
                  sess.session_name, sem.name, u.full_name, pv.min_attendance_pct, pv.min_mst_marks,
                  pv.required_assignments, pv.max_mst_marks
         ORDER BY s.code, sec.name`;

      const { rows } = await db.query(sql, params);
      res.json({ assignments: rows });
    } catch (err) { next(err); }
  });

export default router;
