/**
 * Student portal routes — Phase 7 (self-scoped read model).
 *
 * The student identity is taken ONLY from the authenticated session
 * (`req.user.studentId`); no route accepts a student id parameter, so there is
 * no IDOR surface. Every value is read from the central database:
 *  - own TG-owned record (dues, fees, ERP attendance, remarks)
 *  - own TG clearance and HOD approval (defaults: NOT_STARTED / PENDING)
 *  - per-subject clearance + eligibility snapshot + assigned faculty
 *  - the append-only approval action ledger (latest 20)
 *
 * `summary.overall_status` and `summary.next_action` are a DERIVED read model
 * (documented precedence below); they never write workflow state.
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { syncSemestersOnRead } from '../services/googleSheetsSync.js';
import {
  effectiveTotalDues,
  evaluateSem7TgSubjectStatus,
  getMinimumAttendancePct,
} from '../services/eligibilityEngine.js';

const router = Router();

interface TgRow {
  erp_attendance_total: number | null;
  erp_attendance_present: number | null;
  erp_attendance_pct: string | number | null;
  fees_cleared: boolean | null;
  library_dues: string | number | null;
  hostel_dues: string | number | null;
  transport_dues: string | number | null;
  other_dues: string | number | null;
  certificates_verified?: boolean | null;
  project_verified?: boolean | null;
  pua_cleared?: boolean | null;
  form_submitted?: boolean | null;
  sheet_data?: any;
  tg_remarks: string | null;
  updated_at: string | null;
  tg_name?: string | null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function tgDataStatus(row: TgRow | undefined | null): 'COMPLETE' | 'PARTIAL' | 'MISSING' {
  if (!row) return 'MISSING';
  const complete = row.fees_cleared !== null
    && row.erp_attendance_total !== null && row.erp_attendance_present !== null
    && row.library_dues !== null && row.hostel_dues !== null
    && row.transport_dues !== null && row.other_dues !== null;
  return complete ? 'COMPLETE' : 'PARTIAL';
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

const CLEARED_SUBJECT_STAGES = new Set(['VERIFIED', 'FORWARDED']);
const HOD_CLEARED_STAGES = new Set(['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED']);

router.get('/overview', requireAuth, requireRole('STUDENT'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = req.user!.studentId;
      if (!studentId) {
        res.status(404).json({ error: 'No active student profile is linked to this account.' });
        return;
      }

      const { rows: studentRows } = await db.query(
        `SELECT st.id, st.enrollment_number, st.full_name, st.email, st.phone, st.status,
                sec.id AS section_id, sec.name AS section_name,
                sem.semester_number, sem.name AS semester_name, sess.id AS session_id, sess.session_name,
                d.code AS department_code, d.name AS department_name,
                COALESCE(
                  (SELECT u.full_name
                     FROM tg_student_assignments tga
                     JOIN faculty_profiles fp ON fp.id=tga.tg_id
                     JOIN users u ON u.id=fp.user_id
                    WHERE tga.student_id=st.id AND tga.session_id=st.session_id
                    LIMIT 1),
                  (SELECT u.full_name
                     FROM tg_section_assignments tsa
                     JOIN faculty_profiles fp ON fp.id=tsa.tg_id
                     JOIN users u ON u.id=fp.user_id
                    WHERE tsa.section_id=st.section_id AND tsa.session_id=st.session_id
                    LIMIT 1),
                  'Not Assigned'
                ) AS tg_name
           FROM students st
           LEFT JOIN sections sec ON sec.id=st.section_id
           LEFT JOIN semesters sem ON sem.id=st.semester_id
           LEFT JOIN academic_sessions sess ON sess.id=st.session_id
           LEFT JOIN departments d ON d.id=st.department_id
          WHERE st.id=$1 AND st.status='ACTIVE'`,
        [studentId]
      );
      const student = studentRows[0];
      if (!student) {
        res.status(404).json({ error: 'Active student profile not found.' });
        return;
      }

      await syncSemestersOnRead(
        [Number(student.semester_number)],
        req.query.refresh === '1',
        'student_overview'
      );

      const [tgRecord, tgClearance, hodApproval, subjects, actions] = await Promise.all([
        db.query(
          `SELECT erp_attendance_total, erp_attendance_present, erp_attendance_pct,
                  fees_cleared, library_dues, hostel_dues, transport_dues, other_dues,
                  certificates_verified, project_verified,
                  pua_cleared, form_submitted,
                  tg_remarks, sheet_data, updated_at
             FROM tg_student_records WHERE student_id=$1 AND session_id=$2`,
          [studentId, student.session_id]
        ),
        db.query(
          `SELECT tg_stage, verified_at, remarks, stale_reason, updated_at
             FROM tg_clearances WHERE student_id=$1 AND session_id=$2`,
          [studentId, student.session_id]
        ),
        db.query(
          `SELECT hod_stage, decided_at, remarks, form_forwarded_at, updated_at
             FROM hod_approvals WHERE student_id=$1 AND session_id=$2`,
          [studentId, student.session_id]
        ),
        db.query(
          `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name, s.credits,
                  sec.name AS section_name, coalesce(sc.faculty_stage, 'NOT_STARTED') AS faculty_stage,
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
          `SELECT aa.id, aa.actor_role, aa.action, aa.record_type,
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
      const tgStage = tgClearance.rows[0]?.tg_stage ?? 'NOT_STARTED';
      const hodStage = hodApproval.rows[0]?.hod_stage ?? 'PENDING';

      const subjectList = (subjects.rows as any[]).map((s) => {
        if (isSem7) {
          const sem7 = evaluateSem7TgSubjectStatus(s.subject_code, s.subject_name, s.sheet_data);
          const displayStage =
            tgStage === 'FORWARDED'
              ? 'FORWARDED'
              : sem7.isProject
              ? (sem7.cleared ? 'SUBMITTED' : 'PENDING')
              : (sem7.cleared ? 'ELIGIBLE' : 'PENDING');
          return {
            ...s,
            display_stage: displayStage,
            sem7_tg_cleared: sem7.cleared,
            sem7_assignments_completed: sem7.assignmentsCompleted,
            sem7_assignments_required: sem7.assignmentsRequired,
            sem7_labs_completed: sem7.labsCompleted,
            sem7_labs_required: sem7.labsRequired,
            sem7_additional_completed: sem7.additionalCompleted,
            sem7_additional_required: sem7.additionalRequired,
            sem7_missing_reasons: sem7.missingReasons,
          };
        }
        return {
          ...s,
          display_stage: s.faculty_stage,
        };
      });

      const stages = subjectList.map((s) => s.faculty_stage as string);
      const verified = stages.filter((s) => s === 'VERIFIED').length;
      const forwarded = stages.filter((s) => s === 'FORWARDED').length;
      const returned = stages.filter((s) => s === 'RETURNED_FOR_CORRECTION').length;
      const blockedSubjects = stages.filter((s) => s === 'BLOCKED').length;
      const dataPending = stages.filter((s) => s === 'DATA_PENDING').length;
      const notStarted = stages.filter((s) => s === 'NOT_STARTED').length;
      const pendingVerification = stages.filter((s) => s === 'PENDING_VERIFICATION').length;
      const clearedSubjects = isSem7
        ? subjectList.filter((s) => tgStage === 'FORWARDED' || s.sem7_tg_cleared === true).length
        : stages.filter((s) => CLEARED_SUBJECT_STAGES.has(s)).length;
      const stale = subjectList.filter((s) => s.stale_reason).length;

      const eligibility = subjectList.map((s) => s.eligibility_status as string | null);
      const eligible = eligibility.filter((s) => s === 'ELIGIBLE').length;
      const notEligible = eligibility.filter((s) => s === 'NOT_ELIGIBLE').length;
      const eligibilityPending = eligibility.filter((s) => s === 'DATA_PENDING' || s === 'DATA_AVAILABLE').length;
      const notEvaluated = eligibility.filter((s) => !s).length;

      const dataStatus = tgDataStatus(record);
      const dues = tgTotalDues(record);
      const fees = record?.fees_cleared ?? null;

      // ---- derived overall status (read model; never persisted) -------------
      let overallStatus: string;
      if (HOD_CLEARED_STAGES.has(hodStage)) overallStatus = 'CLEARED';
      else if (hodStage === 'REJECTED') overallStatus = 'REJECTED';
      else if (hodStage === 'BLOCKED' || (isSem7 && tgStage === 'BLOCKED')) overallStatus = 'BLOCKED';
      else if (hodStage === 'RETURNED_FOR_CORRECTION' || (isSem7 && tgStage === 'RETURNED_FOR_CORRECTION')) {
        overallStatus = 'RETURNED_FOR_CORRECTION';
      } else if (isSem7) {
        const anyProgress = subjectList.length > 0
          && (clearedSubjects > 0 || eligible > 0 || notEligible > 0 || dataStatus !== 'MISSING' || tgStage !== 'NOT_STARTED');
        overallStatus = anyProgress ? 'IN_PROGRESS' : 'PENDING';
      } else {
        const anyProgress = subjectList.length > 0
          && (stages.some((s) => s !== 'DATA_PENDING' && s !== 'NOT_STARTED')
            || tgStage !== 'NOT_STARTED');
        overallStatus = anyProgress ? 'IN_PROGRESS' : 'PENDING';
      }

      // ---- derived next action (honest precedence) --------------------------
      let nextAction: string;
      if (HOD_CLEARED_STAGES.has(hodStage)) {
        nextAction = 'No action required — your clearance is approved by HOD.';
      } else if (hodStage === 'REJECTED') {
        nextAction = 'Your clearance was rejected. Contact the department office for details.';
      } else if (hodStage === 'BLOCKED') {
        nextAction = 'Your clearance is blocked. Contact the department office.';
      } else if (hodStage === 'RETURNED_FOR_CORRECTION') {
        nextAction = 'Your clearance was returned for correction. Review the remarks and resubmit.';
      } else if (isSem7) {
        if (tgStage === 'RETURNED_FOR_CORRECTION') {
          nextAction = 'Your clearance was returned by your Teacher Guardian for correction. Review the remarks below.';
        } else if (tgStage === 'BLOCKED') {
          nextAction = 'Your clearance is blocked by TG/Department. Contact your Teacher Guardian.';
        } else if (tgStage === 'FORWARDED') {
          nextAction = 'TG Verified & Cleared — your case has been submitted to HOD. HOD approval is pending.';
        } else if (tgStage === 'VERIFIED') {
          nextAction = 'Your TG has verified your record. Forwarding to HOD is pending.';
        } else if (dataStatus === 'MISSING') {
          nextAction = 'No TG record has been recorded for you yet. Contact your Teacher Guardian.';
        } else if (fees === false) {
          nextAction = dues > 0
            ? `Your remaining fee of ₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(dues)} is due. Clear it with the accounts office.`
            : 'Your fees are pending. Clear them with the accounts office.';
        } else if (dues > 0) {
          nextAction = `You have outstanding dues of ₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(dues)}.`;
        } else if (clearedSubjects < subjectList.length) {
          const pendingCodes = subjectList
            .filter((s) => s.sem7_tg_cleared !== true)
            .map((s) => s.subject_code)
            .join(', ');
          nextAction = `${subjectList.length - clearedSubjects} subject(s) are pending completion (${pendingCodes}) before TG forwards to HOD.`;
        } else {
          nextAction = 'All subject sheet records are complete! Awaiting TG verification & forwarding to HOD.';
        }
      } else if (dataStatus === 'MISSING') {
        nextAction = 'No TG record has been recorded for you yet. Contact your Teacher Guardian.';
      } else if (dataStatus === 'PARTIAL') {
        nextAction = 'Your TG-owned data is incomplete. Contact your Teacher Guardian.';
      } else if (fees === false) {
        nextAction = 'Your fees are pending. Clear them with the accounts office.';
      } else if (dues > 0) {
        nextAction = `You have outstanding dues of ₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(dues)}.`;
      } else if (stale > 0) {
        nextAction = `${stale} subject clearance(s) became stale after data changes; faculty re-verification is pending.`;
      } else if (blockedSubjects > 0) {
        nextAction = `${blockedSubjects} subject clearance(s) are blocked. Contact the department office.`;
      } else if (tgStage === 'NOT_STARTED' || tgStage === 'PENDING_VERIFICATION') {
        nextAction = 'Your TG verification is pending.';
      } else if (clearedSubjects < subjectList.length) {
        nextAction = `${subjectList.length - clearedSubjects} subject(s) are awaiting faculty verification or forwarding.`;
      } else {
        nextAction = 'All subject clearances are complete; your case is awaiting HOD approval.';
      }

      res.json({
        student,
        tg_record: record
          ? {
              ...record,
              tg_name: student.tg_name || 'Assigned TG',
              pua_cleared: record.pua_cleared ?? null,
              form_submitted: record.form_submitted ?? null,
              effective_pct: effectivePct(record),
              total_dues: dues,
              data_status: dataStatus,
            }
          : null,
        tg_clearance: tgClearance.rows[0] ?? { tg_stage: 'NOT_STARTED' },
        hod_approval: hodApproval.rows[0] ?? { hod_stage: 'PENDING' },
        subjects: subjectList,
        approval_actions: actions.rows,
        summary: {
          is_sem7: isSem7,
          subjects_total: subjectList.length,
          subjects_cleared: clearedSubjects,
          verified,
          forwarded,
          returned,
          blocked: blockedSubjects,
          data_pending: dataPending,
          not_started: notStarted,
          pending_verification: pendingVerification,
          stale,
          eligible,
          not_eligible: notEligible,
          eligibility_pending: eligibilityPending,
          not_evaluated: notEvaluated,
          tg_data_status: dataStatus,
          tg_stage: tgStage,
          hod_stage: hodStage,
          fees_cleared: fees,
          total_dues: dues,
          effective_erp_pct: effectivePct(record),
          min_attendance_pct: await getMinimumAttendancePct(),
          overall_status: overallStatus,
          next_action: nextAction,
        },
      });
    } catch (err) { next(err); }
  });

export default router;
