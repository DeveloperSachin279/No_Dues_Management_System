/**
 * Phase 8 integration tests — clearance workflow (Faculty → TG → HOD).
 *
 * Real HTTP server + real Postgres. The fixture resets five section-A students
 * (23AID001–23AID005) into deterministic workflow states, then the cases run in
 * sequence so they can exercise complete transition chains:
 *
 *   S1 (23AID001): faculty VERIFY/RETURN/stale-reverify, then TG verify,
 *                  failed forward (other subjects pending), block.
 *   S2 (23AID002): TG verify → forward → HOD approve; student portal check.
 *   S3 (23AID003): incomplete TG data; HOD approve blocked; HOD reject.
 *   S4 (23AID004): TG forward → HOD return → TG re-verify/re-forward (HOD reset).
 *   S5 (23AID005): complete data but pending fees → forward blocked.
 *
 * Every action is asserted in the append-only approval_actions ledger; audit
 * rows are checked for the key transitions. Prerequisite failures must return
 * 409 and leave the stored stage unchanged.
 */
import http from 'http';
import { AddressInfo } from 'net';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db from '../db/db.js';

process.env.RUN_AS_SERVER = '0';
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

interface Case { name: string; run: () => Promise<string | true>; }
const cases: Case[] = [];
const check = (name: string, run: Case['run']) => cases.push({ name, run });

const FAC_PASSWORD = 'fac123';
const HOD_PASSWORD = 'hod123';
const STU_PASSWORD = 'student123';
const RUN_ID = crypto.randomBytes(6).toString('hex');

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

async function login(identifier: string, password: string): Promise<string | null> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json().catch(() => null);
  return body?.token ?? null;
}

async function apiGet(token: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function apiPost(token: string | null, path: string, payload: unknown): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// ---------------------------------------------------------------- fixtures ---
interface StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  user_id: string;
  section_id: string;
  semester_id: string;
  session_id: string;
  session_name: string;
  section_name: string;
}
interface SubjectRow { id: string; code: string; name: string; current_policy_version_id: string | null }
interface FacultyRow { employee_id: string; faculty_id: string; user_id: string }

interface Ctx {
  sessionId: string;
  sessionName: string;
  sectionAId: string;
  sectionBId: string;
  students: StudentRow[];
  s1: StudentRow;
  s2: StudentRow;
  s3: StudentRow;
  s4: StudentRow;
  s5: StudentRow;
  subjects: SubjectRow[];
  bcs301: SubjectRow;
  bcs302: SubjectRow;
  fac001: FacultyRow;
  fac002: FacultyRow;
  fac005: FacultyRow;
  hodUserId: string;
  runId: string;
}
let C: Ctx;

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac002','fac005')`,
    [facHash]
  );
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]);

  const session = await q<{ id: string; session_name: string }>(
    `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  if (session.length === 0) throw new Error('fixture: no active academic session');
  const sessionId = session[0].id;

  const sections = await q<{ id: string; name: string }>(
    `SELECT id, name FROM sections WHERE session_id=$1 AND is_active ORDER BY name`,
    [sessionId]
  );
  const sectionA = sections.find((s) => s.name === 'A');
  const sectionB = sections.find((s) => s.name === 'B');
  if (!sectionA || !sectionB) throw new Error('fixture: sections A/B missing');

  const enrollments = ['23AID001', '23AID002', '23AID003', '23AID004', '23AID005'];
  const students = await q<StudentRow>(
    `SELECT st.id, st.enrollment_number, st.full_name, st.user_id, st.section_id,
            st.semester_id, st.session_id, sess.session_name, sec.name AS section_name
       FROM students st
       JOIN sections sec ON sec.id = st.section_id
       JOIN academic_sessions sess ON sess.id = st.session_id
      WHERE st.enrollment_number = ANY($1::text[]) AND st.status='ACTIVE'
      ORDER BY st.enrollment_number`,
    [enrollments]
  );
  if (students.length !== 5) throw new Error(`fixture: expected 5 students, got ${students.length}`);
  if (students.some((s) => s.section_id !== sectionA.id)) throw new Error('fixture: students must be in section A');
  const [s1, s2, s3, s4, s5] = students;

  const subjects = await q<SubjectRow>(
    `SELECT id, code, name, current_policy_version_id FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' AND semester_id=$2 ORDER BY code`,
    [sessionId, s1.semester_id]
  );
  if (subjects.length !== 8) throw new Error(`fixture: expected 8 subjects, got ${subjects.length}`);
  const bcs301 = subjects.find((s) => s.code === 'BCS301');
  const bcs302 = subjects.find((s) => s.code === 'BCS302');
  if (!bcs301 || !bcs302) throw new Error('fixture: BCS301/BCS302 missing');

  const faculty = await q<FacultyRow>(
    `SELECT fp.employee_id, fp.id AS faculty_id, fp.user_id
       FROM faculty_profiles fp
      WHERE fp.employee_id IN ('FAC001','FAC002','FAC005')`,
  );
  const byEmp = Object.fromEntries(faculty.map((f) => [f.employee_id, f]));
  if (!byEmp.FAC001 || !byEmp.FAC002 || !byEmp.FAC005) throw new Error('fixture: faculty missing');

  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (hod.length === 0) throw new Error('fixture: hod user missing');

  // FAC001 must own BCS301 for section A; FAC002 must be the TG of section A.
  const assignment = await q(
    `SELECT 1 FROM faculty_subject_assignments
      WHERE faculty_id=$1 AND subject_id=$2 AND section_id=$3`,
    [byEmp.FAC001.faculty_id, bcs301.id, sectionA.id]
  );
  if (assignment.length === 0) throw new Error('fixture: FAC001 is not assigned to BCS301-A');
  const tgAssignment = await q(
    `SELECT 1 FROM tg_section_assignments
      WHERE tg_id=$1 AND section_id=$2 AND session_id=$3`,
    [byEmp.FAC002.faculty_id, sectionA.id, sessionId]
  );
  if (tgAssignment.length === 0) throw new Error('fixture: FAC002 is not TG of section A');

  C = {
    sessionId,
    sessionName: session[0].session_name,
    sectionAId: sectionA.id,
    sectionBId: sectionB.id,
    students,
    s1, s2, s3, s4, s5,
    subjects,
    bcs301,
    bcs302,
    fac001: byEmp.FAC001,
    fac002: byEmp.FAC002,
    fac005: byEmp.FAC005,
    hodUserId: hod[0].id,
    runId: RUN_ID,
  };

  // ---- student passwords ---------------------------------------------------
  for (const s of students) {
    await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2`,
      [bcrypt.hashSync(STU_PASSWORD, 10), s.user_id]);
  }

  // ---- deterministic workflow state ---------------------------------------
  const ids = students.map((s) => s.id);
  await q(`DELETE FROM approval_actions WHERE student_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM tg_student_records WHERE student_id = ANY($1::uuid[]) AND session_id=$2`, [ids, sessionId]);
  await q(`DELETE FROM tg_clearances WHERE student_id = ANY($1::uuid[]) AND session_id=$2`, [ids, sessionId]);
  await q(`DELETE FROM hod_approvals WHERE student_id = ANY($1::uuid[]) AND session_id=$2`, [ids, sessionId]);
  await q(`DELETE FROM subject_clearances WHERE student_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM eligibility_results WHERE student_id = ANY($1::uuid[])`, [ids]);

  const tgPlan: Array<{ student: StudentRow; stage: string | null; record: 'complete' | 'partial' | 'fees_pending' }> = [
    { student: s1, stage: null, record: 'complete' },        // missing TG row; auto-created by action
    { student: s2, stage: 'NOT_STARTED', record: 'complete' },
    { student: s3, stage: 'NOT_STARTED', record: 'partial' },
    { student: s4, stage: 'VERIFIED', record: 'complete' },
    { student: s5, stage: 'NOT_STARTED', record: 'fees_pending' },
  ];

  for (const plan of tgPlan) {
    const s = plan.student;

    await q(
      `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
       VALUES (gen_random_uuid(), $1, $2, 'PENDING')`,
      [s.id, sessionId]
    );

    if (plan.stage) {
      await q(
        `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
         VALUES (gen_random_uuid(), $1, $2, $3)`,
        [s.id, sessionId, plan.stage]
      );
    }

    const recordSql = plan.record === 'partial'
      ? `INSERT INTO tg_student_records
           (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
            fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
         VALUES (gen_random_uuid(), $1, $2, 100, 70, 70.00, NULL, NULL, 0, 0, 0, 'incomplete TG row', now())`
      : plan.record === 'fees_pending'
        ? `INSERT INTO tg_student_records
             (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
              fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
           VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, FALSE, 750, 0, 0, 0, 'library dues pending', now())`
        : `INSERT INTO tg_student_records
             (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
              fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
           VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, TRUE, 0, 0, 0, 0, 'all clear', now())`;
    await q(recordSql, [s.id, sessionId]);

    for (const subject of subjects) {
      const stage = s.id === s1.id ? 'PENDING_VERIFICATION' : 'VERIFIED';
      await q(
        `INSERT INTO subject_clearances
           (id, student_id, subject_id, section_id, faculty_stage, verified_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4,
                 CASE WHEN $4 IN ('VERIFIED','FORWARDED') THEN now() ELSE NULL END, now())`,
        [s.id, subject.id, s.section_id, stage]
      );
      await q(
        `INSERT INTO eligibility_results
           (id, student_id, subject_id, policy_version_id, status, attendance_pct, mst_final_marks,
            assignments_completed, assignments_required, recalculated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'ELIGIBLE', 85.00, 20.00, 4, 4, now())`,
        [s.id, subject.id, subject.current_policy_version_id]
      );
    }
  }
}

await fixtureSetup();
const tokens = {
  fac1: (await login('fac001', FAC_PASSWORD))!,
  fac2: (await login('fac002', FAC_PASSWORD))!,
  fac5: (await login('fac005', FAC_PASSWORD))!,
  hod: (await login('hod', HOD_PASSWORD))!,
  s1: (await login('23aid001', STU_PASSWORD))!,
  s2: (await login('23aid002', STU_PASSWORD))!,
};

const studentActionPath = (studentId: string) => `/api/clearance/tg/students/${studentId}/action`;
const hodActionPath = (studentId: string) => `/api/clearance/hod/students/${studentId}/action`;
const subjectActionPath = (subjectId: string, studentId: string) =>
  `/api/clearance/subjects/${subjectId}/students/${studentId}/action`;

async function getClearance(studentId: string, subjectId: string): Promise<any | null> {
  const rows = await q(
    `SELECT * FROM subject_clearances WHERE student_id=$1 AND subject_id=$2`,
    [studentId, subjectId]
  );
  return rows[0] ?? null;
}

async function getTg(studentId: string): Promise<any | null> {
  const rows = await q(
    `SELECT * FROM tg_clearances WHERE student_id=$1 AND session_id=$2`,
    [studentId, C.sessionId]
  );
  return rows[0] ?? null;
}

async function getHod(studentId: string): Promise<any | null> {
  const rows = await q(
    `SELECT * FROM hod_approvals WHERE student_id=$1 AND session_id=$2`,
    [studentId, C.sessionId]
  );
  return rows[0] ?? null;
}

// ------------------------------------------------------------------- tests ---
check('Fixtures: real logins, section-A students, eight subjects and TG/Faculty authority', async () => {
  if (!tokens.fac1 || !tokens.fac2 || !tokens.fac5 || !tokens.hod || !tokens.s1 || !tokens.s2) {
    return 'one or more logins failed';
  }
  if (C.students.length !== 5) return `expected 5 fixture students, got ${C.students.length}`;
  if (C.subjects.length !== 8) return `expected 8 subjects, got ${C.subjects.length}`;
  if (C.s1.enrollment_number !== '23AID001') return `unexpected first student ${C.s1.enrollment_number}`;
  return true;
});

check('Faculty security: unassigned faculty, HOD, students and anonymous are denied', async () => {
  const unassignedFaculty = await apiPost(tokens.fac5, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (unassignedFaculty.status !== 403) return `FAC005 expected 403, got ${unassignedFaculty.status}`;

  const unassignedSubject = await apiPost(tokens.fac1, subjectActionPath(C.bcs302.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (unassignedSubject.status !== 403) return `FAC001 on BCS302 expected 403, got ${unassignedSubject.status}`;

  for (const [name, token] of [['HOD', tokens.hod], ['student', tokens.s1]] as const) {
    const r = await apiPost(token, subjectActionPath(C.bcs301.id, C.s1.id), {
      action: 'VERIFY', sectionId: C.sectionAId,
    });
    if (r.status !== 403) return `${name} expected 403, got ${r.status}`;
  }

  const anon = await apiPost(null, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;

  const mismatch = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionBId,
  });
  if (mismatch.status !== 409) return `section mismatch expected 409, got ${mismatch.status}`;
  return true;
});

check('Faculty validation: invalid action, missing RETURN remarks, bad ids and long remarks', async () => {
  const invalidAction = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'APPROVE', sectionId: C.sectionAId,
  });
  if (invalidAction.status !== 400 || invalidAction.body.code !== 'INVALID_ACTION') {
    return `invalid action: ${invalidAction.status} ${JSON.stringify(invalidAction.body)}`;
  }

  const noRemarks = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'RETURN', sectionId: C.sectionAId,
  });
  if (noRemarks.status !== 400 || noRemarks.body.code !== 'REMARKS_REQUIRED') {
    return `missing remarks: ${noRemarks.status} ${JSON.stringify(noRemarks.body)}`;
  }

  const longRemarks = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'RETURN', sectionId: C.sectionAId, remarks: 'x'.repeat(2001),
  });
  if (longRemarks.status !== 400 || longRemarks.body.code !== 'REMARKS_TOO_LONG') {
    return `long remarks: ${longRemarks.status} ${JSON.stringify(longRemarks.body)}`;
  }

  const badId = await apiPost(tokens.fac1, `/api/clearance/subjects/not-a-uuid/students/${C.s1.id}/action`, {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (badId.status !== 400) return `malformed id expected 400, got ${badId.status}`;

  const unknown = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, crypto.randomUUID()), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (unknown.status !== 404) return `unknown student expected 404, got ${unknown.status}`;
  return true;
});

check('Faculty VERIFY: stage, eligibility snapshot, actor, ledger and audit are recorded', async () => {
  const r = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId, remarks: 'MST and attendance reviewed',
  });
  if (r.status !== 200) return `verify ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.entry_stage !== 'PENDING_VERIFICATION') return `entry ${r.body.entry_stage}`;
  if (r.body.exit_stage !== 'VERIFIED') return `exit ${r.body.exit_stage}`;
  if (r.body.record.eligibility_status !== 'ELIGIBLE') return `eligibility ${r.body.record.eligibility_status}`;
  if (!r.body.record.verified_at) return 'verified_at missing';
  if (r.body.record.verified_by !== C.fac001.user_id) return 'verified_by mismatch';

  const row = await getClearance(C.s1.id, C.bcs301.id);
  if (row.faculty_stage !== 'VERIFIED') return `db stage ${row.faculty_stage}`;
  if (row.stale_reason !== null) return 'stale reason should be cleared';
  if (row.remarks !== 'MST and attendance reviewed') return `remarks ${row.remarks}`;

  const ledger = await q(
    `SELECT * FROM approval_actions
      WHERE student_id=$1 AND record_type='SUBJECT' AND record_id=$2
      ORDER BY created_at DESC LIMIT 1`,
    [C.s1.id, row.id]
  );
  if (ledger.length !== 1) return `expected 1 subject action, got ${ledger.length}`;
  if (ledger[0].action !== 'VERIFY' || ledger[0].actor_role !== 'FACULTY') {
    return `ledger ${JSON.stringify(ledger[0])}`;
  }
  if (ledger[0].entry_stage !== 'PENDING_VERIFICATION' || ledger[0].exit_stage !== 'VERIFIED') {
    return 'ledger stages mismatch';
  }

  const audit = await q(
    `SELECT 1 FROM audit_logs WHERE action='SUBJECT_CLEARANCE_VERIFIED' AND entity_id=$1`,
    [row.id]
  );
  if (audit.length === 0) return 'audit row missing';
  return true;
});

check('Faculty VERIFY is idempotent-safe: a second verify is a 409 conflict', async () => {
  const r = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (r.status !== 409) return `expected 409, got ${r.status}`;
  if (r.body.code !== 'ALREADY_VERIFIED') return `code ${r.body.code}`;
  const row = await getClearance(C.s1.id, C.bcs301.id);
  if (row.faculty_stage !== 'VERIFIED') return `stage changed to ${row.faculty_stage}`;
  return true;
});

check('Faculty RETURN: remarks stored, verification cleared, ledger appended', async () => {
  const r = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'RETURN', sectionId: C.sectionAId, remarks: 'MST2 marks are missing',
  });
  if (r.status !== 200) return `return ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.exit_stage !== 'RETURNED_FOR_CORRECTION') return `exit ${r.body.exit_stage}`;

  const row = await getClearance(C.s1.id, C.bcs301.id);
  if (row.faculty_stage !== 'RETURNED_FOR_CORRECTION') return `db stage ${row.faculty_stage}`;
  if (row.remarks !== 'MST2 marks are missing') return `remarks ${row.remarks}`;
  if (row.verified_at !== null || row.verified_by !== null) return 'verification timestamps were not cleared';

  const ledger = await q(
    `SELECT action, entry_stage, exit_stage, reason FROM approval_actions
      WHERE student_id=$1 AND record_type='SUBJECT' AND record_id=$2
      ORDER BY created_at DESC LIMIT 1`,
    [C.s1.id, row.id]
  );
  if (ledger[0]?.action !== 'RETURN' || ledger[0]?.exit_stage !== 'RETURNED_FOR_CORRECTION') {
    return `ledger ${JSON.stringify(ledger[0])}`;
  }
  if (ledger[0].reason !== 'MST2 marks are missing') return 'ledger reason mismatch';
  return true;
});

check('Faculty re-verify clears a stale marker on a previously verified row', async () => {
  await q(
    `UPDATE subject_clearances
        SET faculty_stage='VERIFIED', stale_reason='MST marks updated after verification', updated_at=now()
      WHERE student_id=$1 AND subject_id=$2`,
    [C.s1.id, C.bcs301.id]
  );
  const r = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s1.id), {
    action: 'VERIFY', sectionId: C.sectionAId, remarks: 'Re-checked after correction',
  });
  if (r.status !== 200) return `stale re-verify ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.entry_stage !== 'VERIFIED') return `entry ${r.body.entry_stage}`;
  if (r.body.exit_stage !== 'VERIFIED') return `exit ${r.body.exit_stage}`;
  const row = await getClearance(C.s1.id, C.bcs301.id);
  if (row.stale_reason !== null) return `stale still set: ${row.stale_reason}`;
  return true;
});

check('TG security: non-TG faculty, a TG of another section, HOD, students and anonymous are denied', async () => {
  const noTgRole = await apiPost(tokens.fac1, studentActionPath(C.s1.id), { action: 'VERIFY' });
  if (noTgRole.status !== 403) return `FAC001 expected 403, got ${noTgRole.status}`;

  const wrongSection = await apiPost(tokens.fac5, studentActionPath(C.s1.id), { action: 'VERIFY' });
  if (wrongSection.status !== 403) return `FAC005 expected 403, got ${wrongSection.status}`;

  for (const [name, token] of [['HOD', tokens.hod], ['student', tokens.s1]] as const) {
    const r = await apiPost(token, studentActionPath(C.s1.id), { action: 'VERIFY' });
    if (r.status !== 403) return `${name} expected 403, got ${r.status}`;
  }

  const anon = await apiPost(null, studentActionPath(C.s1.id), { action: 'VERIFY' });
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;
  return true;
});

check('TG VERIFY: auto-creates a missing clearance row and records the action', async () => {
  const before = await getTg(C.s1.id);
  if (before !== null) return 'fixture expected no TG clearance row for S1';

  const r = await apiPost(tokens.fac2, studentActionPath(C.s1.id), {
    action: 'VERIFY', remarks: 'TG data checked',
  });
  if (r.status !== 200) return `verify ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.entry_stage !== 'NOT_STARTED') return `entry ${r.body.entry_stage}`;
  if (r.body.exit_stage !== 'VERIFIED') return `exit ${r.body.exit_stage}`;

  const row = await getTg(C.s1.id);
  if (!row) return 'TG clearance row was not created';
  if (row.tg_stage !== 'VERIFIED') return `db stage ${row.tg_stage}`;
  if (row.verified_by !== C.fac002.user_id) return 'verified_by mismatch';

  const ledger = await q(
    `SELECT action, entry_stage, exit_stage FROM approval_actions
      WHERE student_id=$1 AND record_type='TG' ORDER BY created_at DESC LIMIT 1`,
    [C.s1.id]
  );
  if (ledger[0]?.action !== 'VERIFY' || ledger[0]?.entry_stage !== 'NOT_STARTED' || ledger[0]?.exit_stage !== 'VERIFIED') {
    return `ledger ${JSON.stringify(ledger[0])}`;
  }
  return true;
});

check('TG FORWARD: blocked while any subject clearance is still pending', async () => {
  const r = await apiPost(tokens.fac2, studentActionPath(C.s1.id), { action: 'FORWARD' });
  if (r.status !== 409) return `expected 409, got ${r.status}`;
  if (r.body.code !== 'SUBJECTS_NOT_CLEARED') return `code ${r.body.code}`;
  if (!/BCS30[2-7]|BAS301/.test(r.body.error)) return `error does not name pending subjects: ${r.body.error}`;
  const row = await getTg(C.s1.id);
  if (row.tg_stage !== 'VERIFIED') return `stage changed to ${row.tg_stage}`;
  return true;
});

check('TG BLOCK: remarks required, block is terminal for TG and verification is refused', async () => {
  const noRemarks = await apiPost(tokens.fac2, studentActionPath(C.s1.id), { action: 'BLOCK' });
  if (noRemarks.status !== 400 || noRemarks.body.code !== 'REMARKS_REQUIRED') {
    return `missing remarks: ${noRemarks.status} ${JSON.stringify(noRemarks.body)}`;
  }

  const r = await apiPost(tokens.fac2, studentActionPath(C.s1.id), {
    action: 'BLOCK', remarks: 'Unresolved library dues',
  });
  if (r.status !== 200 || r.body.exit_stage !== 'BLOCKED') {
    return `block ${r.status}: ${JSON.stringify(r.body)}`;
  }
  const row = await getTg(C.s1.id);
  if (row.tg_stage !== 'BLOCKED') return `db stage ${row.tg_stage}`;

  const verify = await apiPost(tokens.fac2, studentActionPath(C.s1.id), { action: 'VERIFY' });
  if (verify.status !== 409 || verify.body.code !== 'CLEARANCE_BLOCKED') {
    return `verify after block: ${verify.status} ${JSON.stringify(verify.body)}`;
  }
  return true;
});

check('TG VERIFY: incomplete TG data is rejected (fees status / dues heads required)', async () => {
  const r = await apiPost(tokens.fac2, studentActionPath(C.s3.id), { action: 'VERIFY' });
  if (r.status !== 409) return `expected 409, got ${r.status}`;
  if (r.body.code !== 'TG_DATA_INCOMPLETE') return `code ${r.body.code}`;
  const row = await getTg(C.s3.id);
  if (row.tg_stage !== 'NOT_STARTED') return `stage changed to ${row.tg_stage}`;
  return true;
});

check('HOD APPROVE: blocked before the TG forwards the case', async () => {
  const r = await apiPost(tokens.hod, hodActionPath(C.s3.id), {
    action: 'APPROVE', remarks: 'premature approval attempt',
  });
  if (r.status !== 409) return `expected 409, got ${r.status}`;
  if (r.body.code !== 'TG_NOT_FORWARDED') return `code ${r.body.code}`;
  const row = await getHod(C.s3.id);
  if (row.hod_stage !== 'PENDING') return `stage changed to ${row.hod_stage}`;
  return true;
});

check('HOD REJECT: remarks required, decision stored and final', async () => {
  const noRemarks = await apiPost(tokens.hod, hodActionPath(C.s3.id), { action: 'REJECT' });
  if (noRemarks.status !== 400 || noRemarks.body.code !== 'REMARKS_REQUIRED') {
    return `missing remarks: ${noRemarks.status} ${JSON.stringify(noRemarks.body)}`;
  }

  const r = await apiPost(tokens.hod, hodActionPath(C.s3.id), {
    action: 'REJECT', remarks: 'Academic deficiencies unresolved',
  });
  if (r.status !== 200) return `reject ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.exit_stage !== 'REJECTED') return `exit ${r.body.exit_stage}`;

  const row = await getHod(C.s3.id);
  if (row.hod_stage !== 'REJECTED') return `db stage ${row.hod_stage}`;
  if (row.remarks !== 'Academic deficiencies unresolved') return `remarks ${row.remarks}`;
  if (row.decided_by !== C.hodUserId || !row.decided_at) return 'decision actor/timestamp missing';

  const ledger = await q(
    `SELECT action, entry_stage, exit_stage FROM approval_actions
      WHERE student_id=$1 AND record_type='HOD' ORDER BY created_at DESC LIMIT 1`,
    [C.s3.id]
  );
  if (ledger[0]?.action !== 'REJECT' || ledger[0]?.entry_stage !== 'PENDING' || ledger[0]?.exit_stage !== 'REJECTED') {
    return `ledger ${JSON.stringify(ledger[0])}`;
  }

  const repeat = await apiPost(tokens.hod, hodActionPath(C.s3.id), {
    action: 'APPROVE', remarks: 'try to change a final decision',
  });
  if (repeat.status !== 409 || repeat.body.code !== 'HOD_DECISION_LOCKED') {
    return `repeat decision: ${repeat.status} ${JSON.stringify(repeat.body)}`;
  }
  return true;
});

check('Happy path: TG verify → forward promotes subjects, then HOD approve', async () => {
  const verify = await apiPost(tokens.fac2, studentActionPath(C.s2.id), { action: 'VERIFY' });
  if (verify.status !== 200 || verify.body.exit_stage !== 'VERIFIED') {
    return `verify ${verify.status}: ${JSON.stringify(verify.body)}`;
  }

  const forward = await apiPost(tokens.fac2, studentActionPath(C.s2.id), { action: 'FORWARD' });
  if (forward.status !== 200) return `forward ${forward.status}: ${JSON.stringify(forward.body)}`;
  if (forward.body.exit_stage !== 'FORWARDED') return `forward exit ${forward.body.exit_stage}`;
  if (forward.body.subject_rows !== 8) return `expected 8 subject rows, got ${forward.body.subject_rows}`;

  const tg = await getTg(C.s2.id);
  if (tg.tg_stage !== 'FORWARDED') return `tg stage ${tg.tg_stage}`;
  const forwardedCount = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM subject_clearances
      WHERE student_id=$1 AND faculty_stage='FORWARDED'`,
    [C.s2.id]
  );
  if (Number(forwardedCount[0].n) !== 8) return `expected 8 forwarded subjects, got ${forwardedCount[0].n}`;
  const hodBefore = await getHod(C.s2.id);
  if (hodBefore.hod_stage !== 'PENDING') return `HOD stage before approval ${hodBefore.hod_stage}`;

  const approve = await apiPost(tokens.hod, hodActionPath(C.s2.id), {
    action: 'APPROVE', remarks: 'Approved after review',
  });
  if (approve.status !== 200) return `approve ${approve.status}: ${JSON.stringify(approve.body)}`;
  if (approve.body.entry_stage !== 'PENDING' || approve.body.exit_stage !== 'APPROVED') {
    return `approve stages ${approve.body.entry_stage} → ${approve.body.exit_stage}`;
  }
  const hod = await getHod(C.s2.id);
  if (hod.hod_stage !== 'APPROVED') return `HOD stage ${hod.hod_stage}`;
  if (hod.decided_by !== C.hodUserId || !hod.decided_at) return 'HOD decision metadata missing';
  if (hod.remarks !== 'Approved after review') return `HOD remarks ${hod.remarks}`;

  const repeat = await apiPost(tokens.hod, hodActionPath(C.s2.id), { action: 'APPROVE' });
  if (repeat.status !== 409 || repeat.body.code !== 'HOD_DECISION_LOCKED') {
    return `repeat approve: ${repeat.status} ${JSON.stringify(repeat.body)}`;
  }
  return true;
});

check('Student portal: the approved case is visible as CLEARED with the full action history', async () => {
  const r = await apiGet(tokens.s2, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.student.id !== C.s2.id) return 'wrong student returned';
  if (r.body.summary.hod_stage !== 'APPROVED') return `hod ${r.body.summary.hod_stage}`;
  if (r.body.summary.tg_stage !== 'FORWARDED') return `tg ${r.body.summary.tg_stage}`;
  if (r.body.summary.overall_status !== 'CLEARED') return `overall ${r.body.summary.overall_status}`;
  if (!/no action required/i.test(r.body.summary.next_action)) return `next_action ${r.body.summary.next_action}`;
  if (r.body.summary.forwarded !== 8) return `forwarded subjects ${r.body.summary.forwarded}`;

  const actions = (r.body.approval_actions as any[]).map((a) => a.action);
  for (const expected of ['VERIFY', 'FORWARD', 'APPROVE']) {
    if (!actions.includes(expected)) return `ledger missing ${expected}: ${actions.join(',')}`;
  }
  if ((r.body.approval_actions as any[]).some((a) => !a.actor_name)) return 'actor name missing from ledger';
  return true;
});

check('TG FORWARD: pending fees are enforced even with complete data', async () => {
  const verify = await apiPost(tokens.fac2, studentActionPath(C.s5.id), { action: 'VERIFY' });
  if (verify.status !== 200) return `verify ${verify.status}: ${JSON.stringify(verify.body)}`;

  const r = await apiPost(tokens.fac2, studentActionPath(C.s5.id), { action: 'FORWARD' });
  if (r.status !== 409) return `expected 409, got ${r.status}`;
  if (r.body.code !== 'FEES_PENDING') return `code ${r.body.code}`;
  const row = await getTg(C.s5.id);
  if (row.tg_stage !== 'VERIFIED') return `stage changed to ${row.tg_stage}`;
  return true;
});

check('HOD RETURN: reopens TG work; TG re-forward resets the HOD decision to PENDING', async () => {
  const forward = await apiPost(tokens.fac2, studentActionPath(C.s4.id), { action: 'FORWARD' });
  if (forward.status !== 200 || forward.body.exit_stage !== 'FORWARDED') {
    return `initial forward ${forward.status}: ${JSON.stringify(forward.body)}`;
  }

  const noRemarks = await apiPost(tokens.hod, hodActionPath(C.s4.id), { action: 'RETURN' });
  if (noRemarks.status !== 400 || noRemarks.body.code !== 'REMARKS_REQUIRED') {
    return `missing comments: ${noRemarks.status} ${JSON.stringify(noRemarks.body)}`;
  }

  const returned = await apiPost(tokens.hod, hodActionPath(C.s4.id), {
    action: 'RETURN', remarks: 'Dues receipt missing',
  });
  if (returned.status !== 200 || returned.body.exit_stage !== 'RETURNED_FOR_CORRECTION') {
    return `return ${returned.status}: ${JSON.stringify(returned.body)}`;
  }
  let hod = await getHod(C.s4.id);
  let tg = await getTg(C.s4.id);
  if (hod.hod_stage !== 'RETURNED_FOR_CORRECTION') return `HOD stage ${hod.hod_stage}`;
  if (tg.tg_stage !== 'RETURNED_FOR_CORRECTION') return `TG stage after HOD return ${tg.tg_stage}`;

  const ledger = await q(
    `SELECT action, entry_stage, exit_stage FROM approval_actions
      WHERE student_id=$1 AND record_type='HOD' ORDER BY created_at DESC LIMIT 1`,
    [C.s4.id]
  );
  if (ledger[0]?.action !== 'RETURN' || ledger[0]?.exit_stage !== 'RETURNED_FOR_CORRECTION') {
    return `HOD ledger ${JSON.stringify(ledger[0])}`;
  }

  const reverify = await apiPost(tokens.fac2, studentActionPath(C.s4.id), { action: 'VERIFY' });
  if (reverify.status !== 200 || reverify.body.exit_stage !== 'VERIFIED') {
    return `reverify ${reverify.status}: ${JSON.stringify(reverify.body)}`;
  }
  const reforward = await apiPost(tokens.fac2, studentActionPath(C.s4.id), { action: 'FORWARD' });
  if (reforward.status !== 200 || reforward.body.exit_stage !== 'FORWARDED') {
    return `reforward ${reforward.status}: ${JSON.stringify(reforward.body)}`;
  }
  if (reforward.body.hod_reset !== true) return `hod_reset ${reforward.body.hod_reset}`;

  hod = await getHod(C.s4.id);
  tg = await getTg(C.s4.id);
  if (tg.tg_stage !== 'FORWARDED') return `TG stage after re-forward ${tg.tg_stage}`;
  if (hod.hod_stage !== 'PENDING') return `HOD stage after resubmission ${hod.hod_stage}`;
  if (hod.decided_at !== null || hod.decided_by !== null || hod.remarks !== null) {
    return 'HOD decision fields were not cleared on resubmission';
  }
  return true;
});

check('HOD security: faculty, TG and student tokens are rejected from HOD decisions', async () => {
  for (const [name, token] of [
    ['faculty', tokens.fac1], ['TG', tokens.fac2], ['student', tokens.s2],
  ] as const) {
    const r = await apiPost(token, hodActionPath(C.s4.id), { action: 'APPROVE', remarks: 'nope' });
    if (r.status !== 403) return `${name} expected 403, got ${r.status}`;
  }
  const anon = await apiPost(null, hodActionPath(C.s4.id), { action: 'APPROVE', remarks: 'nope' });
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;

  const malformed = await apiPost(tokens.hod, '/api/clearance/hod/students/not-a-uuid/action', { action: 'APPROVE' });
  if (malformed.status !== 400) return `malformed id expected 400, got ${malformed.status}`;
  const unknown = await apiPost(tokens.hod, hodActionPath(crypto.randomUUID()), { action: 'APPROVE' });
  if (unknown.status !== 404) return `unknown student expected 404, got ${unknown.status}`;
  return true;
});

check('Locked states: forwarded/given-decision subject clearances cannot be changed by faculty', async () => {
  // S2 is fully forwarded and HOD-approved. A non-stale forwarded subject must
  // not be verifiable or returnable.
  const verify = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s2.id), {
    action: 'VERIFY', sectionId: C.sectionAId,
  });
  if (verify.status !== 409 || verify.body.code !== 'ALREADY_FORWARDED') {
    return `verify forwarded: ${verify.status} ${JSON.stringify(verify.body)}`;
  }
  const ret = await apiPost(tokens.fac1, subjectActionPath(C.bcs301.id, C.s2.id), {
    action: 'RETURN', sectionId: C.sectionAId, remarks: 'late return attempt',
  });
  if (ret.status !== 409 || ret.body.code !== 'ALREADY_FORWARDED') {
    return `return forwarded: ${ret.status} ${JSON.stringify(ret.body)}`;
  }
  const row = await getClearance(C.s2.id, C.bcs301.id);
  if (row.faculty_stage !== 'FORWARDED') return `stage changed to ${row.faculty_stage}`;
  return true;
});

check('Ledger & audit: every S2 transition is recorded with exact stages and actors', async () => {
  const rows = await q(
    `SELECT action, actor_role, entry_stage, exit_stage, reason
       FROM approval_actions WHERE student_id=$1 ORDER BY created_at`,
    [C.s2.id]
  );
  if (rows.length !== 3) return `expected 3 actions, got ${rows.length}: ${JSON.stringify(rows)}`;
  const expected = [
    { action: 'VERIFY', actor_role: 'TG', entry_stage: 'NOT_STARTED', exit_stage: 'VERIFIED' },
    { action: 'FORWARD', actor_role: 'TG', entry_stage: 'VERIFIED', exit_stage: 'FORWARDED' },
    { action: 'APPROVE', actor_role: 'HOD', entry_stage: 'PENDING', exit_stage: 'APPROVED' },
  ];
  for (let i = 0; i < expected.length; i++) {
    for (const [key, value] of Object.entries(expected[i])) {
      if (rows[i][key] !== value) return `action ${i} ${key}: expected ${value}, got ${rows[i][key]}`;
    }
  }

  const audit = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_logs
      WHERE entity_type='hod_approval' AND action='HOD_APPROVAL_APPROVE'
        AND entity_id = (SELECT id::text FROM hod_approvals WHERE student_id=$1 AND session_id=$2)`,
    [C.s2.id, C.sessionId]
  );
  if (Number(audit[0].n) !== 1) return `expected 1 HOD approval audit row, got ${audit[0].n}`;

  const tgAudit = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_logs
      WHERE action='TG_CLEARANCE_FORWARD' AND entity_id=$1::text`,
    [(await getTg(C.s2.id)).id]
  );
  if (Number(tgAudit[0].n) !== 1) return `expected 1 TG forward audit row, got ${tgAudit[0].n}`;
  return true;
});

// ------------------------------------------------------------------ runner ---
const results: string[] = [];
let failures = 0;
for (const c of cases) {
  try {
    const ok = await c.run();
    results.push(ok === true ? `✓ ${c.name}` : `✗ ${c.name} — ${ok}`);
    if (ok !== true) failures++;
  } catch (err: any) {
    failures++;
    results.push(`✗ ${c.name} — threw: ${err?.message ?? err}`);
  }
}
for (const line of results) console.log(line);
console.log(`\n${cases.length - failures}/${cases.length} passed`);

await new Promise<void>((resolve) => server.close(() => resolve()));
await db.close();
process.exit(failures === 0 ? 0 : 1);
