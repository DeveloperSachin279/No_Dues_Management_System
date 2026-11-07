/**
 * TG (Teacher Guardian) workspace routes — Phase 5.
 * Read-only views over TG-owned overall data + academic clearance status.
 * Data entry remains Excel-first (`POST /api/excel/tg/upload`).
 * Authority is always resolved from tg_section_assignments / tg_student_assignments.
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

async function activeSession(): Promise<string | null> {
  const { rows } = await db.query(`SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`);
  return rows[0]?.id ?? null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Active students this TG may see. HOD gets the whole active session. */
function assignedStudentsSql(user: AuthenticatedRequest['user'], params: any[], sessionId: string): string {
  if (user!.roles.includes('HOD')) {
    params.push(sessionId);
    return `SELECT st.id, st.section_id
              FROM students st
             WHERE st.status = 'ACTIVE' AND st.session_id = $${params.length}`;
  }
  params.push(sessionId, user!.facultyProfileId);
  return `SELECT DISTINCT st.id, st.section_id
            FROM students st
           WHERE st.status = 'ACTIVE' AND st.session_id = $${params.length - 1}
             AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                           WHERE tsa.tg_id = $${params.length}
                             AND tsa.section_id = st.section_id
                             AND tsa.session_id = $${params.length - 1})
               OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                           WHERE tga.tg_id = $${params.length}
                             AND tga.student_id = st.id
                             AND tga.session_id = $${params.length - 1}))`;
}

async function canAccessStudent(user: AuthenticatedRequest['user'], studentId: string, sessionId: string): Promise<boolean> {
  if (!user) return false;
  if (user.roles.includes('HOD')) return true;
  if (!user.facultyProfileId) return false;
  const { rows } = await db.query(
    `SELECT 1
       FROM students st
      WHERE st.id = $1 AND st.status = 'ACTIVE' AND st.session_id = $2
        AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                      WHERE tsa.tg_id = $3 AND tsa.section_id = st.section_id AND tsa.session_id = $2)
          OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                      WHERE tga.tg_id = $3 AND tga.student_id = st.id AND tga.session_id = $2))
      LIMIT 1`,
    [studentId, sessionId, user.facultyProfileId]
  );
  return rows.length > 0;
}

interface TgRecordRow {
  id: string;
  student_id: string;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: string | number | null;
  fees_cleared: boolean | null;
  library_dues: string | number | null;
  hostel_dues: string | number | null;
  transport_dues: string | number | null;
  other_dues: string | number | null;
  tg_remarks: string | null;
  source_import_id: string | null;
  updated_at: string;
}

function money(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function effectivePct(row: TgRecordRow | undefined): number | null {
  if (!row) return null;
  const total = row.erp_attendance_total === null ? null : Number(row.erp_attendance_total);
  const present = row.erp_attendance_present === null ? null : Number(row.erp_attendance_present);
  if (total !== null && total > 0 && present !== null) return Math.round((present / total) * 10000) / 100;
  if (row.erp_attendance_pct === null || row.erp_attendance_pct === undefined) return null;
  return Number(row.erp_attendance_pct);
}

function dataStatus(row: TgRecordRow | undefined): 'MISSING' | 'PARTIAL' | 'COMPLETE' {
  if (!row) return 'MISSING';
  const complete =
    row.fees_cleared !== null &&
    row.erp_attendance_total !== null && row.erp_attendance_present !== null &&
    row.library_dues !== null && row.hostel_dues !== null &&
    row.transport_dues !== null && row.other_dues !== null;
  return complete ? 'COMPLETE' : 'PARTIAL';
}

// ---------------------------------------------------------------- overview ---
router.get('/overview', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const isHod = req.user!.roles.includes('HOD');
      const aParams: any[] = [];
      const assigned = assignedStudentsSql(req.user, aParams, sessionId);
      const assignedParams = [...aParams];

      const { rows: aggregates } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT count(*)::int AS total,
                count(tg.id)::int AS entered,
                count(*) FILTER (WHERE tg.id IS NOT NULL
                  AND tg.fees_cleared IS NOT NULL
                  AND tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL
                  AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                  AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL)::int AS complete,
                count(*) FILTER (WHERE tg.id IS NOT NULL
                  AND NOT (tg.fees_cleared IS NOT NULL
                  AND tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL
                  AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                  AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL))::int AS partial,
                count(*) FILTER (WHERE tg.id IS NULL)::int AS missing,
                count(*) FILTER (WHERE tg.fees_cleared = TRUE)::int AS fees_cleared,
                count(*) FILTER (WHERE (coalesce(tg.library_dues,0) + coalesce(tg.hostel_dues,0)
                                      + coalesce(tg.transport_dues,0) + coalesce(tg.other_dues,0)) > 0)::int AS outstanding,
                coalesce(sum(coalesce(tg.library_dues,0) + coalesce(tg.hostel_dues,0)
                           + coalesce(tg.transport_dues,0) + coalesce(tg.other_dues,0)),0)::numeric AS total_dues,
                round(avg(tg.erp_attendance_pct) FILTER (WHERE tg.erp_attendance_pct IS NOT NULL), 2) AS avg_erp_pct,
                count(*) FILTER (WHERE tg.tg_remarks IS NOT NULL AND btrim(tg.tg_remarks) <> '')::int AS with_remarks
           FROM assigned a
           LEFT JOIN tg_student_records tg ON tg.student_id = a.id AND tg.session_id = $1`,
        assignedParams
      );

      const { rows: tgStages } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT tc.tg_stage, count(*)::int AS n
           FROM tg_clearances tc
           JOIN assigned a ON a.id = tc.student_id
          WHERE tc.session_id = $1
          GROUP BY tc.tg_stage`,
        assignedParams
      );

      const { rows: facultyStages } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT sc.faculty_stage, count(*)::int AS n
           FROM subject_clearances sc
           JOIN assigned a ON a.id = sc.student_id
          GROUP BY sc.faculty_stage`,
        assignedParams
      );

      const sectionFilter = isHod
        ? `sec.id IN (SELECT DISTINCT section_id FROM students WHERE session_id = $1 AND status = 'ACTIVE')`
        : `sec.id IN (SELECT section_id FROM tg_section_assignments WHERE tg_id = $2 AND session_id = $1)`;
      const sectionParams = isHod ? [sessionId] : [sessionId, req.user!.facultyProfileId];
      const { rows: sections } = await db.query(
        `SELECT sec.id, sec.name,
                count(DISTINCT st.id)::int AS students,
                count(DISTINCT tg.student_id)::int AS entered
           FROM sections sec
           LEFT JOIN students st ON st.section_id = sec.id AND st.status = 'ACTIVE' AND st.session_id = $1
           LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = $1
          WHERE ${sectionFilter}
          GROUP BY sec.id, sec.name
          ORDER BY sec.name`,
        sectionParams
      );

      let explicitStudents = 0;
      if (!isHod) {
        const r = await db.query(
          `SELECT count(*)::int AS n FROM tg_student_assignments WHERE tg_id = $1 AND session_id = $2`,
          [req.user!.facultyProfileId, sessionId]
        );
        explicitStudents = r.rows[0]?.n ?? 0;
      }

      const agg = aggregates[0] ?? {};
      const stageMap: Record<string, number> = { NOT_STARTED: Number(agg.total ?? 0) };
      for (const row of tgStages as any[]) {
        stageMap[row.tg_stage] = Number(row.n);
        if (row.tg_stage !== 'NOT_STARTED') stageMap.NOT_STARTED -= Number(row.n);
      }
      const facultyMap: Record<string, number> = {};
      for (const row of facultyStages as any[]) facultyMap[row.faculty_stage] = Number(row.n);

      res.json({
        session_id: sessionId,
        sections,
        explicit_students: explicitStudents,
        totals: {
          students: Number(agg.total ?? 0),
          data_complete: Number(agg.complete ?? 0),
          data_partial: Number(agg.partial ?? 0),
          data_missing: Number(agg.missing ?? 0),
          data_entered: Number(agg.entered ?? 0),
          fees_cleared: Number(agg.fees_cleared ?? 0),
          outstanding: Number(agg.outstanding ?? 0),
          total_dues: Number(agg.total_dues ?? 0),
          avg_erp_pct: agg.avg_erp_pct === null || agg.avg_erp_pct === undefined ? null : Number(agg.avg_erp_pct),
          with_remarks: Number(agg.with_remarks ?? 0),
          tg_stages: stageMap,
          faculty_stages: facultyMap,
        },
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------------ roster ---
router.get('/students', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const aParams: any[] = [];
      const assigned = assignedStudentsSql(req.user, aParams, sessionId);
      aParams.push(sessionId);

      const { rows } = await db.query(
        `WITH assigned AS (${assigned})
         SELECT st.id, st.enrollment_number, st.full_name,
                sec.id AS section_id, sec.name AS section_name,
                tg.id AS tg_record_id, tg.erp_attendance_total, tg.erp_attendance_present,
                tg.erp_attendance_pct, tg.fees_cleared, tg.library_dues, tg.hostel_dues,
                tg.transport_dues, tg.other_dues, tg.tg_remarks, tg.updated_at AS tg_updated_at,
                tc.tg_stage, tc.stale_reason AS tg_stale_reason
           FROM assigned a
           JOIN students st ON st.id = a.id
           JOIN sections sec ON sec.id = st.section_id
           LEFT JOIN tg_student_records tg ON tg.student_id = st.id AND tg.session_id = $${aParams.length}
           LEFT JOIN tg_clearances tc ON tc.student_id = st.id AND tc.session_id = $${aParams.length}
          ORDER BY st.enrollment_number`,
        aParams
      );

      let students = (rows as any[]).map((r) => {
        const tgRow: TgRecordRow | undefined = r.tg_record_id ? {
          id: r.tg_record_id,
          student_id: r.id,
          erp_attendance_total: r.erp_attendance_total === null ? null : Number(r.erp_attendance_total),
          erp_attendance_present: r.erp_attendance_present === null ? null : Number(r.erp_attendance_present),
          erp_attendance_pct: r.erp_attendance_pct,
          fees_cleared: r.fees_cleared,
          library_dues: r.library_dues,
          hostel_dues: r.hostel_dues,
          transport_dues: r.transport_dues,
          other_dues: r.other_dues,
          tg_remarks: r.tg_remarks,
          source_import_id: null,
          updated_at: r.tg_updated_at,
        } : undefined;
        const totalDues = tgRow
          ? money(tgRow.library_dues) + money(tgRow.hostel_dues) + money(tgRow.transport_dues) + money(tgRow.other_dues)
          : 0;
        return {
          id: r.id,
          enrollment_number: r.enrollment_number,
          full_name: r.full_name,
          section_id: r.section_id,
          section_name: r.section_name,
          erp_attendance_total: tgRow?.erp_attendance_total ?? null,
          erp_attendance_present: tgRow?.erp_attendance_present ?? null,
          erp_attendance_pct: effectivePct(tgRow),
          fees_cleared: tgRow?.fees_cleared ?? null,
          library_dues: tgRow ? money(tgRow.library_dues) : null,
          hostel_dues: tgRow ? money(tgRow.hostel_dues) : null,
          transport_dues: tgRow ? money(tgRow.transport_dues) : null,
          other_dues: tgRow ? money(tgRow.other_dues) : null,
          total_dues: totalDues,
          tg_remarks: tgRow?.tg_remarks ?? null,
          data_status: dataStatus(tgRow),
          tg_stage: r.tg_stage ?? 'NOT_STARTED',
          tg_stale_reason: r.tg_stale_reason ?? null,
          updated_at: tgRow?.updated_at ?? null,
        };
      });

      const term = String(req.query.q || '').trim().toLowerCase();
      if (term) {
        students = students.filter(
          (s) => s.enrollment_number.toLowerCase().includes(term) || s.full_name.toLowerCase().includes(term)
        );
      }
      const dataFilter = String(req.query.data || '').toUpperCase();
      if (['COMPLETE', 'PARTIAL', 'MISSING'].includes(dataFilter)) {
        students = students.filter((s) => s.data_status === dataFilter);
      }
      const duesFilter = String(req.query.dues || '').toUpperCase();
      if (duesFilter === 'OUTSTANDING') students = students.filter((s) => s.total_dues > 0);
      if (duesFilter === 'CLEARED') students = students.filter((s) => s.total_dues === 0 && s.fees_cleared === true);

      const all = (rows as any[]).map((r) => {
        const totalDues = money(r.library_dues) + money(r.hostel_dues) + money(r.transport_dues) + money(r.other_dues);
        const tgRow: TgRecordRow | undefined = r.tg_record_id ? { ...r, student_id: r.id } : undefined;
        return { data_status: dataStatus(tgRow), total_dues: totalDues, fees_cleared: r.fees_cleared };
      });

      res.json({
        students,
        summary: {
          total: all.length,
          complete: all.filter((s) => s.data_status === 'COMPLETE').length,
          partial: all.filter((s) => s.data_status === 'PARTIAL').length,
          missing: all.filter((s) => s.data_status === 'MISSING').length,
          outstanding: all.filter((s) => s.total_dues > 0).length,
          fees_cleared: all.filter((s) => s.fees_cleared === true).length,
        },
      });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------- student detail ---
router.get('/students/:studentId', requireAuth, requireRole('TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) { res.status(400).json({ error: 'Invalid student id.' }); return; }
      const sessionId = await activeSession();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }
      if (!(await canAccessStudent(req.user, studentId, sessionId))) {
        res.status(403).json({ error: 'This student is not in your TG assignment.' });
        return;
      }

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

      const [tgRecord, tgClearance, subjects] = await Promise.all([
        db.query(
          `SELECT erp_attendance_total, erp_attendance_present, erp_attendance_pct,
                  fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
                  tg_remarks, source_import_id, updated_at
             FROM tg_student_records WHERE student_id = $1 AND session_id = $2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT tg_stage, verified_at, remarks, stale_reason, updated_at
             FROM tg_clearances WHERE student_id = $1 AND session_id = $2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT s.code AS subject_code, s.name AS subject_name,
                  sc.faculty_stage, sc.eligibility_status, sc.verified_at, sc.stale_reason,
                  er.status AS eligibility_status, er.attendance_pct, er.mst_final_marks,
                  er.assignments_completed, er.assignments_required
             FROM subject_clearances sc
             JOIN subjects s ON s.id = sc.subject_id
             LEFT JOIN eligibility_results er ON er.student_id = sc.student_id AND er.subject_id = sc.subject_id
            WHERE sc.student_id = $1
            ORDER BY s.code`,
          [studentId]
        ),
      ]);

      const record = tgRecord.rows[0];
      const totalDues = record
        ? money(record.library_dues) + money(record.hostel_dues) + money(record.transport_dues) + money(record.other_dues)
        : 0;

      res.json({
        student,
        tg_record: record
          ? { ...record, effective_pct: effectivePct(record as TgRecordRow), total_dues: totalDues, data_status: dataStatus(record as TgRecordRow) }
          : null,
        tg_clearance: tgClearance.rows[0] ?? { tg_stage: 'NOT_STARTED' },
        subjects: subjects.rows,
        summary: {
          subjects_total: subjects.rows.length,
          faculty_forwarded: subjects.rows.filter((s: any) => s.faculty_stage === 'FORWARDED').length,
          subject_stale: subjects.rows.filter((s: any) => s.stale_reason).length,
          eligible: subjects.rows.filter((s: any) => s.eligibility_status === 'ELIGIBLE').length,
          not_eligible: subjects.rows.filter((s: any) => s.eligibility_status === 'NOT_ELIGIBLE').length,
          data_pending: subjects.rows.filter((s: any) => s.eligibility_status === 'DATA_PENDING').length,
          not_evaluated: subjects.rows.filter((s: any) => !s.eligibility_status).length,
        },
      });
    } catch (err) { next(err); }
  });

export default router;
