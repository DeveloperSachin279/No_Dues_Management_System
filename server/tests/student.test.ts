/**
 * Phase 7 integration tests — Student portal (self-scoped read model).
 * Real HTTP server + real Postgres. The fixture seeds 23AID001 (section A) with
 * a deterministic set of subject stages, eligibility snapshots, a complete TG
 * record with pending fees/dues, TG clearance and HOD approval.
 *
 * Security focus: the API has no student-id parameter — identity comes from the
 * authenticated session only. Query-string tampering must not change the result.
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

// ---------------------------------------------------------------- fixtures ---
interface SubjectRow { id: string; code: string }

interface Ctx {
  sessionId: string;
  sessionName: string;
  semesterName: string;
  studentId: string;
  enrollment: string;
  fullName: string;
  sectionName: string;
  otherStudentId: string;
  subjects: SubjectRow[];
  fac002UserId: string;
}
let C: Ctx;

async function fixtureSetup(): Promise<void> {
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac002')`,
    [bcrypt.hashSync(FAC_PASSWORD, 10)]
  );
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]);

  const student = await q<{
    id: string; enrollment_number: string; full_name: string; section_name: string;
    semester_name: string; session_id: string; session_name: string; user_id: string;
  }>(
    `SELECT st.id, st.enrollment_number, st.full_name, st.user_id,
            sec.name AS section_name, sem.name AS semester_name,
            sess.id AS session_id, sess.session_name
       FROM students st
       LEFT JOIN sections sec ON sec.id=st.section_id
       LEFT JOIN semesters sem ON sem.id=st.semester_id
       LEFT JOIN academic_sessions sess ON sess.id=st.session_id
      WHERE st.enrollment_number='23AID001' AND st.status='ACTIVE'`
  );
  if (student.length === 0) throw new Error('fixture: 23AID001 not found');
  const s = student[0];

  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2`,
    [bcrypt.hashSync(STU_PASSWORD, 10), s.user_id]
  );

  const subjects = await q<SubjectRow>(
    `SELECT id, code FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' ORDER BY code`,
    [s.session_id]
  );
  if (subjects.length !== 8) throw new Error(`fixture: expected 8 subjects, got ${subjects.length}`);

  const other = await q<{ id: string }>(
    `SELECT id FROM students WHERE enrollment_number='23AID002' AND status='ACTIVE'`
  );
  if (other.length === 0) throw new Error('fixture: 23AID002 not found');

  const fac2 = await q<{ user_id: string }>(
    `SELECT user_id FROM faculty_profiles WHERE employee_id='FAC002'`
  );
  if (fac2.length === 0) throw new Error('fixture: FAC002 missing');

  C = {
    sessionId: s.session_id,
    sessionName: s.session_name,
    semesterName: s.semester_name,
    studentId: s.id,
    enrollment: s.enrollment_number,
    fullName: s.full_name,
    sectionName: s.section_name,
    otherStudentId: other[0].id,
    subjects,
    fac002UserId: fac2[0].user_id,
  };

  // ---- owned workflow state -------------------------------------------------
  await q(`DELETE FROM approval_actions WHERE student_id=$1`, [C.studentId]);
  await q(`DELETE FROM tg_student_records WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);

  await q(`DELETE FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);
  const tgClearance = await q<{ id: string }>(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'PENDING_VERIFICATION', now()) RETURNING id`,
    [C.studentId, C.sessionId]
  );

  await q(`DELETE FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);
  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     VALUES (gen_random_uuid(), $1, $2, 'PENDING')`,
    [C.studentId, C.sessionId]
  );

  // Deterministic subject stages (ordered by code):
  //   BAS301 VERIFIED | BCS301 VERIFIED | BCS302 FORWARDED | BCS303 DATA_PENDING
  //   BCS304 DATA_PENDING | BCS305 DATA_PENDING | BCS306 RETURNED+stale | BCS307 BLOCKED
  const stagePlan: Array<{ stage: string; stale?: string }> = [
    { stage: 'VERIFIED' },
    { stage: 'VERIFIED' },
    { stage: 'FORWARDED' },
    { stage: 'DATA_PENDING' },
    { stage: 'DATA_PENDING' },
    { stage: 'DATA_PENDING' },
    { stage: 'RETURNED_FOR_CORRECTION', stale: 'MST marks corrected after verification' },
    { stage: 'BLOCKED' },
  ];
  for (let i = 0; i < C.subjects.length; i++) {
    const plan = stagePlan[i];
    await q(
      `UPDATE subject_clearances
          SET faculty_stage=$3, stale_reason=$4,
              verified_at=CASE WHEN $3 IN ('VERIFIED','FORWARDED') THEN now() ELSE NULL END,
              updated_at=now()
        WHERE student_id=$1 AND subject_id=$2`,
      [C.studentId, C.subjects[i].id, plan.stage, plan.stale ?? null]
    );
  }

  // Deterministic eligibility snapshots.
  const eligPlan: Array<{
    status: string; attendance: number | null; mst: number | null;
    completed: number | null; required: number | null;
  }> = [
    { status: 'ELIGIBLE', attendance: 88.5, mst: 24, completed: 4, required: 4 },
    { status: 'ELIGIBLE', attendance: 80, mst: 20, completed: 8, required: 8 },
    { status: 'ELIGIBLE', attendance: 76, mst: 18, completed: 8, required: 8 },
    { status: 'NOT_ELIGIBLE', attendance: 55, mst: 10, completed: 3, required: 8 },
    { status: 'DATA_PENDING', attendance: null, mst: null, completed: null, required: null },
    { status: 'DATA_PENDING', attendance: null, mst: null, completed: null, required: null },
    { status: 'DATA_PENDING', attendance: null, mst: null, completed: null, required: null },
    { status: 'DATA_PENDING', attendance: null, mst: null, completed: null, required: null },
  ];
  for (let i = 0; i < C.subjects.length; i++) {
    const plan = eligPlan[i];
    await q(
      `UPDATE eligibility_results
          SET status=$3, attendance_pct=$4, mst_final_marks=$5,
              assignments_completed=$6, assignments_required=$7
        WHERE student_id=$1 AND subject_id=$2`,
      [C.studentId, C.subjects[i].id, plan.status, plan.attendance, plan.mst, plan.completed, plan.required]
    );
  }

  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 120, 96, 80.00, FALSE, 250, 0, 0, 0,
             'Accounts verification pending', now())`,
    [C.studentId, C.sessionId]
  );

  await q(
    `INSERT INTO approval_actions
       (id, actor_id, actor_role, action, record_type, record_id, student_id, entry_stage, exit_stage, reason)
     VALUES (gen_random_uuid(), $1, 'TG', 'VERIFY', 'TG', $2, $3, 'NOT_STARTED', 'PENDING_VERIFICATION', $4)`,
    [C.fac002UserId, tgClearance[0].id, C.studentId, `fixture TG verification ${RUN_ID}`]
  );
}

await fixtureSetup();
const tokens = {
  student: (await login('23aid001', STU_PASSWORD))!,
  fac1: (await login('fac001', FAC_PASSWORD))!,
  fac2: (await login('fac002', FAC_PASSWORD))!,
  hod: (await login('hod', HOD_PASSWORD))!,
};

// ------------------------------------------------------------------- tests ---
check('fixtures: real login + active student resolved from the database', async () => {
  if (!tokens.student || !tokens.fac1 || !tokens.fac2 || !tokens.hod) return 'one or more logins failed';
  const rows = await q<{ id: string; section_name: string }>(
    `SELECT st.id, sec.name AS section_name
       FROM students st JOIN sections sec ON sec.id=st.section_id
      WHERE st.enrollment_number='23AID001'`
  );
  if (rows.length !== 1 || rows[0].id !== C.studentId) return 'fixture student mismatch';
  if (rows[0].section_name !== 'A') return `unexpected section ${rows[0].section_name}`;
  return true;
});

check('Overview: self identity and subject/dues/eligibility summary are exact', async () => {
  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;

  if (r.body.student.id !== C.studentId) return 'returned a different student';
  if (r.body.student.enrollment_number !== C.enrollment) return 'enrollment mismatch';
  if (r.body.student.section_name !== 'A') return `section ${r.body.student.section_name}`;
  if (r.body.student.semester_name !== C.semesterName) return 'semester mismatch';
  if (r.body.student.session_name !== C.sessionName) return 'session mismatch';

  const s = r.body.summary;
  const expected = {
    subjects_total: 8, subjects_cleared: 3, verified: 2, forwarded: 1, returned: 1,
    blocked: 1, data_pending: 3, not_started: 0, pending_verification: 0, stale: 1,
    eligible: 3, not_eligible: 1, eligibility_pending: 4, not_evaluated: 0,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (s[key] !== value) return `summary.${key}: expected ${value}, got ${s[key]}`;
  }
  if (s.tg_data_status !== 'COMPLETE') return `tg_data_status ${s.tg_data_status}`;
  if (s.tg_stage !== 'PENDING_VERIFICATION') return `tg_stage ${s.tg_stage}`;
  if (s.hod_stage !== 'PENDING') return `hod_stage ${s.hod_stage}`;
  if (s.fees_cleared !== false) return `fees_cleared ${s.fees_cleared}`;
  if (Number(s.total_dues) !== 250) return `total_dues ${s.total_dues}`;
  if (Number(s.effective_erp_pct) !== 80) return `effective pct ${s.effective_erp_pct}`;
  if (s.overall_status !== 'IN_PROGRESS') return `overall_status ${s.overall_status}`;
  if (!/fees are pending/i.test(s.next_action)) return `next_action: ${s.next_action}`;
  return true;
});

check('Subjects: per-subject stages, eligibility snapshots and faculty are honest', async () => {
  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.subjects.length !== 8) return `expected 8 subjects, got ${r.body.subjects.length}`;

  const byCode = Object.fromEntries(r.body.subjects.map((s: any) => [s.subject_code, s]));
  const bas = byCode.BAS301;
  const bcs302 = byCode.BCS302;
  const bcs306 = byCode.BCS306;
  const bcs307 = byCode.BCS307;
  if (!bas || !bcs302 || !bcs306 || !bcs307) return 'expected subject codes missing';

  if (bas.faculty_stage !== 'VERIFIED') return `BAS301 stage ${bas.faculty_stage}`;
  if (bas.eligibility_status !== 'ELIGIBLE') return `BAS301 eligibility ${bas.eligibility_status}`;
  if (Number(bas.attendance_pct) !== 88.5) return `BAS301 attendance ${bas.attendance_pct}`;
  if (Number(bas.mst_final_marks) !== 24) return `BAS301 MST ${bas.mst_final_marks}`;
  if (bas.assignments_completed !== 4 || bas.assignments_required !== 4) return 'BAS301 assignments mismatch';
  if (!bas.faculty_names) return 'BAS301 faculty name missing';

  if (bcs302.faculty_stage !== 'FORWARDED') return `BCS302 stage ${bcs302.faculty_stage}`;
  if (bcs306.faculty_stage !== 'RETURNED_FOR_CORRECTION') return `BCS306 stage ${bcs306.faculty_stage}`;
  if (!bcs306.stale_reason) return 'BCS306 stale reason missing';
  if (bcs307.faculty_stage !== 'BLOCKED') return `BCS307 stage ${bcs307.faculty_stage}`;

  const bcs303 = byCode.BCS303;
  if (bcs303.eligibility_status !== 'NOT_ELIGIBLE') return `BCS303 eligibility ${bcs303.eligibility_status}`;
  if (Number(bcs303.attendance_pct) !== 55) return `BCS303 attendance ${bcs303.attendance_pct}`;
  return true;
});

check('Dues & workflow: TG record, clearance, HOD approval and action ledger', async () => {
  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  const tg = r.body.tg_record;
  if (!tg) return 'TG record missing';
  if (tg.data_status !== 'COMPLETE') return `data_status ${tg.data_status}`;
  if (Number(tg.erp_attendance_total) !== 120 || Number(tg.erp_attendance_present) !== 96) return 'attendance totals mismatch';
  if (Number(tg.effective_pct) !== 80) return `effective pct ${tg.effective_pct}`;
  if (tg.fees_cleared !== false) return 'fees should be pending';
  if (Number(tg.library_dues) !== 250 || Number(tg.hostel_dues) !== 0) return 'dues breakdown mismatch';
  if (Number(tg.transport_dues) !== 0 || Number(tg.other_dues) !== 0) return 'dues breakdown mismatch';
  if (tg.tg_remarks !== 'Accounts verification pending') return 'TG remarks mismatch';

  if (r.body.tg_clearance.tg_stage !== 'PENDING_VERIFICATION') return `tg clearance ${r.body.tg_clearance.tg_stage}`;
  if (r.body.hod_approval.hod_stage !== 'PENDING') return `hod approval ${r.body.hod_approval.hod_stage}`;
  if (r.body.approval_actions.length !== 1) return `expected 1 action, got ${r.body.approval_actions.length}`;
  const action = r.body.approval_actions[0];
  if (action.action !== 'VERIFY' || action.actor_role !== 'TG') return `action ${JSON.stringify(action)}`;
  if (action.entry_stage !== 'NOT_STARTED' || action.exit_stage !== 'PENDING_VERIFICATION') return 'action stages mismatch';
  if (!action.actor_name) return 'actor name missing';
  return true;
});

check('Security: Faculty, TG and HOD tokens are rejected from the student portal', async () => {
  for (const [name, token] of [['faculty', tokens.fac1], ['TG', tokens.fac2], ['HOD', tokens.hod]] as const) {
    const r = await apiGet(token, '/api/student/overview');
    if (r.status !== 403) return `${name} expected 403, got ${r.status}`;
  }
  const anon = await fetch(`${baseUrl}/api/student/overview`);
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;
  return true;
});

check('Security: query-string student id cannot redirect the self-scoped read (no IDOR)', async () => {
  const r = await apiGet(
    tokens.student,
    `/api/student/overview?studentId=${C.otherStudentId}&student_id=${C.otherStudentId}&id=${C.otherStudentId}`
  );
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.student.id !== C.studentId) return 'tampered query changed the returned student';
  if (r.body.student.enrollment_number !== C.enrollment) return 'tampered query changed the enrollment';
  return true;
});

check('Defaults: deleting TG-owned rows surfaces MISSING / NOT_STARTED honestly', async () => {
  await q(`DELETE FROM tg_student_records WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);
  await q(`DELETE FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);

  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.tg_record !== null) return 'expected null TG record';
  if (r.body.tg_clearance.tg_stage !== 'NOT_STARTED') return `tg_stage ${r.body.tg_clearance.tg_stage}`;
  if (r.body.summary.tg_data_status !== 'MISSING') return `data status ${r.body.summary.tg_data_status}`;
  if (Number(r.body.summary.total_dues) !== 0) return `dues ${r.body.summary.total_dues}`;
  if (!/no tg record/i.test(r.body.summary.next_action)) return `next_action: ${r.body.summary.next_action}`;
  return true;
});

check('Defaults: deleting the HOD approval row surfaces PENDING', async () => {
  await q(`DELETE FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [C.studentId, C.sessionId]);

  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.hod_approval.hod_stage !== 'PENDING') return `hod stage ${r.body.hod_approval.hod_stage}`;
  if (r.body.summary.hod_stage !== 'PENDING') return `summary hod stage ${r.body.summary.hod_stage}`;
  return true;
});

check('Derived status: an approved HOD stage resolves to CLEARED with no action required', async () => {
  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage, decided_at, remarks)
     VALUES (gen_random_uuid(), $1, $2, 'APPROVED', now(), $3)`,
    [C.studentId, C.sessionId, `fixture approval ${RUN_ID}`]
  );

  const r = await apiGet(tokens.student, '/api/student/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.summary.hod_stage !== 'APPROVED') return `hod stage ${r.body.summary.hod_stage}`;
  if (r.body.summary.overall_status !== 'CLEARED') return `overall_status ${r.body.summary.overall_status}`;
  if (!/no action required/i.test(r.body.summary.next_action)) return `next_action: ${r.body.summary.next_action}`;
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
