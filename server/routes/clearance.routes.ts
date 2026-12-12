/**
 * Clearance workflow routes — Phase 8.
 *
 * The ONLY module that writes workflow state:
 *   FACULTY  VERIFY / RETURN  → subject_clearances (per student×subject)
 *   TG       VERIFY / FORWARD / RETURN / BLOCK → tg_clearances (per student×session)
 *   HOD      APPROVE / REJECT / RETURN → hod_approvals (per student×session)
 *
 * Rules that are enforced here (never trusted from the client):
 *  - Identity, role, active session and resource ownership are resolved from
 *    the database. Faculty must own the subject×section assignment; TG must own
 *    the student through tg_section_assignments / tg_student_assignments; HOD
 *    is department-wide.
 *  - Every transition runs in a transaction with row locks, so concurrent
 *    actions cannot double-decide or race an import.
 *  - Every action appends to the append-only approval_actions ledger and to
 *    audit_logs. Entry/exit stages are recorded exactly.
 *  - TG FORWARD requires: TG data COMPLETE, fees cleared, zero dues, all
 *    subject clearances VERIFIED/FORWARDED and none stale.
 *  - HOD APPROVE requires: TG stage FORWARDED (not stale) plus the same
 *    complete-data / zero-dues / all-subjects-cleared prerequisites.
 *  - HOD RETURN sends the case back to the TG (TG stage
 *    RETURNED_FOR_CORRECTION); a later TG FORWARD resets the HOD decision to
 *    PENDING for a fresh review.
 *  - Re-verification clears stale_reason on the record it verifies.
 */
import { Router, Response } from 'express';
import crypto from 'crypto';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { writeHodApprovalToGoogleSheet, writeBulkHodApprovalsToGoogleSheet } from '../services/googleSheetsSync.js';
import { writeAudit } from '../services/auditService.js';
import { notifyClearanceEvent } from '../services/notificationService.js';
import { evaluateSem7TgSubjectStatus } from '../services/eligibilityEngine.js';

const router = Router();

type Tx = { query(sql: string, params?: any[]): Promise<{ rows: any[]; rowCount: number }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string): boolean => UUID_RE.test(value);

const SUBJECT_ACTIONS = new Set(['VERIFY', 'RETURN']);
const TG_ACTIONS = new Set(['VERIFY', 'FORWARD', 'RETURN', 'BLOCK']);
const HOD_ACTIONS = new Set(['APPROVE', 'REJECT', 'RETURN']);

const CLEARED_SUBJECT_STAGES = new Set(['VERIFIED', 'FORWARDED']);
const HOD_LOCKED_STAGES = new Set(['APPROVED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED', 'REJECTED']);

class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'HttpError';
  }
}

function badRequest(message: string, code = 'VALIDATION_ERROR'): never {
  throw new HttpError(400, message, code);
}

function conflict(message: string, code = 'INVALID_TRANSITION'): never {
  throw new HttpError(409, message, code);
}

function normaliseRemarks(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function requireRemarks(value: string | null, action: string): string {
  if (!value) throw new HttpError(400, `${action} requires remarks explaining the decision.`, 'REMARKS_REQUIRED');
  if (value.length > 2000) throw new HttpError(400, 'Remarks must be 2000 characters or fewer.', 'REMARKS_TOO_LONG');
  return value;
}

async function activeSessionId(): Promise<string | null> {
  const { rows } = await db.query(`SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`);
  return rows[0]?.id ?? null;
}

interface ActiveStudent {
  id: string;
  enrollment_number: string;
  full_name: string;
  section_id: string;
  section_name: string | null;
  semester_id: string;
  semester_number: number;
  session_id: string;
}

async function loadActiveStudent(studentId: string, sessionId: string): Promise<ActiveStudent | null> {
  const { rows } = await db.query(
    `SELECT st.id, st.enrollment_number, st.full_name, st.section_id,
            sec.name AS section_name, st.semester_id,
            COALESCE(sem.semester_number, 5)::int AS semester_number,
            st.session_id
       FROM students st
       LEFT JOIN sections sec ON sec.id = st.section_id
       LEFT JOIN semesters sem ON sem.id = st.semester_id
      WHERE st.id = $1 AND st.status = 'ACTIVE' AND st.session_id = $2`,
    [studentId, sessionId]
  );
  return (rows[0] as ActiveStudent) ?? null;
}

/** Session-scoped TG authority (stricter than the generic middleware helper). */
async function canTgActOnStudent(user: AuthenticatedRequest['user'], studentId: string, sessionId: string): Promise<boolean> {
  if (!user?.facultyProfileId || !user.roles.includes('TG')) return false;
  const { rows } = await db.query(
    `SELECT 1
       FROM students st
      WHERE st.id = $1 AND st.status = 'ACTIVE' AND st.session_id = $3
        AND (EXISTS (SELECT 1 FROM tg_section_assignments tsa
                      WHERE tsa.tg_id = $2 AND tsa.section_id = st.section_id AND tsa.session_id = $3)
          OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                      WHERE tga.tg_id = $2 AND tga.student_id = st.id AND tga.session_id = $3))
      LIMIT 1`,
    [studentId, user.facultyProfileId, sessionId]
  );
  return rows.length > 0;
}

async function isAssignedToSubject(user: AuthenticatedRequest['user'], subjectId: string, sectionId: string): Promise<boolean> {
  if (!user?.facultyProfileId || !user.roles.includes('FACULTY')) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM faculty_subject_assignments
      WHERE faculty_id = $1 AND subject_id = $2 AND section_id = $3 LIMIT 1`,
    [user.facultyProfileId, subjectId, sectionId]
  );
  return rows.length > 0;
}

// ---------------------------------------------------------------- primitives ---

async function lockSubjectClearance(tx: Tx, studentId: string, subjectId: string, sectionId: string): Promise<any> {
  await tx.query(
    `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'NOT_STARTED', now())
     ON CONFLICT (student_id, subject_id) DO NOTHING`,
    [studentId, subjectId, sectionId]
  );
  const { rows } = await tx.query(
    `SELECT id, student_id, subject_id, section_id, eligibility_status, faculty_stage,
            verified_at, verified_by, remarks, stale_reason, updated_at
       FROM subject_clearances
      WHERE student_id = $1 AND subject_id = $2
      FOR UPDATE`,
    [studentId, subjectId]
  );
  return rows[0];
}

async function lockTgClearance(tx: Tx, studentId: string, sessionId: string): Promise<any> {
  await tx.query(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     VALUES (gen_random_uuid(), $1, $2, 'NOT_STARTED')
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [studentId, sessionId]
  );
  const { rows } = await tx.query(
    `SELECT id, student_id, session_id, tg_stage, verified_at, verified_by, remarks, stale_reason, updated_at
       FROM tg_clearances
      WHERE student_id = $1 AND session_id = $2
      FOR UPDATE`,
    [studentId, sessionId]
  );
  return rows[0];
}

async function lockHodApproval(tx: Tx, studentId: string, sessionId: string): Promise<any> {
  await tx.query(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     VALUES (gen_random_uuid(), $1, $2, 'PENDING')
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [studentId, sessionId]
  );
  const { rows } = await tx.query(
    `SELECT id, student_id, session_id, hod_stage, decided_at, decided_by, remarks, form_forwarded_at, updated_at
       FROM hod_approvals
      WHERE student_id = $1 AND session_id = $2
      FOR UPDATE`,
    [studentId, sessionId]
  );
  return rows[0];
}

async function lockTgRecord(tx: Tx, studentId: string, sessionId: string): Promise<any | null> {
  const { rows } = await tx.query(
    `SELECT id, student_id, session_id, erp_attendance_total, erp_attendance_present,
            erp_attendance_pct, fees_cleared, library_dues, hostel_dues, transport_dues,
            other_dues, certificates_verified, project_verified, pua_cleared, form_submitted,
            tg_remarks, updated_at
       FROM tg_student_records
      WHERE student_id = $1 AND session_id = $2
      FOR UPDATE`,
    [studentId, sessionId]
  );
  return rows[0] ?? null;
}

function getSem7MissingChecklistItems(record: any | null): string[] {
  const missing: string[] = [];
  if (record?.fees_cleared !== true) missing.push('Institutional Fee Nil');
  if (record?.pua_cleared !== true) missing.push('Pre University Assessment (PUA)');
  if (record?.form_submitted !== true) missing.push('No Dues Form Submitted');
  if (record?.project_verified !== true) missing.push('Major Project Verification');
  return missing;
}

/**
 * Checks whether all Sem 7 subjects synced from the Google Sheet are complete for TG verification/forward:
 * - AD701..AD703: Assignments (5/5), Lab records (10/10), Additional Assessment (5/5)
 * - AD706 (Major Project): final_submit recorded in sheet_data
 */
async function loadSem7IncompleteSubjects(tx: Tx, studentId: string, sessionId: string, semesterId: string): Promise<string[]> {
  const { rows } = await tx.query(
    `SELECT s.code, s.name, ssr.sheet_data
       FROM subjects s
       LEFT JOIN student_subject_records ssr ON ssr.student_id = $1 AND ssr.subject_id = s.id
      WHERE s.session_id = $2 AND s.semester_id = $3 AND s.status = 'ACTIVE'
      ORDER BY s.code`,
    [studentId, sessionId, semesterId]
  );
  if (rows.length === 0) return ['No active Sem 7 subjects found'];

  const incomplete: string[] = [];
  for (const r of rows as any[]) {
    const code = String(r.code || '').toUpperCase();
    const res = evaluateSem7TgSubjectStatus(code, r.name, r.sheet_data);
    if (!res.cleared) {
      incomplete.push(`${code} (${res.missingReasons.join(', ')})`);
    }
  }
  return incomplete;
}

function isTgDataComplete(row: any | null): boolean {
  if (!row) return false;
  const hasAtt =
    row.erp_attendance_pct !== null ||
    (row.erp_attendance_total !== null && row.erp_attendance_present !== null);
  return row.fees_cleared !== null
    && hasAtt
    && row.library_dues !== null && row.hostel_dues !== null
    && row.transport_dues !== null && row.other_dues !== null;
}

function tgTotalDues(row: any | null): number {
  if (!row) return 0;
  return [row.library_dues, row.hostel_dues, row.transport_dues, row.other_dues]
    .reduce((sum, value) => sum + (value === null || value === undefined ? 0 : Number(value) || 0), 0);
}

interface SubjectPrereqResult {
  total: number;
  rows: any[];
  missing: number;
  badStages: Array<{ subject_code: string; faculty_stage: string }>;
  stale: Array<{ subject_code: string; stale_reason: string }>;
}

async function loadSubjectPrerequisites(tx: Tx, studentId: string, sessionId: string, semesterId: string): Promise<SubjectPrereqResult> {
  const { rows: expectedRows } = await tx.query(
    `SELECT count(*)::int AS n
       FROM subjects s
      WHERE s.session_id = $1 AND s.status = 'ACTIVE' AND s.semester_id = $2`,
    [sessionId, semesterId]
  );
  const expected = Number(expectedRows[0]?.n ?? 0);

  const { rows } = await tx.query(
    `SELECT sc.id, sc.subject_id, sc.faculty_stage, sc.stale_reason, s.code AS subject_code
       FROM subject_clearances sc
       JOIN subjects s ON s.id = sc.subject_id AND s.status = 'ACTIVE' AND s.session_id = $2
      WHERE sc.student_id = $1
      FOR UPDATE OF sc`,
    [studentId, sessionId]
  );

  const badStages = rows
    .filter((r) => !CLEARED_SUBJECT_STAGES.has(String(r.faculty_stage)))
    .map((r) => ({ subject_code: String(r.subject_code), faculty_stage: String(r.faculty_stage) }));
  const stale = rows
    .filter((r) => r.stale_reason)
    .map((r) => ({ subject_code: String(r.subject_code), stale_reason: String(r.stale_reason) }));

  return {
    total: rows.length,
    rows,
    missing: Math.max(0, expected - rows.length),
    badStages,
    stale,
  };
}

interface ApprovalActionInput {
  actorId: string;
  actorRole: string;
  action: string;
  recordType: 'SUBJECT' | 'TG' | 'HOD';
  recordId: string;
  studentId: string;
  entryStage: string | null;
  exitStage: string;
  reason: string | null;
}

async function insertApprovalAction(tx: Tx, input: ApprovalActionInput): Promise<string> {
  const id = crypto.randomUUID();
  await tx.query(
    `INSERT INTO approval_actions
       (id, actor_id, actor_role, action, record_type, record_id, student_id,
        entry_stage, exit_stage, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
    [
      id,
      input.actorId,
      input.actorRole,
      input.action,
      input.recordType,
      input.recordId,
      input.studentId,
      input.entryStage,
      input.exitStage,
      input.reason,
    ]
  );
  return id;
}

function sendError(res: Response, err: unknown, next: (e?: unknown) => void): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  next(err);
}

// ================================================================ FACULTY =====
/**
 * POST /api/clearance/subjects/:subjectId/students/:studentId/action
 * Body: { action: 'VERIFY' | 'RETURN', sectionId, remarks? }
 *
 * VERIFY: any stage except VERIFIED (no stale), FORWARDED (no stale) and
 *         BLOCKED. A stale VERIFIED/FORWARDED row may be re-verified, which
 *         clears stale_reason.
 * RETURN: remarks required; not allowed once FORWARDED or BLOCKED. Clears the
 *         current verification timestamps because the clearance is no longer
 *         affirmed.
 */
router.post('/subjects/:subjectId/students/:studentId/action', requireAuth, requireRole('FACULTY'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const subjectId = String(req.params.subjectId);
      const studentId = String(req.params.studentId);
      if (!isUuid(subjectId) || !isUuid(studentId)) {
        badRequest('Invalid subject or student id.', 'INVALID_ID');
      }
      const sectionId = String(req.body?.sectionId || '');
      if (!isUuid(sectionId)) badRequest('sectionId is required.', 'SECTION_REQUIRED');

      const action = String(req.body?.action || '').toUpperCase();
      if (!SUBJECT_ACTIONS.has(action)) badRequest('action must be VERIFY or RETURN.', 'INVALID_ACTION');

      const remarks = normaliseRemarks(req.body?.remarks);
      if (action === 'RETURN') requireRemarks(remarks, 'RETURN');
      if (remarks && remarks.length > 2000) badRequest('Remarks must be 2000 characters or fewer.', 'REMARKS_TOO_LONG');

      const sessionId = await activeSessionId();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const student = await loadActiveStudent(studentId, sessionId);
      if (!student) { res.status(404).json({ error: 'Active student not found in the current session.' }); return; }
      if (student.section_id !== sectionId) {
        conflict('The student is not in the requested section.', 'SECTION_MISMATCH');
      }

      const { rows: subjectRows } = await db.query(
        `SELECT id, code, name FROM subjects
          WHERE id = $1 AND session_id = $2 AND status = 'ACTIVE'`,
        [subjectId, sessionId]
      );
      if (!subjectRows[0]) { res.status(404).json({ error: 'Active subject not found in the current session.' }); return; }

      if (!(await isAssignedToSubject(req.user, subjectId, sectionId))) {
        res.status(403).json({ error: 'You are not assigned to this subject and section.' });
        return;
      }

      const outcome = await db.withTransaction(async (tx) => {
        const row = await lockSubjectClearance(tx, studentId, subjectId, sectionId);
        const entryStage = String(row.faculty_stage);

        const { rows: eligRows } = await tx.query(
          `SELECT status FROM eligibility_results WHERE student_id = $1 AND subject_id = $2`,
          [studentId, subjectId]
        );
        const eligibilityStatus = eligRows[0]?.status ?? null;

        if (action === 'VERIFY') {
          const stale = row.stale_reason as string | null;
          if (entryStage === 'BLOCKED') {
            conflict('This subject clearance is blocked. Contact the department office.', 'CLEARANCE_BLOCKED');
          }
          if (entryStage === 'VERIFIED' && !stale) {
            conflict('This subject clearance is already verified.', 'ALREADY_VERIFIED');
          }
          if (entryStage === 'FORWARDED' && !stale) {
            conflict('This subject clearance has already been forwarded to the HOD.', 'ALREADY_FORWARDED');
          }

          const { rows: updated } = await tx.query(
            `UPDATE subject_clearances
                SET faculty_stage = 'VERIFIED',
                    eligibility_status = $2,
                    verified_at = now(),
                    verified_by = $3,
                    stale_reason = NULL,
                    remarks = COALESCE($4, remarks),
                    updated_at = now()
              WHERE id = $1
              RETURNING id, student_id, subject_id, section_id, eligibility_status, faculty_stage,
                        verified_at, verified_by, remarks, stale_reason, updated_at`,
            [row.id, eligibilityStatus, req.user!.id, remarks]
          );

          const actionId = await insertApprovalAction(tx, {
            actorId: req.user!.id,
            actorRole: 'FACULTY',
            action: 'VERIFY',
            recordType: 'SUBJECT',
            recordId: row.id,
            studentId,
            entryStage,
            exitStage: 'VERIFIED',
            reason: remarks,
          });

          await notifyClearanceEvent(tx, {
            actorId: req.user!.id,
            studentId,
            studentName: student.full_name,
            enrollmentNumber: student.enrollment_number,
            recordType: 'SUBJECT',
            action: 'VERIFY',
            stage: 'VERIFIED',
            subject: { id: subjectId, code: subjectRows[0].code, name: subjectRows[0].name },
            remarks,
          });

          return { entryStage, exitStage: 'VERIFIED', record: updated[0], actionId };
        }

        // RETURN
        if (entryStage === 'FORWARDED') {
          conflict('This subject clearance has been forwarded to the HOD and can no longer be returned by faculty.', 'ALREADY_FORWARDED');
        }
        if (entryStage === 'BLOCKED') {
          conflict('This subject clearance is blocked. Contact the department office.', 'CLEARANCE_BLOCKED');
        }

        const { rows: updated } = await tx.query(
          `UPDATE subject_clearances
              SET faculty_stage = 'RETURNED_FOR_CORRECTION',
                  eligibility_status = $2,
                  verified_at = NULL,
                  verified_by = NULL,
                  stale_reason = NULL,
                  remarks = $3,
                  updated_at = now()
            WHERE id = $1
            RETURNING id, student_id, subject_id, section_id, eligibility_status, faculty_stage,
                      verified_at, verified_by, remarks, stale_reason, updated_at`,
          [row.id, eligibilityStatus, remarks]
        );

        const actionId = await insertApprovalAction(tx, {
          actorId: req.user!.id,
          actorRole: 'FACULTY',
          action: 'RETURN',
          recordType: 'SUBJECT',
          recordId: row.id,
          studentId,
          entryStage,
          exitStage: 'RETURNED_FOR_CORRECTION',
          reason: remarks,
        });

        await notifyClearanceEvent(tx, {
          actorId: req.user!.id,
          studentId,
          studentName: student.full_name,
          enrollmentNumber: student.enrollment_number,
          recordType: 'SUBJECT',
          action: 'RETURN',
          stage: 'RETURNED_FOR_CORRECTION',
          subject: { id: subjectId, code: subjectRows[0].code, name: subjectRows[0].name },
          remarks,
        });

        return { entryStage, exitStage: 'RETURNED_FOR_CORRECTION', record: updated[0], actionId };
      });

      await writeAudit({
        actorId: req.user!.id,
        actorRole: 'FACULTY',
        action: action === 'VERIFY' ? 'SUBJECT_CLEARANCE_VERIFIED' : 'SUBJECT_CLEARANCE_RETURNED',
        entityType: 'subject_clearance',
        entityId: outcome.record.id,
        oldValue: { faculty_stage: outcome.entryStage },
        newValue: { faculty_stage: outcome.exitStage, remarks },
        reason: remarks,
        ipAddress: req.ip,
      });

      res.json({
        action,
        record_type: 'SUBJECT',
        student_id: studentId,
        subject_id: subjectId,
        subject_code: subjectRows[0].code,
        entry_stage: outcome.entryStage,
        exit_stage: outcome.exitStage,
        approval_action_id: outcome.actionId,
        record: outcome.record,
      });
    } catch (err) { sendError(res, err, next); }
  });

// ===================================================================== TG =====
/**
 * POST /api/clearance/tg/students/:studentId/action
 * Body: { action: 'VERIFY' | 'FORWARD' | 'RETURN' | 'BLOCK', remarks? }
 */
router.post('/tg/students/:studentId/action', requireAuth, requireRole('TG'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) badRequest('Invalid student id.', 'INVALID_ID');

      const action = String(req.body?.action || '').toUpperCase();
      if (!TG_ACTIONS.has(action)) badRequest('action must be VERIFY, FORWARD, RETURN or BLOCK.', 'INVALID_ACTION');

      const remarks = normaliseRemarks(req.body?.remarks);
      if ((action === 'RETURN' || action === 'BLOCK') && !remarks) {
        requireRemarks(remarks, action); // always throws with REMARKS_REQUIRED
      }
      if (remarks && remarks.length > 2000) badRequest('Remarks must be 2000 characters or fewer.', 'REMARKS_TOO_LONG');

      const sessionId = await activeSessionId();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const student = await loadActiveStudent(studentId, sessionId);
      if (!student) { res.status(404).json({ error: 'Active student not found in the current session.' }); return; }

      if (!(await canTgActOnStudent(req.user, studentId, sessionId))) {
        res.status(403).json({ error: 'This student is not in your TG assignment.' });
        return;
      }

      const outcome = await db.withTransaction(async (tx) => {
        // Lock order is HOD → TG → subjects everywhere in this module so
        // concurrent TG/HOD actions cannot deadlock each other.
        const hod = await lockHodApproval(tx, studentId, sessionId);
        const tg = await lockTgClearance(tx, studentId, sessionId);
        const entryStage = String(tg.tg_stage);
        const record = await lockTgRecord(tx, studentId, sessionId);

        if (action === 'VERIFY') {
          if (entryStage === 'BLOCKED') {
            conflict('This TG clearance is blocked. Contact the department office.', 'CLEARANCE_BLOCKED');
          }
          if (entryStage === 'FORWARDED') {
            conflict('This case has been forwarded to the HOD; it must be returned before re-verification.', 'ALREADY_FORWARDED');
          }
          if (entryStage === 'VERIFIED' && !tg.stale_reason) {
            conflict('This TG clearance is already verified.', 'ALREADY_VERIFIED');
          }
          if (!isTgDataComplete(record)) {
            conflict('TG data is incomplete. Fees status, ERP totals and all four dues heads are required before verification.', 'TG_DATA_INCOMPLETE');
          }

          // Sem 7 workflow: requires complete eligible subject sheets + all 4 TG checklist gates before verifying/forwarding.
          if (student.semester_number === 7) {
            const incompleteSubjects = await loadSem7IncompleteSubjects(tx, studentId, sessionId, student.semester_id);
            if (incompleteSubjects.length > 0) {
              conflict(
                `Cannot verify until all 7th Sem subject data is complete and eligible in Google Sheet: ${incompleteSubjects.join(', ')}.`,
                'SEM7_SUBJECTS_INCOMPLETE'
              );
            }
            const missingSem7 = getSem7MissingChecklistItems(record);
            if (missingSem7.length > 0) {
              conflict(`All 4 verification checks must be cleared first: ${missingSem7.join(', ')}.`, 'SEM7_CHECKLIST_INCOMPLETE');
            }
            const { rows: sem7Subs } = await tx.query(
              `SELECT id FROM subjects WHERE session_id = $1 AND semester_id = $2 AND status = 'ACTIVE'`,
              [sessionId, student.semester_id]
            );
            for (const sub of sem7Subs) {
              await tx.query(
                `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, verified_at, verified_by, stale_reason, updated_at)
                 VALUES (gen_random_uuid(), $1, $2, $3, 'VERIFIED', now(), $4, NULL, now())
                 ON CONFLICT (student_id, subject_id) DO UPDATE SET
                   faculty_stage = CASE WHEN subject_clearances.faculty_stage = 'FORWARDED' THEN 'FORWARDED' ELSE 'VERIFIED' END,
                   verified_at = COALESCE(subject_clearances.verified_at, now()),
                   verified_by = COALESCE(subject_clearances.verified_by, $4),
                   stale_reason = NULL,
                   updated_at = now()`,
                [studentId, sub.id, student.section_id, req.user!.id]
              );
            }
          }

          const { rows: updated } = await tx.query(
            `UPDATE tg_clearances
                SET tg_stage = 'VERIFIED',
                    verified_at = now(),
                    verified_by = $2,
                    stale_reason = NULL,
                    remarks = COALESCE($3, remarks),
                    updated_at = now()
              WHERE id = $1
              RETURNING id, student_id, session_id, tg_stage, verified_at, verified_by, remarks, stale_reason, updated_at`,
            [tg.id, req.user!.id, remarks]
          );

          const actionId = await insertApprovalAction(tx, {
            actorId: req.user!.id,
            actorRole: 'TG',
            action: 'VERIFY',
            recordType: 'TG',
            recordId: tg.id,
            studentId,
            entryStage,
            exitStage: 'VERIFIED',
            reason: remarks,
          });

          await notifyClearanceEvent(tx, {
            actorId: req.user!.id,
            studentId,
            studentName: student.full_name,
            enrollmentNumber: student.enrollment_number,
            recordType: 'TG',
            action: 'VERIFY',
            stage: 'VERIFIED',
            remarks,
          });

          return { entryStage, exitStage: 'VERIFIED', record: updated[0], actionId, subjectRows: [] as any[] };
        }

        if (action === 'FORWARD') {
          if (entryStage !== 'VERIFIED') {
            conflict('TG clearance must be verified before it can be forwarded.', 'NOT_VERIFIED');
          }
          if (tg.stale_reason) {
            conflict('TG clearance is stale. Re-verify it before forwarding.', 'STALE_CLEARANCE');
          }
          if (!isTgDataComplete(record)) {
            conflict('TG data is incomplete; complete the TG workbook first.', 'TG_DATA_INCOMPLETE');
          }
          if (record.fees_cleared !== true) {
            conflict('Fees are not cleared for this student.', 'FEES_PENDING');
          }
          // Sem 5 enforces project & separate faculty subject approvals.
          // Sem 7 enforces complete eligible subject sheets + all 4 TG checklist checks before forwarding to HOD.
          if (student.semester_number === 7) {
            const incompleteSubjects = await loadSem7IncompleteSubjects(tx, studentId, sessionId, student.semester_id);
            if (incompleteSubjects.length > 0) {
              conflict(
                `Cannot forward to HOD until all 7th Sem subject data is complete and eligible in Google Sheet: ${incompleteSubjects.join(', ')}.`,
                'SEM7_SUBJECTS_INCOMPLETE'
              );
            }
            const missingSem7 = getSem7MissingChecklistItems(record);
            if (missingSem7.length > 0) {
              conflict(`All 4 verification checks must be cleared before forwarding to HOD: ${missingSem7.join(', ')}.`, 'SEM7_CHECKLIST_INCOMPLETE');
            }
          } else if (record.project_verified !== true) {
            conflict('Project work & guide sign-off must be verified by the TG before forwarding.', 'PROJECT_NOT_VERIFIED');
          }
          const dues = tgTotalDues(record);
          if (dues > 0) {
            conflict(`Outstanding dues of ₹${dues.toFixed(2)} must be cleared before forwarding.`, 'DUES_OUTSTANDING');
          }

          let forwardedSubjectIds: string[] = [];
          let forwardedSubjectRows: any[] = [];
          if (student.semester_number === 7) {
            const { rows: sem7Subs } = await tx.query(
              `SELECT id, id AS subject_id, code AS subject_code FROM subjects WHERE session_id = $1 AND semester_id = $2 AND status = 'ACTIVE'`,
              [sessionId, student.semester_id]
            );
            for (const sub of sem7Subs) {
              await tx.query(
                `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, verified_at, verified_by, stale_reason, updated_at)
                 VALUES (gen_random_uuid(), $1, $2, $3, 'FORWARDED', now(), $4, NULL, now())
                 ON CONFLICT (student_id, subject_id) DO UPDATE SET
                   faculty_stage = 'FORWARDED',
                   verified_at = COALESCE(subject_clearances.verified_at, now()),
                   verified_by = COALESCE(subject_clearances.verified_by, $4),
                   stale_reason = NULL,
                   updated_at = now()`,
                [studentId, sub.id, student.section_id, req.user!.id]
              );
            }
            forwardedSubjectIds = sem7Subs.map((r) => r.id);
            forwardedSubjectRows = sem7Subs;
          } else {
            const prereq = await loadSubjectPrerequisites(tx, studentId, sessionId, student.semester_id);
            if (prereq.missing > 0) {
              conflict(`${prereq.missing} subject clearance(s) are missing for this student.`, 'SUBJECT_CLEARANCES_MISSING');
            }
            if (prereq.badStages.length > 0) {
              const list = prereq.badStages.map((s) => `${s.subject_code} (${s.faculty_stage})`).join(', ');
              conflict(`All subject clearances must be verified or forwarded first. Pending: ${list}.`, 'SUBJECTS_NOT_CLEARED');
            }
            if (prereq.stale.length > 0) {
              const list = prereq.stale.map((s) => s.subject_code).join(', ');
              conflict(`Stale subject clearance(s) must be re-verified first: ${list}.`, 'STALE_SUBJECT_CLEARANCES');
            }
            forwardedSubjectIds = prereq.rows.map((r) => r.subject_id);
            forwardedSubjectRows = prereq.rows;
          }

          const { rows: updated } = await tx.query(
            `UPDATE tg_clearances
                SET tg_stage = 'FORWARDED',
                    stale_reason = NULL,
                    remarks = COALESCE($2, remarks),
                    updated_at = now()
              WHERE id = $1
              RETURNING id, student_id, session_id, tg_stage, verified_at, verified_by, remarks, stale_reason, updated_at`,
            [tg.id, remarks]
          );

          // Subject rows are forwarded together with the case so HOD dashboards
          // reflect exactly what reached the final approver.
          await tx.query(
            `UPDATE subject_clearances
                SET faculty_stage = 'FORWARDED', updated_at = now()
              WHERE student_id = $1
                AND subject_id = ANY($2::uuid[])
                AND faculty_stage = 'VERIFIED'`,
            [studentId, forwardedSubjectIds]
          );

          // Resubmission after an HOD return starts a fresh HOD review.
          if (hod.hod_stage === 'RETURNED_FOR_CORRECTION') {
            await tx.query(
              `UPDATE hod_approvals
                  SET hod_stage = 'PENDING', decided_at = NULL, decided_by = NULL,
                      remarks = NULL, form_forwarded_at = NULL, updated_at = now()
                WHERE id = $1`,
              [hod.id]
            );
          }

          const actionId = await insertApprovalAction(tx, {
            actorId: req.user!.id,
            actorRole: 'TG',
            action: 'FORWARD',
            recordType: 'TG',
            recordId: tg.id,
            studentId,
            entryStage,
            exitStage: 'FORWARDED',
            reason: remarks,
          });

          await notifyClearanceEvent(tx, {
            actorId: req.user!.id,
            studentId,
            studentName: student.full_name,
            enrollmentNumber: student.enrollment_number,
            recordType: 'TG',
            action: 'FORWARD',
            stage: 'FORWARDED',
            remarks,
          });

          return {
            entryStage,
            exitStage: 'FORWARDED',
            record: updated[0],
            actionId,
            subjectRows: forwardedSubjectRows,
            hodReset: hod.hod_stage === 'RETURNED_FOR_CORRECTION',
          };
        }

        // RETURN / BLOCK
        if (entryStage === 'BLOCKED' && action === 'RETURN') {
          conflict('This TG clearance is blocked. Contact the department office.', 'CLEARANCE_BLOCKED');
        }
        if (action === 'BLOCK' && entryStage === 'BLOCKED') {
          conflict('This TG clearance is already blocked.', 'ALREADY_BLOCKED');
        }
        if (action === 'BLOCK' && entryStage === 'FORWARDED') {
          conflict('A forwarded case must be returned by the HOD before it can be blocked.', 'ALREADY_FORWARDED');
        }

        if (HOD_LOCKED_STAGES.has(String(hod.hod_stage))) {
          conflict('The HOD has already decided this case; it cannot be changed by the TG.', 'HOD_DECISION_LOCKED');
        }

        const exitStage = action === 'BLOCK' ? 'BLOCKED' : 'RETURNED_FOR_CORRECTION';
        const { rows: updated } = await tx.query(
          `UPDATE tg_clearances
              SET tg_stage = $2,
                  stale_reason = NULL,
                  remarks = $3,
                  updated_at = now()
            WHERE id = $1
            RETURNING id, student_id, session_id, tg_stage, verified_at, verified_by, remarks, stale_reason, updated_at`,
          [tg.id, exitStage, remarks]
        );

        const actionId = await insertApprovalAction(tx, {
          actorId: req.user!.id,
          actorRole: 'TG',
          action: action === 'BLOCK' ? 'BLOCK' : 'RETURN',
          recordType: 'TG',
          recordId: tg.id,
          studentId,
          entryStage,
          exitStage,
          reason: remarks,
        });

        await notifyClearanceEvent(tx, {
          actorId: req.user!.id,
          studentId,
          studentName: student.full_name,
          enrollmentNumber: student.enrollment_number,
          recordType: 'TG',
          action: action === 'BLOCK' ? 'BLOCK' : 'RETURN',
          stage: exitStage,
          remarks,
        });

        return { entryStage, exitStage, record: updated[0], actionId, subjectRows: [] as any[] };
      });

      await writeAudit({
        actorId: req.user!.id,
        actorRole: 'TG',
        action: `TG_CLEARANCE_${action}`,
        entityType: 'tg_clearance',
        entityId: outcome.record.id,
        oldValue: { tg_stage: outcome.entryStage },
        newValue: { tg_stage: outcome.exitStage, remarks },
        reason: remarks,
        ipAddress: req.ip,
      });

      res.json({
        action,
        record_type: 'TG',
        student_id: studentId,
        entry_stage: outcome.entryStage,
        exit_stage: outcome.exitStage,
        approval_action_id: outcome.actionId,
        subject_rows: outcome.subjectRows.length,
        hod_reset: (outcome as any).hodReset ?? false,
        record: outcome.record,
      });
    } catch (err) { sendError(res, err, next); }
  });

// ==================================================================== HOD =====
async function validateHodApprovalPrerequisites(
  tx: Tx,
  student: ActiveStudent,
  sessionId: string
): Promise<void> {
  const tg = await lockTgClearance(tx, student.id, sessionId);
  if (String(tg.tg_stage) !== 'FORWARDED') {
    conflict('The case can only be approved after the TG forwards it.', 'TG_NOT_FORWARDED');
  }
  if (tg.stale_reason) {
    conflict('The TG clearance is stale; the TG must re-verify and re-forward it.', 'STALE_CLEARANCE');
  }

  const record = await lockTgRecord(tx, student.id, sessionId);
  if (!isTgDataComplete(record)) {
    conflict('TG data is incomplete; approval requires complete TG-owned data.', 'TG_DATA_INCOMPLETE');
  }
  if (record.fees_cleared !== true) {
    conflict('Fees are not cleared for this student.', 'FEES_PENDING');
  }
  if (student.semester_number === 7) {
    const incompleteSubjects = await loadSem7IncompleteSubjects(tx, student.id, sessionId, student.semester_id);
    if (incompleteSubjects.length > 0) {
      conflict(
        `Cannot approve until all 7th Sem subject data is complete and eligible in Google Sheet: ${incompleteSubjects.join(', ')}.`,
        'SEM7_SUBJECTS_INCOMPLETE'
      );
    }
    const missingSem7 = getSem7MissingChecklistItems(record);
    if (missingSem7.length > 0) {
      conflict(`All 4 TG verification checks must be cleared before HOD approval: ${missingSem7.join(', ')}.`, 'SEM7_CHECKLIST_INCOMPLETE');
    }
  } else if (record.project_verified !== true) {
    conflict('Project work & guide sign-off must be verified by the TG before forwarding.', 'PROJECT_NOT_VERIFIED');
  }

  const dues = tgTotalDues(record);
  if (dues > 0) {
    conflict(`Outstanding dues of ₹${dues.toFixed(2)} must be cleared before approval.`, 'DUES_OUTSTANDING');
  }

  const prereq = await loadSubjectPrerequisites(tx, student.id, sessionId, student.semester_id);
  if (prereq.missing > 0) {
    conflict(`${prereq.missing} subject clearance(s) are missing for this student.`, 'SUBJECT_CLEARANCES_MISSING');
  }
  if (prereq.badStages.length > 0) {
    const list = prereq.badStages.map((s) => `${s.subject_code} (${s.faculty_stage})`).join(', ');
    conflict(`All subject clearances must be verified or forwarded first. Pending: ${list}.`, 'SUBJECTS_NOT_CLEARED');
  }
  if (prereq.stale.length > 0) {
    const list = prereq.stale.map((s) => s.subject_code).join(', ');
    conflict(`Stale subject clearance(s) must be re-verified first: ${list}.`, 'STALE_SUBJECT_CLEARANCES');
  }
}

async function executeHodApproveTx(
  tx: Tx,
  student: ActiveStudent,
  sessionId: string,
  actorId: string,
  remarks: string | null
): Promise<{ entryStage: string; exitStage: string; record: any; actionId: string }> {
  const hod = await lockHodApproval(tx, student.id, sessionId);
  const entryStage = String(hod.hod_stage);

  if (!['PENDING', 'RETURNED_FOR_CORRECTION'].includes(entryStage)) {
    conflict(`The HOD decision is already final (${entryStage}); it cannot be changed.`, 'HOD_DECISION_LOCKED');
  }

  await validateHodApprovalPrerequisites(tx, student, sessionId);

  const { rows: updated } = await tx.query(
    `UPDATE hod_approvals
        SET hod_stage = 'APPROVED',
            decided_at = now(),
            decided_by = $2,
            remarks = COALESCE($3, remarks),
            updated_at = now()
      WHERE id = $1
      RETURNING id, student_id, session_id, hod_stage, decided_at, decided_by, remarks, form_forwarded_at, updated_at`,
    [hod.id, actorId, remarks]
  );

  const actionId = await insertApprovalAction(tx, {
    actorId,
    actorRole: 'HOD',
    action: 'APPROVE',
    recordType: 'HOD',
    recordId: hod.id,
    studentId: student.id,
    entryStage,
    exitStage: 'APPROVED',
    reason: remarks,
  });

  await notifyClearanceEvent(tx, {
    actorId,
    studentId: student.id,
    studentName: student.full_name,
    enrollmentNumber: student.enrollment_number,
    recordType: 'HOD',
    action: 'APPROVE',
    stage: 'APPROVED',
    remarks,
  });

  return { entryStage, exitStage: 'APPROVED', record: updated[0], actionId };
}

/**
 * POST /api/clearance/hod/students/bulk-approve
 * Body: { studentIds: string[], remarks? }
 * Atomically verifies prerequisites and approves multiple forwarded students at once,
 * then performs a single batch Google Sheet write-back per semester.
 */
router.post('/hod/students/bulk-approve', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const rawIds: unknown = req.body?.studentIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        badRequest('studentIds must be a non-empty array of student IDs.', 'STUDENT_IDS_REQUIRED');
      }
      const uniqueIds = Array.from(new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))).sort();
      if (uniqueIds.length === 0 || uniqueIds.length > 250) {
        badRequest('Select between 1 and 250 students per batch approval.', 'INVALID_BATCH_SIZE');
      }
      for (const id of uniqueIds) {
        if (!isUuid(id)) badRequest(`Invalid student id in batch: ${id}`, 'INVALID_ID');
      }

      const remarks = normaliseRemarks(req.body?.remarks);
      if (remarks && remarks.length > 2000) badRequest('Remarks must be 2000 characters or fewer.', 'REMARKS_TOO_LONG');

      const sessionId = await activeSessionId();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const { rows: studentRows } = await db.query(
        `SELECT st.id, st.enrollment_number, st.full_name, st.section_id,
                sec.name AS section_name, st.semester_id,
                COALESCE(sem.semester_number, 5)::int AS semester_number,
                st.session_id
           FROM students st
           LEFT JOIN sections sec ON sec.id = st.section_id
           LEFT JOIN semesters sem ON sem.id = st.semester_id
          WHERE st.id = ANY($1::uuid[]) AND st.status = 'ACTIVE' AND st.session_id = $2
          ORDER BY st.id`,
        [uniqueIds, sessionId]
      );
      const studentMap = new Map<string, ActiveStudent>(
        (studentRows as ActiveStudent[]).map((st) => [String(st.id), st])
      );

      const approved: Array<{
        studentId: string;
        enrollmentNumber: string;
        semesterNumber: number;
        entryStage: string;
        exitStage: string;
        recordId: string;
        actionId: string;
      }> = [];
      const skipped: Array<{
        studentId: string;
        enrollmentNumber: string | null;
        reason: string;
        code: string;
      }> = [];

      await db.withTransaction(async (tx) => {
        for (let i = 0; i < uniqueIds.length; i++) {
          const sid = uniqueIds[i];
          const student = studentMap.get(sid);
          if (!student) {
            skipped.push({ studentId: sid, enrollmentNumber: null, reason: 'Active student not found.', code: 'NOT_FOUND' });
            continue;
          }
          const spName = `sp_hod_bulk_${i}`;
          await tx.query(`SAVEPOINT ${spName}`);
          try {
            const out = await executeHodApproveTx(tx, student, sessionId, req.user!.id, remarks);
            await tx.query(`RELEASE SAVEPOINT ${spName}`);
            approved.push({
              studentId: student.id,
              enrollmentNumber: student.enrollment_number,
              semesterNumber: student.semester_number,
              entryStage: out.entryStage,
              exitStage: out.exitStage,
              recordId: out.record.id,
              actionId: out.actionId,
            });
          } catch (err) {
            await tx.query(`ROLLBACK TO SAVEPOINT ${spName}`);
            if (err instanceof HttpError) {
              skipped.push({
                studentId: student.id,
                enrollmentNumber: student.enrollment_number,
                reason: err.message,
                code: err.code ?? 'CONFLICT',
              });
            } else {
              throw err;
            }
          }
        }
      });

      if (approved.length === 0) {
        const firstReason = skipped[0]?.reason || 'No selected students met all HOD approval prerequisites.';
        conflict(firstReason, skipped[0]?.code || 'BULK_APPROVE_NONE_ELIGIBLE');
      }

      const sheetSync = await writeBulkHodApprovalsToGoogleSheet(
        approved.map((a) => ({ enrollmentNumber: a.enrollmentNumber, semesterNumber: a.semesterNumber })),
        'Approved'
      );

      for (const item of approved) {
        await writeAudit({
          actorId: req.user!.id,
          actorRole: 'HOD',
          action: 'HOD_APPROVAL_APPROVE',
          entityType: 'hod_approval',
          entityId: item.recordId,
          oldValue: { hod_stage: item.entryStage },
          newValue: { hod_stage: item.exitStage, remarks, bulk: true, sheet_sync_ok: sheetSync.ok },
          reason: remarks,
          ipAddress: req.ip,
        });
      }

      res.json({
        action: 'BULK_APPROVE',
        approved_count: approved.length,
        skipped_count: skipped.length,
        approved: approved.map((a) => ({
          student_id: a.studentId,
          enrollment_number: a.enrollmentNumber,
          exit_stage: a.exitStage,
        })),
        skipped,
        sheet_sync: sheetSync,
      });
    } catch (err) { sendError(res, err, next); }
  });

/**
 * POST /api/clearance/hod/students/:studentId/action
 * Body: { action: 'APPROVE' | 'REJECT' | 'RETURN', remarks? }
 * REJECT and RETURN require remarks; APPROVE comments are optional.
 */
router.post('/hod/students/:studentId/action', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const studentId = String(req.params.studentId);
      if (!isUuid(studentId)) badRequest('Invalid student id.', 'INVALID_ID');

      const action = String(req.body?.action || '').toUpperCase();
      if (!HOD_ACTIONS.has(action)) badRequest('action must be APPROVE, REJECT or RETURN.', 'INVALID_ACTION');

      const remarks = normaliseRemarks(req.body?.remarks);
      if ((action === 'REJECT' || action === 'RETURN') && !remarks) {
        requireRemarks(remarks, action); // always throws with REMARKS_REQUIRED
      }
      if (remarks && remarks.length > 2000) badRequest('Remarks must be 2000 characters or fewer.', 'REMARKS_TOO_LONG');

      const sessionId = await activeSessionId();
      if (!sessionId) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const student = await loadActiveStudent(studentId, sessionId);
      if (!student) { res.status(404).json({ error: 'Active student not found in the current session.' }); return; }

      const outcome = await db.withTransaction(async (tx) => {
        if (action === 'APPROVE') {
          return executeHodApproveTx(tx, student, sessionId, req.user!.id, remarks);
        }

        const hod = await lockHodApproval(tx, studentId, sessionId);
        const entryStage = String(hod.hod_stage);

        if (!['PENDING', 'RETURNED_FOR_CORRECTION'].includes(entryStage)) {
          conflict(`The HOD decision is already final (${entryStage}); it cannot be changed.`, 'HOD_DECISION_LOCKED');
        }

        // REJECT / RETURN
        const tg = await lockTgClearance(tx, studentId, sessionId);
        if (action === 'RETURN' && String(tg.tg_stage) !== 'FORWARDED') {
          conflict('The case can only be returned to TG after the TG forwards it to HOD.', 'TG_NOT_FORWARDED');
        }
        if (action === 'REJECT' && student.semester_number === 7 && String(tg.tg_stage) !== 'FORWARDED') {
          conflict('7th Sem cases can only be decided after the TG forwards them to HOD.', 'TG_NOT_FORWARDED');
        }

        const exitStage = action === 'REJECT' ? 'REJECTED' : 'RETURNED_FOR_CORRECTION';
        const { rows: updated } = await tx.query(
          `UPDATE hod_approvals
              SET hod_stage = $2,
                  decided_at = now(),
                  decided_by = $3,
                  remarks = $4,
                  updated_at = now()
            WHERE id = $1
            RETURNING id, student_id, session_id, hod_stage, decided_at, decided_by, remarks, form_forwarded_at, updated_at`,
          [hod.id, exitStage, req.user!.id, remarks]
        );

        // Returning the case reopens TG work; a later TG FORWARD resets the HOD
        // row to PENDING and the review cycle starts again.
        if (action === 'RETURN') {
          await tx.query(
            `UPDATE tg_clearances
                SET tg_stage = 'RETURNED_FOR_CORRECTION',
                    stale_reason = NULL,
                    remarks = $3,
                    updated_at = now()
              WHERE student_id = $1 AND session_id = $2
                AND tg_stage = 'FORWARDED'`,
            [studentId, sessionId, remarks]
          );
        }

        const actionId = await insertApprovalAction(tx, {
          actorId: req.user!.id,
          actorRole: 'HOD',
          action: action === 'REJECT' ? 'REJECT' : 'RETURN',
          recordType: 'HOD',
          recordId: hod.id,
          studentId,
          entryStage,
          exitStage,
          reason: remarks,
        });

        await notifyClearanceEvent(tx, {
          actorId: req.user!.id,
          studentId,
          studentName: student.full_name,
          enrollmentNumber: student.enrollment_number,
          recordType: 'HOD',
          action: action === 'REJECT' ? 'REJECT' : 'RETURN',
          stage: exitStage,
          remarks,
        });

        return { entryStage, exitStage, record: updated[0], actionId };
      });

      let sheetSync: any = null;
      if (action === 'APPROVE') {
        sheetSync = await writeHodApprovalToGoogleSheet(
          student.enrollment_number,
          student.semester_number,
          'Approved'
        );
      }

      await writeAudit({
        actorId: req.user!.id,
        actorRole: 'HOD',
        action: `HOD_APPROVAL_${action}`,
        entityType: 'hod_approval',
        entityId: outcome.record.id,
        oldValue: { hod_stage: outcome.entryStage },
        newValue: { hod_stage: outcome.exitStage, remarks, sheet_sync: sheetSync },
        reason: remarks,
        ipAddress: req.ip,
      });

      res.json({
        action,
        record_type: 'HOD',
        student_id: studentId,
        entry_stage: outcome.entryStage,
        exit_stage: outcome.exitStage,
        approval_action_id: outcome.actionId,
        record: outcome.record,
        sheet_sync: sheetSync,
      });
    } catch (err) { sendError(res, err, next); }
  });

export default router;
