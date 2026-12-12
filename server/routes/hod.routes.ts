/**
 * HOD workspace routes — Phase 6 (read-only department monitoring).
 * Department-wide aggregates across students, faculty, subjects, TG data and
 * clearance stages. Approval decisions ship in the workflow phase; this module
 * never fabricates a status: missing rows surface as PENDING / NOT_STARTED.
 */
import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { writeAudit } from '../services/auditService.js';
import { syncSemestersOnRead } from '../services/googleSheetsSync.js';
import {
  effectiveTotalDues,
  evaluateSem7TgSubjectStatus,
  getMinimumAttendancePct,
} from '../services/eligibilityEngine.js';

const router = Router();

async function activeSession(): Promise<{ id: string; session_name: string } | null> {
  const { rows } = await db.query(
    `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  return rows[0] ?? null;
}

function money(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

interface TgRow {
  id: string;
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: string | number | null;
  fees_cleared: boolean | null;
  library_dues: number | string | null;
  hostel_dues: number | string | null;
  transport_dues: number | string | null;
  other_dues: number | string | null;
  sheet_data?: any;
  tg_remarks: string | null;
  updated_at: string | null;
}

function isTgComplete(row: TgRow | undefined | null): boolean {
  if (!row) return false;
  return row.fees_cleared !== null
    && row.erp_attendance_total !== null && row.erp_attendance_present !== null
    && row.library_dues !== null && row.hostel_dues !== null
    && row.transport_dues !== null && row.other_dues !== null;
}

function tgDataStatus(row: TgRow | undefined | null): 'COMPLETE' | 'PARTIAL' | 'MISSING' {
  if (!row) return 'MISSING';
  return isTgComplete(row) ? 'COMPLETE' : 'PARTIAL';
}

function tgTotalDues(row: TgRow | undefined | null): number {
  return effectiveTotalDues(row);
}

function effectivePct(row: TgRow | undefined | null): number | null {
  if (!row) return null;
  const total = num(row.erp_attendance_total);
  const present = num(row.erp_attendance_present);
  if (total !== null && total > 0 && present !== null) return Math.round((present / total) * 10000) / 100;
  return num(row.erp_attendance_pct);
}

// ---------------------------------------------------------------- overview ---
router.get('/overview', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await activeSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const sessionId = session.id;

      const rawSem = Number(req.query.semester);
      const semNum = Number.isInteger(rawSem) && rawSem > 0 ? rawSem : null;
      await syncSemestersOnRead(semNum ? [semNum] : [7, 5], req.query.refresh === '1', 'hod_overview');
      const semParams: any[] = semNum ? [sessionId, semNum] : [sessionId];
      const stSemCond = semNum
        ? 'AND EXISTS (SELECT 1 FROM semesters sm WHERE sm.id=st.semester_id AND sm.semester_number=$2)'
        : '';
      const subSemCond = semNum
        ? 'AND EXISTS (SELECT 1 FROM semesters sm WHERE sm.id=s.semester_id AND sm.semester_number=$2)'
        : '';
      const secSemCond = semNum
        ? 'AND EXISTS (SELECT 1 FROM semesters sm WHERE sm.id=sec.semester_id AND sm.semester_number=$2)'
        : '';
      const st2SemCond = semNum
        ? 'AND EXISTS (SELECT 1 FROM semesters sm WHERE sm.id=st2.semester_id AND sm.semester_number=$2)'
        : '';

      const semErFilter = semNum === null
        ? 'AND EXISTS (SELECT 1 FROM semesters sm WHERE sm.id=st.semester_id AND sm.semester_number <> 7)'
        : stSemCond;

      const [coreRows, tgRows, stageRows, sectionRows, sectionClearRows, subjectRows, facultyRows, availSemRows, sem7SubRows] = await Promise.all([
        db.query(
          `SELECT
             (SELECT count(*)::int FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}) AS students,
             (SELECT count(*)::int FROM faculty_profiles WHERE status='ACTIVE') AS faculty,
             (SELECT count(*)::int FROM subjects s WHERE s.session_id=$1 AND s.status='ACTIVE' ${subSemCond}) AS subjects,
             (SELECT count(*)::int FROM sections sec WHERE sec.session_id=$1 AND sec.is_active ${secSemCond}) AS sections,
             (SELECT count(*)::int FROM eligibility_results er
                JOIN students st ON st.id=er.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${semErFilter}
                JOIN subjects s ON s.id=er.subject_id AND s.session_id=$1 AND s.status='ACTIVE') AS evaluated,
             (SELECT count(*)::int FROM eligibility_results er
                JOIN students st ON st.id=er.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${semErFilter}
                JOIN subjects s ON s.id=er.subject_id AND s.session_id=$1 AND s.status='ACTIVE'
               WHERE er.status='ELIGIBLE') AS eligible,
             (SELECT count(*)::int FROM eligibility_results er
                JOIN students st ON st.id=er.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${semErFilter}
                JOIN subjects s ON s.id=er.subject_id AND s.session_id=$1 AND s.status='ACTIVE'
               WHERE er.status='NOT_ELIGIBLE') AS not_eligible,
             (SELECT count(*)::int FROM eligibility_results er
                JOIN students st ON st.id=er.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${semErFilter}
                JOIN subjects s ON s.id=er.subject_id AND s.session_id=$1 AND s.status='ACTIVE'
               WHERE er.status='DATA_PENDING') AS data_pending,
             (SELECT count(*)::int FROM subject_clearances sc
                JOIN students st ON st.id=sc.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}) AS subject_clearance_rows,
             (SELECT count(*)::int FROM subject_clearances sc
                JOIN students st ON st.id=sc.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
               WHERE sc.stale_reason IS NOT NULL) AS stale_clearances`,
          semParams
        ),
        db.query(
          `WITH assigned AS (
             SELECT st.id FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
           )
           SELECT count(*)::int AS total,
                  count(tg.id)::int AS entered,
                  count(*) FILTER (WHERE tg.id IS NOT NULL
                    AND tg.fees_cleared IS NOT NULL
                    AND tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL
                    AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                    AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL)::int AS complete,
                  count(*) FILTER (WHERE tg.id IS NOT NULL AND NOT (
                    tg.fees_cleared IS NOT NULL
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
                  count(*) FILTER (WHERE tg.tg_remarks IS NOT NULL AND btrim(tg.tg_remarks) <> '')::int AS with_remarks,
                  count(*) FILTER (WHERE COALESCE(ha.hod_stage, 'PENDING') IN ('APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'))::int AS pipeline_approved,
                  count(*) FILTER (WHERE COALESCE(ha.hod_stage, 'PENDING') IN ('PENDING', 'RETURNED_FOR_CORRECTION') AND tc.tg_stage = 'FORWARDED')::int AS pipeline_forwarded_to_hod,
                  count(*) FILTER (WHERE COALESCE(ha.hod_stage, 'PENDING') IN ('PENDING', 'RETURNED_FOR_CORRECTION') AND COALESCE(tc.tg_stage, 'NOT_STARTED') IN ('VERIFIED', 'PENDING_VERIFICATION'))::int AS pipeline_in_tg_review,
                  count(*) FILTER (WHERE COALESCE(ha.hod_stage, 'PENDING') = 'REJECTED' OR COALESCE(tc.tg_stage, 'NOT_STARTED') IN ('RETURNED_FOR_CORRECTION', 'BLOCKED'))::int AS pipeline_returned_or_blocked
             FROM assigned a
             LEFT JOIN tg_student_records tg ON tg.student_id=a.id AND tg.session_id=$1
             LEFT JOIN tg_clearances tc ON tc.student_id=a.id AND tc.session_id=$1
             LEFT JOIN hod_approvals ha ON ha.student_id=a.id AND ha.session_id=$1`,
          semParams
        ),
        db.query(
          `SELECT 'FACULTY' AS kind, sc.faculty_stage AS stage, count(*)::int AS n
             FROM subject_clearances sc
             JOIN students st ON st.id=sc.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
            GROUP BY sc.faculty_stage
           UNION ALL
           SELECT 'TG' AS kind, tc.tg_stage AS stage, count(*)::int AS n
             FROM tg_clearances tc
             JOIN students st ON st.id=tc.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
            WHERE tc.session_id=$1
            GROUP BY tc.tg_stage
           UNION ALL
           SELECT 'HOD' AS kind, ha.hod_stage AS stage, count(*)::int AS n
             FROM hod_approvals ha
             JOIN students st ON st.id=ha.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
            WHERE ha.session_id=$1
            GROUP BY ha.hod_stage`,
          semParams
        ),
        db.query(
          `SELECT sec.id, sec.name, sem.semester_number, sem.name AS semester_name,
                  count(DISTINCT st.id)::int AS students,
                  count(DISTINCT tg.student_id)::int AS tg_entered,
                  count(DISTINCT tg.student_id) FILTER (WHERE tg.id IS NOT NULL
                    AND tg.fees_cleared IS NOT NULL
                    AND tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL
                    AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                    AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL)::int AS tg_complete,
                  count(DISTINCT tg.student_id) FILTER (WHERE tg.id IS NOT NULL AND NOT (
                    tg.fees_cleared IS NOT NULL
                    AND tg.erp_attendance_total IS NOT NULL AND tg.erp_attendance_present IS NOT NULL
                    AND tg.library_dues IS NOT NULL AND tg.hostel_dues IS NOT NULL
                    AND tg.transport_dues IS NOT NULL AND tg.other_dues IS NOT NULL))::int AS tg_partial,
                  count(DISTINCT tg.student_id) FILTER (WHERE (coalesce(tg.library_dues,0)
                    + coalesce(tg.hostel_dues,0) + coalesce(tg.transport_dues,0)
                    + coalesce(tg.other_dues,0)) > 0)::int AS outstanding,
                  coalesce(sum(coalesce(tg.library_dues,0) + coalesce(tg.hostel_dues,0)
                             + coalesce(tg.transport_dues,0) + coalesce(tg.other_dues,0)),0)::numeric AS total_dues,
                  round(avg(tg.erp_attendance_pct) FILTER (WHERE tg.erp_attendance_pct IS NOT NULL), 2) AS avg_erp_pct
             FROM sections sec
             JOIN semesters sem ON sem.id = sec.semester_id
             LEFT JOIN students st ON st.section_id=sec.id AND st.session_id=$1 AND st.status='ACTIVE'
             LEFT JOIN tg_student_records tg ON tg.student_id=st.id AND tg.session_id=$1
            WHERE sec.session_id=$1 AND sec.is_active ${secSemCond}
            GROUP BY sec.id, sec.name, sem.semester_number, sem.name
            ORDER BY sem.semester_number, sec.name`,
          semParams
        ),
        db.query(
          `SELECT sec.id AS section_id,
                  count(*) FILTER (WHERE sc.faculty_stage='VERIFIED')::int AS verified_rows,
                  count(*) FILTER (WHERE sc.faculty_stage='FORWARDED')::int AS forwarded_rows,
                  count(*) FILTER (WHERE sc.faculty_stage='RETURNED_FOR_CORRECTION')::int AS returned_rows,
                  count(*) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale_rows
             FROM subject_clearances sc
             JOIN students st ON st.id=sc.student_id AND st.session_id=$1 AND st.status='ACTIVE' ${stSemCond}
             JOIN sections sec ON sec.id=st.section_id
            GROUP BY sec.id`,
          semParams
        ),
        db.query(
          `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name,
                  sec.id AS section_id, sec.name AS section_name,
                  sem.semester_number, sem.name AS semester_name,
                  count(DISTINCT fsa.faculty_id)::int AS faculty_count,
                  count(DISTINCT st.id)::int AS students,
                  count(DISTINCT er.student_id)::int AS evaluated,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='ELIGIBLE')::int AS eligible,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='NOT_ELIGIBLE')::int AS not_eligible,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='DATA_PENDING')::int AS data_pending,
                  count(*) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale_rows,
                  count(*) FILTER (WHERE sc.faculty_stage='VERIFIED')::int AS verified_rows,
                  count(*) FILTER (WHERE sc.faculty_stage='FORWARDED')::int AS forwarded_rows
             FROM faculty_subject_assignments fsa
             JOIN subjects s ON s.id=fsa.subject_id AND s.status='ACTIVE' AND s.session_id=$1 ${subSemCond}
             JOIN sections sec ON sec.id=fsa.section_id
             JOIN semesters sem ON sem.id=s.semester_id
             LEFT JOIN students st ON st.section_id=fsa.section_id AND st.status='ACTIVE' AND st.session_id=$1
             LEFT JOIN eligibility_results er ON er.student_id=st.id AND er.subject_id=fsa.subject_id
             LEFT JOIN subject_clearances sc ON sc.student_id=st.id AND sc.subject_id=fsa.subject_id
            GROUP BY s.id, s.code, s.name, sec.id, sec.name, sem.semester_number, sem.name
            ORDER BY sem.semester_number, s.code, sec.name`,
          semParams
        ),
        db.query(
          `SELECT fp.id AS faculty_id, fp.employee_id, u.full_name, u.email, fp.designation,
                  count(DISTINCT fsa.subject_id) FILTER (WHERE s.id IS NOT NULL)::int AS subjects,
                  count(DISTINCT fsa.section_id) FILTER (WHERE s.id IS NOT NULL)::int AS sections,
                  count(DISTINCT st.id)::int AS students,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='ELIGIBLE')::int AS eligible,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='NOT_ELIGIBLE')::int AS not_eligible,
                  count(DISTINCT er.student_id) FILTER (WHERE er.status='DATA_PENDING')::int AS data_pending,
                  count(DISTINCT sc.id) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale_rows,
                  count(DISTINCT sc.id) FILTER (WHERE sc.faculty_stage='VERIFIED')::int AS verified_rows,
                  count(DISTINCT sc.id) FILTER (WHERE sc.faculty_stage='FORWARDED')::int AS forwarded_rows,
                  (SELECT count(*)::int FROM tg_section_assignments tsa
                    JOIN sections sec2 ON sec2.id = tsa.section_id
                    JOIN semesters sem2 ON sem2.id = sec2.semester_id
                    WHERE tsa.tg_id=fp.id AND tsa.session_id=$1
                      ${semNum ? 'AND sem2.semester_number=$2' : ''}) AS tg_sections,
                  (SELECT count(*)::int FROM tg_student_assignments tga
                    JOIN students st2 ON st2.id = tga.student_id
                    WHERE tga.tg_id=fp.id AND tga.session_id=$1 ${st2SemCond}) AS tg_explicit_students,
                  (SELECT count(DISTINCT st2.id)::int FROM students st2
                    WHERE st2.session_id=$1 AND st2.status='ACTIVE' ${st2SemCond}
                      AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                                    WHERE tsa.tg_id=fp.id AND tsa.session_id=$1 AND tsa.section_id=st2.section_id)
                        OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                                    WHERE tga.tg_id=fp.id AND tga.session_id=$1 AND tga.student_id=st2.id))) AS tg_students
             FROM faculty_profiles fp
             JOIN users u ON u.id=fp.user_id
             LEFT JOIN faculty_subject_assignments fsa ON fsa.faculty_id=fp.id
             LEFT JOIN subjects s ON s.id=fsa.subject_id AND s.status='ACTIVE' AND s.session_id=$1 ${subSemCond}
             LEFT JOIN students st ON s.id IS NOT NULL AND st.section_id=fsa.section_id
                                  AND st.status='ACTIVE' AND st.session_id=$1
             LEFT JOIN eligibility_results er ON er.student_id=st.id AND er.subject_id=fsa.subject_id
             LEFT JOIN subject_clearances sc ON sc.student_id=st.id AND sc.subject_id=fsa.subject_id
            WHERE fp.status='ACTIVE'
            GROUP BY fp.id, fp.employee_id, u.full_name, u.email, fp.designation
            ORDER BY fp.employee_id`,
          semParams
        ),
        db.query(
          `SELECT sem.semester_number, sem.name, count(st.id)::int AS students
             FROM students st
             JOIN semesters sem ON sem.id = st.semester_id
            WHERE st.session_id=$1 AND st.status='ACTIVE'
            GROUP BY sem.semester_number, sem.name
            ORDER BY sem.semester_number`,
          [sessionId]
        ),
        semNum === 5
          ? Promise.resolve({ rows: [] as any[] })
          : db.query(
              `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name, ssr.sheet_data
                 FROM students st
                 JOIN semesters sem ON sem.id = st.semester_id AND sem.semester_number = 7
                 JOIN subjects s ON s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
                 LEFT JOIN student_subject_records ssr ON ssr.student_id = st.id AND ssr.subject_id = s.id
                WHERE st.session_id = $1 AND st.status = 'ACTIVE'`,
              [sessionId]
            ),
      ]);

      const sem7OvStatsBySub = new Map<string, { total: number; cleared: number; pending: number }>();
      let sem7TotalPairs = 0;
      let sem7TotalCleared = 0;
      let sem7TotalPending = 0;
      for (const sr of (sem7SubRows.rows as any[])) {
        const subId = String(sr.subject_id);
        let bucket = sem7OvStatsBySub.get(subId);
        if (!bucket) {
          bucket = { total: 0, cleared: 0, pending: 0 };
          sem7OvStatsBySub.set(subId, bucket);
        }
        const stEval = evaluateSem7TgSubjectStatus(sr.subject_code, sr.subject_name, sr.sheet_data);
        bucket.total += 1;
        sem7TotalPairs += 1;
        if (stEval.cleared) {
          bucket.cleared += 1;
          sem7TotalCleared += 1;
        } else {
          bucket.pending += 1;
          sem7TotalPending += 1;
        }
      }

      const core = coreRows.rows[0] ?? {};
      const tg = tgRows.rows[0] ?? {};
      const sectionClear = new Map<string, any>(
        (sectionClearRows.rows as any[]).map((r) => [String(r.section_id), r])
      );

      const sections = (sectionRows.rows as any[]).map((r) => {
        const extra = sectionClear.get(String(r.id)) ?? {};
        const students = Number(r.students ?? 0);
        const entered = Number(r.tg_entered ?? 0);
        return {
          id: r.id,
          name: r.name,
          semester_number: Number(r.semester_number ?? 5),
          semester_name: r.semester_name ?? null,
          students,
          tg_entered: entered,
          tg_complete: Number(r.tg_complete ?? 0),
          tg_partial: Number(r.tg_partial ?? 0),
          tg_missing: Math.max(0, students - entered),
          outstanding: Number(r.outstanding ?? 0),
          total_dues: Number(r.total_dues ?? 0),
          avg_erp_pct: r.avg_erp_pct === null || r.avg_erp_pct === undefined ? null : Number(r.avg_erp_pct),
          verified_rows: Number(extra.verified_rows ?? 0),
          forwarded_rows: Number(extra.forwarded_rows ?? 0),
          returned_rows: Number(extra.returned_rows ?? 0),
          stale_rows: Number(extra.stale_rows ?? 0),
        };
      });

      const subjects = (subjectRows.rows as any[]).map((r) => {
        const semNumber = Number(r.semester_number ?? 5);
        const students = Number(r.students ?? 0);
        if (semNumber === 7) {
          const s7 = sem7OvStatsBySub.get(String(r.subject_id));
          const cleared = s7?.cleared ?? 0;
          const pending = Math.max(0, students - cleared);
          return {
            subject_id: r.subject_id,
            subject_code: r.subject_code,
            subject_name: r.subject_name,
            section_id: r.section_id,
            section_name: r.section_name,
            semester_number: semNumber,
            semester_name: r.semester_name,
            faculty_count: Number(r.faculty_count ?? 0),
            students,
            evaluated: students,
            eligible: cleared,
            not_eligible: 0,
            data_pending: pending,
            not_evaluated: 0,
            stale_rows: Number(r.stale_rows ?? 0),
            verified_rows: Number(r.verified_rows ?? 0),
            forwarded_rows: Number(r.forwarded_rows ?? 0),
          };
        }
        const evaluated = Number(r.evaluated ?? 0);
        return {
          subject_id: r.subject_id,
          subject_code: r.subject_code,
          subject_name: r.subject_name,
          section_id: r.section_id,
          section_name: r.section_name,
          semester_number: semNumber,
          semester_name: r.semester_name,
          faculty_count: Number(r.faculty_count ?? 0),
          students,
          evaluated,
          eligible: Number(r.eligible ?? 0),
          not_eligible: Number(r.not_eligible ?? 0),
          data_pending: Number(r.data_pending ?? 0),
          not_evaluated: Math.max(0, students - evaluated),
          stale_rows: Number(r.stale_rows ?? 0),
          verified_rows: Number(r.verified_rows ?? 0),
          forwarded_rows: Number(r.forwarded_rows ?? 0),
        };
      });

      const allFaculty = (facultyRows.rows as any[]).map((r) => ({
        faculty_id: r.faculty_id,
        employee_id: r.employee_id,
        full_name: r.full_name,
        email: r.email,
        designation: r.designation,
        subjects: Number(r.subjects ?? 0),
        sections: Number(r.sections ?? 0),
        students: Number(r.students ?? 0),
        eligible: Number(r.eligible ?? 0),
        not_eligible: Number(r.not_eligible ?? 0),
        data_pending: Number(r.data_pending ?? 0),
        stale_rows: Number(r.stale_rows ?? 0),
        verified_rows: Number(r.verified_rows ?? 0),
        forwarded_rows: Number(r.forwarded_rows ?? 0),
        tg_sections: Number(r.tg_sections ?? 0),
        tg_explicit_students: Number(r.tg_explicit_students ?? 0),
        tg_students: Number(r.tg_students ?? 0),
      }));
      const faculty = semNum
        ? allFaculty.filter((f) => f.subjects > 0 || f.tg_students > 0)
        : allFaculty;

      const stages: { TG: Record<string, number>; FACULTY: Record<string, number>; HOD: Record<string, number> } = {
        TG: {}, FACULTY: {}, HOD: {},
      };
      for (const row of stageRows.rows as any[]) {
        stages[row.kind as 'TG' | 'FACULTY' | 'HOD'][row.stage] = Number(row.n);
      }
      const studentsTotal = Number(core.students ?? 0);
      // Students without a TG clearance row are NOT_STARTED; without HOD row are PENDING.
      const tgStarted = Object.values(stages.TG).reduce((n, v) => n + v, 0);
      stages.TG.NOT_STARTED = Math.max(0, studentsTotal - tgStarted) + Number(stages.TG.NOT_STARTED ?? 0);
      const hodDecided = Object.values(stages.HOD).reduce((n, v) => n + v, 0);
      stages.HOD.PENDING = Math.max(0, studentsTotal - hodDecided) + Number(stages.HOD.PENDING ?? 0);

      const baseEvaluated = semNum === 7 ? 0 : Number(core.evaluated ?? 0);
      const baseEligible = semNum === 7 ? 0 : Number(core.eligible ?? 0);
      const baseNotEligible = semNum === 7 ? 0 : Number(core.not_eligible ?? 0);
      const baseDataPending = semNum === 7 ? 0 : Number(core.data_pending ?? 0);
      const evaluated = baseEvaluated + sem7TotalPairs;
      const eligible = baseEligible + sem7TotalCleared;
      const notEligible = baseNotEligible;
      const dataPending = baseDataPending + sem7TotalPending;
      const subjectStudentPairs = subjects.reduce((n, s) => n + s.students, 0);
      const pipelineApproved = Number(tg.pipeline_approved ?? 0);
      const pipelineForwardedToHod = Number(tg.pipeline_forwarded_to_hod ?? 0);
      const pipelineInTgReview = Number(tg.pipeline_in_tg_review ?? 0);
      const pipelineReturnedOrBlocked = Number(tg.pipeline_returned_or_blocked ?? 0);
      const pipelineAwaiting = Math.max(
        0,
        studentsTotal - pipelineApproved - pipelineForwardedToHod - pipelineInTgReview - pipelineReturnedOrBlocked
      );

      res.json({
        session: { id: session.id, name: session.session_name },
        selected_semester: semNum,
        min_attendance_pct: await getMinimumAttendancePct(),
        available_semesters: (availSemRows.rows as any[]).map((r) => ({
          semester_number: Number(r.semester_number),
          name: r.name,
          students: Number(r.students),
        })),
        totals: {
          students: studentsTotal,
          faculty: semNum ? faculty.length : Number(core.faculty ?? 0),
          subjects: Number(core.subjects ?? 0),
          sections: Number(core.sections ?? 0),
          tg_entered: Number(tg.entered ?? 0),
          tg_complete: Number(tg.complete ?? 0),
          tg_partial: Number(tg.partial ?? 0),
          tg_missing: Number(tg.missing ?? 0),
          fees_cleared: Number(tg.fees_cleared ?? 0),
          outstanding: Number(tg.outstanding ?? 0),
          total_dues: Number(tg.total_dues ?? 0),
          avg_erp_pct: tg.avg_erp_pct === null || tg.avg_erp_pct === undefined ? null : Number(tg.avg_erp_pct),
          with_remarks: Number(tg.with_remarks ?? 0),
          evaluated,
          eligible,
          not_eligible: notEligible,
          data_pending: dataPending,
          not_evaluated: Math.max(0, subjectStudentPairs - evaluated),
          subject_clearance_rows: Number(core.subject_clearance_rows ?? 0),
          stale_clearances: Number(core.stale_clearances ?? 0),
          pipeline_approved: pipelineApproved,
          pipeline_forwarded_to_hod: pipelineForwardedToHod,
          pipeline_in_tg_review: pipelineInTgReview,
          pipeline_returned_or_blocked: pipelineReturnedOrBlocked,
          pipeline_awaiting: pipelineAwaiting,
          tg_stages: stages.TG,
          faculty_stages: stages.FACULTY,
          hod_stages: stages.HOD,
        },
        sections,
        subjects,
        faculty,
      });
    } catch (err) { next(err); }
  });

// --------------------------------------------------------- student directory ---
router.get('/students', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await activeSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const sessionId = session.id;
      const rawSem = Number(req.query.semester);
      const semNum = Number.isInteger(rawSem) && rawSem > 0 ? rawSem : null;
      await syncSemestersOnRead(semNum ? [semNum] : [7, 5], req.query.refresh === '1', 'hod_students');

      const { rows } = await db.query(
        `WITH subs AS (
           SELECT sc.student_id,
                  count(*)::int AS subject_rows,
                  count(*) FILTER (WHERE sc.faculty_stage='VERIFIED')::int AS verified,
                  count(*) FILTER (WHERE sc.faculty_stage='FORWARDED')::int AS forwarded,
                  count(*) FILTER (WHERE sc.faculty_stage='RETURNED_FOR_CORRECTION')::int AS returned,
                  count(*) FILTER (WHERE sc.faculty_stage='BLOCKED')::int AS blocked,
                  count(*) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale
             FROM subject_clearances sc
             GROUP BY sc.student_id
         ), elig AS (
           SELECT er.student_id,
                  count(*)::int AS evaluated,
                  count(*) FILTER (WHERE er.status='ELIGIBLE')::int AS eligible,
                  count(*) FILTER (WHERE er.status='NOT_ELIGIBLE')::int AS not_eligible,
                  count(*) FILTER (WHERE er.status='DATA_PENDING')::int AS data_pending
             FROM eligibility_results er
             GROUP BY er.student_id
         )
         SELECT st.id, st.enrollment_number, st.full_name, st.email,
                sec.id AS section_id, sec.name AS section_name,
                sem.semester_number, sem.name AS semester_name,
                coalesce(subs.subject_rows,0)::int AS subject_rows,
                coalesce(subs.verified,0)::int AS verified,
                coalesce(subs.forwarded,0)::int AS forwarded,
                coalesce(subs.returned,0)::int AS returned,
                coalesce(subs.blocked,0)::int AS blocked,
                coalesce(subs.stale,0)::int AS stale_subjects,
                coalesce(elig.evaluated,0)::int AS evaluated,
                coalesce(elig.eligible,0)::int AS eligible,
                coalesce(elig.not_eligible,0)::int AS not_eligible,
                coalesce(elig.data_pending,0)::int AS data_pending,
                tg.id AS tg_record_id, tg.erp_attendance_total, tg.erp_attendance_present,
                tg.erp_attendance_pct, tg.fees_cleared, tg.library_dues, tg.hostel_dues,
                tg.transport_dues, tg.other_dues, tg.pua_cleared, tg.form_submitted,
                tg.certificates_verified, tg.project_verified, tg.sheet_data,
                tg.tg_remarks, tg.updated_at AS tg_updated_at,
                tc.tg_stage, tc.stale_reason AS tg_stale_reason,
                coalesce(ha.hod_stage,'PENDING') AS hod_stage, ha.decided_at, ha.remarks AS hod_remarks
           FROM students st
           JOIN sections sec ON sec.id=st.section_id
           LEFT JOIN semesters sem ON sem.id=st.semester_id
           LEFT JOIN subs ON subs.student_id=st.id
           LEFT JOIN elig ON elig.student_id=st.id
           LEFT JOIN tg_student_records tg ON tg.student_id=st.id AND tg.session_id=$1
           LEFT JOIN tg_clearances tc ON tc.student_id=st.id AND tc.session_id=$1
           LEFT JOIN hod_approvals ha ON ha.student_id=st.id AND ha.session_id=$1
          WHERE st.session_id=$1 AND st.status='ACTIVE'
            ${semNum ? 'AND sem.semester_number=$2' : ''}
          ORDER BY sem.semester_number, st.enrollment_number`,
        semNum ? [sessionId, semNum] : [sessionId]
      );

      const sem7StudentIds = (rows as any[])
        .filter((r) => Number(r.semester_number) === 7)
        .map((r) => String(r.id));

      const sem7SubjectsReadyMap = new Map<string, boolean>();
      if (sem7StudentIds.length > 0) {
        const { rows: sem7SubRows } = await db.query(
          `SELECT st.id AS student_id, s.code AS subject_code, s.name AS subject_name, ssr.sheet_data
             FROM students st
             JOIN subjects s ON s.semester_id = st.semester_id AND s.session_id = st.session_id AND s.status = 'ACTIVE'
             LEFT JOIN student_subject_records ssr ON ssr.student_id = st.id AND ssr.subject_id = s.id
            WHERE st.id = ANY($1::uuid[])`,
          [sem7StudentIds]
        );
        const byStudent = new Map<string, any[]>();
        for (const sr of sem7SubRows as any[]) {
          const sid = String(sr.student_id);
          if (!byStudent.has(sid)) byStudent.set(sid, []);
          byStudent.get(sid)!.push(sr);
        }
        for (const sid of sem7StudentIds) {
          const subs = byStudent.get(sid) ?? [];
          const ready = subs.length > 0 && subs.every((sr) =>
            evaluateSem7TgSubjectStatus(sr.subject_code, sr.subject_name, sr.sheet_data).cleared
          );
          sem7SubjectsReadyMap.set(sid, ready);
        }
      }

      const all = (rows as any[]).map((r) => {
        const tgRow: TgRow | undefined = r.tg_record_id ? {
          id: r.tg_record_id,
          erp_attendance_total: num(r.erp_attendance_total),
          erp_attendance_present: num(r.erp_attendance_present),
          erp_attendance_pct: r.erp_attendance_pct,
          fees_cleared: r.fees_cleared,
          library_dues: r.library_dues,
          hostel_dues: r.hostel_dues,
          transport_dues: r.transport_dues,
          other_dues: r.other_dues,
          sheet_data: r.sheet_data ?? null,
          tg_remarks: r.tg_remarks,
          updated_at: r.tg_updated_at,
        } : undefined;
        const semNumRow = r.semester_number !== null && r.semester_number !== undefined ? Number(r.semester_number) : null;
        const totalDues = tgTotalDues(tgRow);
        const tgData = tgDataStatus(tgRow);
        const tgStageVal = String(r.tg_stage ?? 'NOT_STARTED');
        const hodStageVal = String(r.hod_stage ?? 'PENDING');
        const subRows = Number(r.subject_rows ?? 0);
        const subCleared = Number(r.verified ?? 0) + Number(r.forwarded ?? 0);
        const staleSubs = Number(r.stale_subjects ?? 0);
        const puaCleared = r.pua_cleared === null || r.pua_cleared === undefined ? null : !!r.pua_cleared;
        const formSubmitted = r.form_submitted === null || r.form_submitted === undefined ? null : !!r.form_submitted;
        const projVerified = r.project_verified === null || r.project_verified === undefined ? null : !!r.project_verified;
        const sem7SubjectsReady = semNumRow === 7 ? (sem7SubjectsReadyMap.get(String(r.id)) ?? false) : undefined;
        const canHodApprove =
          ['PENDING', 'RETURNED_FOR_CORRECTION'].includes(hodStageVal) &&
          tgStageVal === 'FORWARDED' &&
          !r.tg_stale_reason &&
          tgData === 'COMPLETE' &&
          tgRow?.fees_cleared === true &&
          totalDues === 0 &&
          subRows > 0 &&
          subCleared >= subRows &&
          staleSubs === 0 &&
          (semNumRow === 7
            ? puaCleared === true && formSubmitted === true && projVerified === true && sem7SubjectsReady === true
            : projVerified === true);

        return {
          id: r.id,
          enrollment_number: r.enrollment_number,
          full_name: r.full_name,
          email: r.email,
          section_id: r.section_id,
          section_name: r.section_name,
          semester_number: semNumRow,
          semester_name: r.semester_name,
          subject_rows: subRows,
          verified: Number(r.verified ?? 0),
          forwarded: Number(r.forwarded ?? 0),
          returned: Number(r.returned ?? 0),
          blocked: Number(r.blocked ?? 0),
          stale_subjects: staleSubs,
          evaluated: Number(r.evaluated ?? 0),
          eligible: Number(r.eligible ?? 0),
          not_eligible: Number(r.not_eligible ?? 0),
          data_pending: Number(r.data_pending ?? 0),
          erp_attendance_pct: effectivePct(tgRow),
          erp_attendance_total: tgRow?.erp_attendance_total ?? null,
          erp_attendance_present: tgRow?.erp_attendance_present ?? null,
          fees_cleared: tgRow?.fees_cleared ?? null,
          pua_cleared: puaCleared,
          form_submitted: formSubmitted,
          certificates_verified: r.certificates_verified === null || r.certificates_verified === undefined ? null : !!r.certificates_verified,
          project_verified: projVerified,
          sheet_data: r.sheet_data ?? null,
          total_dues: totalDues,
          tg_data_status: tgData,
          tg_stage: tgStageVal,
          tg_stale_reason: r.tg_stale_reason ?? null,
          hod_stage: hodStageVal,
          hod_decided_at: r.decided_at ?? null,
          hod_remarks: r.hod_remarks ?? null,
          updated_at: tgRow?.updated_at ?? null,
          sem7_subjects_ready: sem7SubjectsReady,
          can_hod_approve: canHodApprove,
        };
      });

      const summary = {
        total: all.length,
        complete: all.filter((s) => s.tg_data_status === 'COMPLETE').length,
        partial: all.filter((s) => s.tg_data_status === 'PARTIAL').length,
        missing: all.filter((s) => s.tg_data_status === 'MISSING').length,
        outstanding: all.filter((s) => s.total_dues > 0).length,
        fees_cleared: all.filter((s) => s.fees_cleared === true).length,
        hod_pending: all.filter((s) => s.hod_stage === 'PENDING').length,
        hod_approved: all.filter((s) => s.hod_stage === 'APPROVED' || s.hod_stage === 'FORM_FORWARDED' || s.hod_stage === 'CERTIFICATE_ISSUED').length,
        hod_rejected: all.filter((s) => s.hod_stage === 'REJECTED').length,
        with_stale: all.filter((s) => s.stale_subjects > 0 || s.tg_stale_reason).length,
      };

      let students = all;
      const term = String(req.query.q || '').trim().toLowerCase();
      if (term) {
        students = students.filter(
          (s) => s.enrollment_number.toLowerCase().includes(term) || s.full_name.toLowerCase().includes(term)
        );
      }
      const sectionId = String(req.query.sectionId || '');
      if (sectionId) students = students.filter((s) => s.section_id === sectionId);
      const dataFilter = String(req.query.data || '').toUpperCase();
      if (['COMPLETE', 'PARTIAL', 'MISSING'].includes(dataFilter)) {
        students = students.filter((s) => s.tg_data_status === dataFilter);
      }
      const tgStage = String(req.query.tgStage || '').toUpperCase();
      if (tgStage) students = students.filter((s) => s.tg_stage === tgStage);
      const hodStage = String(req.query.hodStage || '').toUpperCase();
      if (hodStage) students = students.filter((s) => s.hod_stage === hodStage);
      const duesFilter = String(req.query.dues || '').toUpperCase();
      if (duesFilter === 'OUTSTANDING') students = students.filter((s) => s.total_dues > 0);
      if (duesFilter === 'CLEARED') students = students.filter((s) => s.total_dues === 0 && s.fees_cleared === true);

      const { rows: sectionOptionRows } = await db.query(
        `SELECT sec.id, sec.name, sem.semester_number
           FROM sections sec
           JOIN semesters sem ON sem.id = sec.semester_id
          WHERE sec.session_id = $1 AND sec.is_active
          ORDER BY sem.semester_number, sec.name`,
        [sessionId]
      );

      res.json({
        students,
        summary,
        min_attendance_pct: await getMinimumAttendancePct(),
        sections: (sectionOptionRows as any[]).map((sec) => ({
          id: sec.id,
          name: sec.name,
          semester_number: Number(sec.semester_number ?? 5),
        })),
      });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------- student detail ---
router.get('/students/:studentId', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) { res.status(400).json({ error: 'Invalid student id.' }); return; }
      const session = await activeSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const sessionId = session.id;

      const { rows: studentRows } = await db.query(
        `SELECT st.id, st.enrollment_number, st.full_name, st.email, st.phone,
                st.status, sec.id AS section_id, sec.name AS section_name,
                sem.semester_number, sem.name AS semester_name, sess.session_name, d.code AS department_code, d.name AS department_name
           FROM students st
           LEFT JOIN sections sec ON sec.id=st.section_id
           LEFT JOIN semesters sem ON sem.id=st.semester_id
           LEFT JOIN academic_sessions sess ON sess.id=st.session_id
           LEFT JOIN departments d ON d.id=st.department_id
          WHERE st.id=$1 AND st.status='ACTIVE' AND st.session_id=$2`,
        [studentId, sessionId]
      );
      const student = studentRows[0];
      if (!student) { res.status(404).json({ error: 'Student not found in the active session.' }); return; }

      await syncSemestersOnRead(
        [Number(student.semester_number)],
        req.query.refresh === '1',
        'hod_student_detail'
      );

      const [tgRecord, tgClearance, hodApproval, subjects, actions] = await Promise.all([
        db.query(
          `SELECT erp_attendance_total, erp_attendance_present, erp_attendance_pct,
                  fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
                  pua_cleared, form_submitted, certificates_verified, project_verified, sheet_data,
                  tg_remarks, source_import_id, updated_at
             FROM tg_student_records WHERE student_id=$1 AND session_id=$2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT tg_stage, verified_at, remarks, stale_reason, updated_at
             FROM tg_clearances WHERE student_id=$1 AND session_id=$2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT hod_stage, decided_at, remarks, form_forwarded_at, updated_at
             FROM hod_approvals WHERE student_id=$1 AND session_id=$2`,
          [studentId, sessionId]
        ),
        db.query(
          `SELECT s.code AS subject_code, s.name AS subject_name,
                  sec.name AS section_name, COALESCE(sc.faculty_stage, 'NOT_STARTED') AS faculty_stage,
                  sc.verified_at, sc.stale_reason, sc.remarks,
                  er.status AS eligibility_status, er.attendance_pct, er.mst_final_marks,
                  er.assignments_completed, er.assignments_required, ssr.sheet_data,
                  (SELECT string_agg(DISTINCT u.full_name, ', ')
                     FROM faculty_subject_assignments fsa
                     JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                     JOIN users u ON u.id=fp.user_id
                    WHERE fsa.subject_id=s.id AND fsa.section_id=st.section_id) AS faculty_names
             FROM students st
             JOIN subjects s ON s.semester_id=st.semester_id AND s.session_id=st.session_id AND s.status='ACTIVE'
             LEFT JOIN sections sec ON sec.id=st.section_id
             LEFT JOIN subject_clearances sc ON sc.student_id=st.id AND sc.subject_id=s.id
             LEFT JOIN eligibility_results er ON er.student_id=st.id AND er.subject_id=s.id
             LEFT JOIN student_subject_records ssr ON ssr.student_id=st.id AND ssr.subject_id=s.id
            WHERE st.id=$1
            ORDER BY s.code`,
          [studentId]
        ),
        db.query(
          `SELECT aa.id, aa.actor_role, aa.action, aa.record_type, aa.record_id,
                  aa.entry_stage, aa.exit_stage, aa.reason, aa.created_at,
                  (SELECT u.full_name FROM users u WHERE u.id=aa.actor_id) AS actor_name
             FROM approval_actions aa
            WHERE aa.student_id=$1
            ORDER BY aa.created_at DESC
            LIMIT 20`,
          [studentId]
        ),
      ]);

      const record = tgRecord.rows[0] as TgRow | undefined;
      const isSem7 = Number(student.semester_number) === 7;
      const subjectList = (subjects.rows as any[]).map((s) => {
        if (!isSem7) return s;
        const sem7 = evaluateSem7TgSubjectStatus(s.subject_code, s.subject_name, s.sheet_data);
        return {
          ...s,
          sem7_tg_cleared: sem7.cleared,
          sem7_assignments_completed: sem7.assignmentsCompleted,
          sem7_assignments_required: sem7.assignmentsRequired,
          sem7_labs_completed: sem7.labsCompleted,
          sem7_labs_required: sem7.labsRequired,
          sem7_additional_completed: sem7.additionalCompleted,
          sem7_additional_required: sem7.additionalRequired,
          sem7_missing_reasons: sem7.missingReasons,
        };
      });
      const sem7SubjectsReady = isSem7
        ? subjectList.length > 0 && subjectList.every((s) => s.sem7_tg_cleared === true)
        : undefined;
      const tgStage = tgClearance.rows[0]?.tg_stage ?? 'NOT_STARTED';
      const hodStage = hodApproval.rows[0]?.hod_stage ?? 'PENDING';
      const sem7ClearedCount = isSem7 ? subjectList.filter((s) => s.sem7_tg_cleared === true).length : 0;
      const sem7PendingCount = isSem7 ? subjectList.filter((s) => s.sem7_tg_cleared !== true).length : 0;

      res.json({
        student,
        tg_record: record
          ? {
              ...record,
              effective_pct: effectivePct(record),
              total_dues: tgTotalDues(record),
              data_status: tgDataStatus(record),
            }
          : null,
        tg_clearance: tgClearance.rows[0] ?? { tg_stage: 'NOT_STARTED' },
        hod_approval: hodApproval.rows[0] ?? { hod_stage: 'PENDING' },
        subjects: subjectList,
        approval_actions: actions.rows,
        summary: {
          subjects_total: subjectList.length,
          verified: subjectList.filter((s) => s.faculty_stage === 'VERIFIED').length,
          forwarded: subjectList.filter((s) => s.faculty_stage === 'FORWARDED').length,
          returned: subjectList.filter((s) => s.faculty_stage === 'RETURNED_FOR_CORRECTION').length,
          stale: subjectList.filter((s) => s.stale_reason).length,
          eligible: isSem7 ? sem7ClearedCount : subjectList.filter((s) => s.eligibility_status === 'ELIGIBLE').length,
          not_eligible: isSem7 ? 0 : subjectList.filter((s) => s.eligibility_status === 'NOT_ELIGIBLE').length,
          data_pending: isSem7 ? sem7PendingCount : subjectList.filter((s) => s.eligibility_status === 'DATA_PENDING').length,
          not_evaluated: isSem7 ? 0 : subjectList.filter((s) => !s.eligibility_status).length,
          tg_data_status: tgDataStatus(record),
          tg_stage: tgStage,
          hod_stage: hodStage,
          total_dues: tgTotalDues(record),
          sem7_subjects_ready: sem7SubjectsReady,
        },
      });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------- faculty options ---
router.get('/faculty/options', requireAuth, requireRole('HOD'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await activeSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const [subjectsRes, sectionsRes, deptRes] = await Promise.all([
        db.query(`SELECT id, code, name, credits FROM subjects WHERE status = 'ACTIVE' ORDER BY code`),
        db.query(`SELECT id, name FROM sections WHERE is_active = TRUE ORDER BY name`),
        db.query(`SELECT id, code, name FROM departments ORDER BY name LIMIT 1`),
      ]);

      res.json({
        subjects: subjectsRes.rows,
        sections: sectionsRes.rows,
        department: deptRes.rows[0] ?? null,
      });
    } catch (err) { next(err); }
  }
);

// ---------------------------------------------------------- register faculty ---
router.post('/faculty/register', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const {
        full_name,
        email,
        username,
        employee_id,
        password,
        designation,
        is_faculty,
        is_tg,
        faculty_subjects,
        tg_assignments,
      } = req.body;

      if (!full_name || !email || !employee_id) {
        res.status(400).json({ error: 'Full name, email and employee ID are required.' });
        return;
      }
      if (!is_faculty && !is_tg) {
        res.status(400).json({ error: 'At least one role (Faculty or TG) must be assigned.' });
        return;
      }

      const session = await activeSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const cleanEmail = String(email).trim().toLowerCase();
      const cleanUsername = (username ? String(username).trim() : cleanEmail.split('@')[0]).toLowerCase();
      const rawPassword = password && String(password).trim().length >= 8
        ? String(password).trim()
        : `${crypto.randomBytes(6).toString('base64url')}!9A`;
      const passwordHash = await bcrypt.hash(rawPassword, 12);
      const cleanEmpId = String(employee_id).trim().toUpperCase();
      const cleanDesig = designation ? String(designation).trim() : 'Assistant Professor';

      // Check for existing user or employee_id
      const { rows: existingUsers } = await db.query(
        `SELECT u.id, u.email, u.username, fp.id as faculty_id
           FROM users u
           LEFT JOIN faculty_profiles fp ON fp.user_id = u.id
          WHERE u.email = $1 OR u.username = $2 OR fp.employee_id = $3`,
        [cleanEmail, cleanUsername, cleanEmpId]
      );
      if (existingUsers.length > 0) {
        res.status(409).json({ error: 'A user with this email, username, or Employee ID already exists.' });
        return;
      }

      const { rows: deptRows } = await db.query(`SELECT id FROM departments LIMIT 1`);
      const deptId = deptRows[0]?.id;

      // Transactional creation
      let newUserId = '';
      let newFacultyId = '';

      await db.withTransaction(async (tx) => {
        newUserId = crypto.randomUUID();
        newFacultyId = crypto.randomUUID();

        // 1. Insert User (force password change if password was auto-generated)
        const forceRotate = !(password && String(password).trim().length >= 8);
        await tx.query(
          `INSERT INTO users (id, email, username, password_hash, full_name, status, must_change_password)
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6)`,
          [newUserId, cleanEmail, cleanUsername, passwordHash, String(full_name).trim(), forceRotate]
        );

        // 2. Insert Roles
        const roleNames: string[] = [];
        if (is_faculty) roleNames.push('FACULTY');
        if (is_tg) roleNames.push('TG');

        for (const roleName of roleNames) {
          const { rows: roleRows } = await tx.query(`SELECT id FROM roles WHERE name = $1`, [roleName]);
          if (roleRows[0]?.id) {
            await tx.query(
              `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              [newUserId, roleRows[0].id]
            );
          }
        }

        // 3. Insert Faculty Profile
        await tx.query(
          `INSERT INTO faculty_profiles (id, user_id, employee_id, designation, department_id, status)
           VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
          [newFacultyId, newUserId, cleanEmpId, cleanDesig, deptId]
        );

        // 4. Assign Faculty Subjects & Sections
        if (is_faculty && Array.isArray(faculty_subjects)) {
          for (const item of faculty_subjects) {
            const subjectId = item.subject_id;
            const sectionIds: string[] = Array.isArray(item.section_ids) ? item.section_ids : [];
            for (const sectionId of sectionIds) {
              await tx.query(
                `INSERT INTO faculty_subject_assignments (id, faculty_id, subject_id, section_id)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (faculty_id, subject_id, section_id) DO NOTHING`,
                [crypto.randomUUID(), newFacultyId, subjectId, sectionId]
              );
            }
          }
        }

        // 5. Assign TG Sections / Batches
        if (is_tg && Array.isArray(tg_assignments)) {
          for (const tgItem of tg_assignments) {
            const secId = tgItem.section_id;
            const rangeType = tgItem.range_type || 'FULL';

            if (rangeType === 'FULL') {
              await tx.query(
                `INSERT INTO tg_section_assignments (id, tg_id, section_id, session_id)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (tg_id, section_id, session_id) DO NOTHING`,
                [crypto.randomUUID(), newFacultyId, secId, session.id]
              );
            } else {
              // Range-based split (FIRST_HALF vs SECOND_HALF)
              const { rows: secStudents } = await tx.query(
                `SELECT id FROM students WHERE section_id = $1 AND status = 'ACTIVE' ORDER BY enrollment_number`,
                [secId]
              );
              const halfCount = Math.ceil(secStudents.length / 2);
              const targetStudents = rangeType === 'FIRST_HALF'
                ? secStudents.slice(0, halfCount)
                : secStudents.slice(halfCount);

              for (const st of targetStudents) {
                await tx.query(
                  `INSERT INTO tg_student_assignments (id, tg_id, student_id, session_id)
                   VALUES ($1, $2, $3, $4)
                   ON CONFLICT DO NOTHING`,
                  [crypto.randomUUID(), newFacultyId, st.id, session.id]
                );
              }
            }
          }
        }
      });

      await writeAudit({
        actorId: req.user!.id,
        actorRole: 'HOD',
        action: 'FACULTY_REGISTERED',
        entityType: 'faculty_profile',
        entityId: newFacultyId,
        newValue: { full_name, email: cleanEmail, employee_id: cleanEmpId, is_faculty, is_tg },
        ipAddress: req.ip,
      });

      res.status(201).json({
        success: true,
        user_id: newUserId,
        faculty_id: newFacultyId,
        message: `${full_name} registered successfully with roles [${is_faculty ? 'FACULTY' : ''} ${is_tg ? 'TG' : ''}].`,
      });
    } catch (err) { next(err); }
  }
);

export default router;
