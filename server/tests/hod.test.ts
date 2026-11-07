/**
 * Phase 6 integration tests — HOD (department-wide monitoring).
 * Real HTTP server + real Postgres data. The fixture resets the whole active
 * session's workflow skeleton and seeds three deterministic students, so every
 * department aggregate has one exact expected value (not a copied API result).
 *
 * Fixture students (section B, indices 20–22):
 *   S1 — complete TG record, TG VERIFIED, HOD PENDING, 2 subjects VERIFIED/ELIGIBLE
 *   S2 — partial TG record (₹750 library due), TG PENDING_VERIFICATION,
 *        HOD APPROVED, 1 subject FORWARDED, 1 RETURNED + stale
 *   S3 — no TG record / no TG clearance / no HOD approval (defaults must surface)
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
interface StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  section_id: string;
  section_name: string;
}
interface SubjectRow { id: string; code: string; name: string }

interface Ctx {
  sessionId: string;
  sessionName: string;
  sectionA: { id: string; name: string };
  sectionB: { id: string; name: string };
  s1: StudentRow;
  s2: StudentRow;
  s3: StudentRow;
  subject1: SubjectRow;
  subject2: SubjectRow;
  fac005UserId: string;
  hodUserId: string;
}
let C: Ctx;

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac005')`,
    [facHash]
  );
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]);
  await db.query(
    `UPDATE users u SET password_hash=$1, must_change_password=false
       FROM students s WHERE s.user_id=u.id AND s.enrollment_number='23AID001'`,
    [bcrypt.hashSync(STU_PASSWORD, 10)]
  );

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

  const allStudents = await q<StudentRow>(
    `SELECT st.id, st.enrollment_number, st.full_name, st.section_id, sec.name AS section_name
       FROM students st JOIN sections sec ON sec.id = st.section_id
      WHERE st.session_id=$1 AND st.status='ACTIVE'
      ORDER BY st.enrollment_number`,
    [sessionId]
  );
  if (allStudents.length !== 151) throw new Error(`fixture: expected 151 students, got ${allStudents.length}`);
  const sectionBStudents = allStudents.filter((s) => s.section_id === sectionB.id);
  if (sectionBStudents.length !== 75) {
    throw new Error(`fixture: expected 75 section-B students, got ${sectionBStudents.length}`);
  }

  const subjects = await q<SubjectRow>(
    `SELECT id, code, name FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' ORDER BY code`,
    [sessionId]
  );
  if (subjects.length !== 8) throw new Error(`fixture: expected 8 subjects, got ${subjects.length}`);
  if (subjects[0].code !== 'BAS301' || subjects[1].code !== 'BCS301') {
    throw new Error(`fixture: unexpected subject order ${subjects.map((s) => s.code).join(',')}`);
  }

  const fac5 = await q<{ user_id: string }>(
    `SELECT user_id FROM faculty_profiles WHERE employee_id='FAC005'`
  );
  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (fac5.length === 0 || hod.length === 0) throw new Error('fixture: FAC005/hod user missing');

  C = {
    sessionId,
    sessionName: session[0].session_name,
    sectionA,
    sectionB,
    s1: sectionBStudents[20],
    s2: sectionBStudents[21],
    s3: sectionBStudents[22],
    subject1: subjects[0],
    subject2: subjects[1],
    fac005UserId: fac5[0].user_id,
    hodUserId: hod[0].id,
  };

  const fixtureIds = [C.s1.id, C.s2.id, C.s3.id];

  // ---- deterministic department-wide baseline ------------------------------
  await q(`DELETE FROM approval_actions WHERE student_id = ANY($1::uuid[])`, [fixtureIds]);
  await q(`DELETE FROM tg_student_records WHERE session_id=$1`, [sessionId]);

  await q(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     SELECT gen_random_uuid(), st.id, $1, 'NOT_STARTED'
       FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE'
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [sessionId]
  );
  await q(
    `UPDATE tg_clearances tc
        SET tg_stage='NOT_STARTED', verified_at=NULL, verified_by=NULL, remarks=NULL, stale_reason=NULL
       FROM students st
      WHERE st.id=tc.student_id AND st.session_id=$1`,
    [sessionId]
  );

  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     SELECT gen_random_uuid(), st.id, $1, 'PENDING'
       FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE'
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [sessionId]
  );
  await q(
    `UPDATE hod_approvals ha
        SET hod_stage='PENDING', decided_at=NULL, decided_by=NULL, remarks=NULL, form_forwarded_at=NULL
       FROM students st
      WHERE st.id=ha.student_id AND st.session_id=$1`,
    [sessionId]
  );

  await q(
    `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
     SELECT gen_random_uuid(), st.id, s.id, st.section_id, 'DATA_PENDING', now()
       FROM students st CROSS JOIN subjects s
      WHERE st.session_id=$1 AND st.status='ACTIVE'
        AND s.session_id=$1 AND s.status='ACTIVE'
     ON CONFLICT (student_id, subject_id) DO NOTHING`,
    [sessionId]
  );
  await q(
    `UPDATE subject_clearances sc
        SET faculty_stage='DATA_PENDING', eligibility_status=NULL, verified_at=NULL,
            verified_by=NULL, remarks=NULL, stale_reason=NULL
       FROM students st
      WHERE st.id=sc.student_id AND st.session_id=$1`,
    [sessionId]
  );

  await q(
    `INSERT INTO eligibility_results (id, student_id, subject_id, policy_version_id, status)
     SELECT gen_random_uuid(), st.id, s.id, s.current_policy_version_id, 'DATA_PENDING'
       FROM students st CROSS JOIN subjects s
      WHERE st.session_id=$1 AND st.status='ACTIVE'
        AND s.session_id=$1 AND s.status='ACTIVE'
     ON CONFLICT (student_id, subject_id) DO NOTHING`,
    [sessionId]
  );
  await q(
    `UPDATE eligibility_results er
        SET status='DATA_PENDING', attendance_pct=NULL, mst_final_marks=NULL,
            assignments_completed=NULL, assignments_required=NULL
       FROM students st
      WHERE st.id=er.student_id AND st.session_id=$1`,
    [sessionId]
  );

  // S3 — deliberately no TG clearance / HOD approval row → defaults must surface.
  await q(`DELETE FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [C.s3.id, sessionId]);
  await q(`DELETE FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [C.s3.id, sessionId]);

  // ---- S1: complete TG record, verified TG, 2 verified/eligible subjects ---
  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, TRUE, 0, 0, 0, 0, 'all clear', now())`,
    [C.s1.id, sessionId]
  );
  await q(
    `UPDATE tg_clearances SET tg_stage='VERIFIED', verified_at=now(), verified_by=$3
      WHERE student_id=$1 AND session_id=$2`,
    [C.s1.id, sessionId, C.fac005UserId]
  );
  await q(
    `UPDATE subject_clearances SET faculty_stage='VERIFIED', verified_at=now(), verified_by=$3
      WHERE student_id=$1 AND subject_id IN ($2::uuid, $4::uuid)`,
    [C.s1.id, C.subject1.id, C.fac005UserId, C.subject2.id]
  );
  await q(
    `UPDATE eligibility_results
        SET status='ELIGIBLE', attendance_pct=88.5, mst_final_marks=24,
            assignments_completed=4, assignments_required=4
      WHERE student_id=$1 AND subject_id IN ($2::uuid, $3::uuid)`,
    [C.s1.id, C.subject1.id, C.subject2.id]
  );

  // ---- S2: partial TG record, HOD approved, forwarded + returned subjects ---
  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 55, 55.00, FALSE, 750, NULL, 0, NULL, 'library pending', now())`,
    [C.s2.id, sessionId]
  );
  await q(
    `UPDATE tg_clearances SET tg_stage='PENDING_VERIFICATION', updated_at=now()
      WHERE student_id=$1 AND session_id=$2`,
    [C.s2.id, sessionId]
  );
  await q(
    `UPDATE hod_approvals SET hod_stage='APPROVED', decided_at=now(), decided_by=$3,
            remarks='approved in fixture'
      WHERE student_id=$1 AND session_id=$2`,
    [C.s2.id, sessionId, C.hodUserId]
  );
  await q(
    `UPDATE subject_clearances SET faculty_stage='FORWARDED', updated_at=now()
      WHERE student_id=$1 AND subject_id=$2`,
    [C.s2.id, C.subject1.id]
  );
  await q(
    `UPDATE subject_clearances SET faculty_stage='RETURNED_FOR_CORRECTION',
            stale_reason='MST marks updated after verification', updated_at=now()
      WHERE student_id=$1 AND subject_id=$2`,
    [C.s2.id, C.subject2.id]
  );
  await q(
    `UPDATE eligibility_results SET status='NOT_ELIGIBLE', attendance_pct=52.5
      WHERE student_id=$1 AND subject_id=$2`,
    [C.s2.id, C.subject1.id]
  );

  // ---- append-only action ledger ------------------------------------------
  await q(
    `INSERT INTO approval_actions
       (id, actor_id, actor_role, action, record_type, record_id, student_id, entry_stage, exit_stage, reason)
     VALUES (gen_random_uuid(), $1, 'TG', 'VERIFY', 'TG',
             (SELECT id FROM tg_clearances WHERE student_id=$2 AND session_id=$3),
             $2, 'NOT_STARTED', 'VERIFIED', $4)`,
    [C.fac005UserId, C.s1.id, sessionId, `fixture verify ${RUN_ID}`]
  );
  await q(
    `INSERT INTO approval_actions
       (id, actor_id, actor_role, action, record_type, record_id, student_id, entry_stage, exit_stage, reason)
     VALUES (gen_random_uuid(), $1, 'HOD', 'APPROVE', 'HOD',
             (SELECT id FROM hod_approvals WHERE student_id=$2 AND session_id=$3),
             $2, 'PENDING', 'APPROVED', $4)`,
    [C.hodUserId, C.s2.id, sessionId, `fixture approve ${RUN_ID}`]
  );
}

await fixtureSetup();
const tokens = {
  fac1: (await login('fac001', FAC_PASSWORD))!,
  fac5: (await login('fac005', FAC_PASSWORD))!,
  hod: (await login('hod', HOD_PASSWORD))!,
  student: (await login('23aid001', STU_PASSWORD))!,
};

// ------------------------------------------------------------------- tests ---
check('fixtures: real logins + seeded session has 151 students and 16 subject-section pairs', async () => {
  if (!tokens.fac1 || !tokens.fac5 || !tokens.hod || !tokens.student) return 'one or more logins failed';
  const pairs = await q<{ n: string }>(
    `SELECT count(*)::text AS n FROM (
       SELECT DISTINCT fsa.subject_id, fsa.section_id
         FROM faculty_subject_assignments fsa
         JOIN subjects s ON s.id=fsa.subject_id AND s.session_id=$1 AND s.status='ACTIVE'
     ) x`,
    [C.sessionId]
  );
  if (Number(pairs[0].n) !== 16) return `expected 16 subject-section pairs, got ${pairs[0].n}`;
  return true;
});

check('Overview: department totals match the seeded database exactly', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;
  const t = r.body.totals;
  const expected: Record<string, number> = {
    students: 151, faculty: 9, subjects: 8, sections: 2,
    evaluated: 1208, eligible: 2, not_eligible: 1, data_pending: 1205,
    not_evaluated: 0, subject_clearance_rows: 1208, stale_clearances: 1,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (t[key] !== value) return `totals.${key}: expected ${value}, got ${t[key]}`;
  }
  if (r.body.session.id !== C.sessionId) return 'session id mismatch';
  if (r.body.session.name !== C.sessionName) return 'session name mismatch';
  return true;
});

check('Overview: TG completeness/dues aggregates follow the documented semantics', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  const t = r.body.totals;
  const expected: Record<string, number> = {
    tg_entered: 2, tg_complete: 1, tg_partial: 1, tg_missing: 149,
    fees_cleared: 1, outstanding: 1, total_dues: 750, avg_erp_pct: 67.5, with_remarks: 2,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (Number(t[key]) !== value) return `totals.${key}: expected ${value}, got ${t[key]}`;
  }
  return true;
});

check('Overview: sections carry per-section TG and subject-clearance aggregates', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.sections.length !== 2) return `expected 2 sections, got ${r.body.sections.length}`;
  const a = r.body.sections.find((s: any) => s.name === 'A');
  const b = r.body.sections.find((s: any) => s.name === 'B');
  if (!a || !b) return 'missing section rows';
  if (a.students !== 76) return `section A students ${a.students}`;
  if (b.students !== 75) return `section B students ${b.students}`;
  if (b.tg_entered !== 2 || b.tg_complete !== 1 || b.tg_partial !== 1 || b.tg_missing !== 73) {
    return `section B TG aggregates: ${JSON.stringify(b)}`;
  }
  if (b.outstanding !== 1 || Number(b.total_dues) !== 750) return `section B dues: ${JSON.stringify(b)}`;
  if (Number(b.avg_erp_pct) !== 67.5) return `section B avg pct ${b.avg_erp_pct}`;
  if (b.verified_rows !== 2 || b.forwarded_rows !== 1 || b.returned_rows !== 1 || b.stale_rows !== 1) {
    return `section B clearance aggregates: ${JSON.stringify(b)}`;
  }
  if (a.tg_entered !== 0 || a.stale_rows !== 0) return `section A should be untouched: ${JSON.stringify(a)}`;
  return true;
});

check('Overview: workflow stage distributions include defaulted students', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  const tg = r.body.totals.tg_stages;
  const faculty = r.body.totals.faculty_stages;
  const hod = r.body.totals.hod_stages;
  const expectTg = { NOT_STARTED: 149, VERIFIED: 1, PENDING_VERIFICATION: 1 };
  const expectFac = { DATA_PENDING: 1204, VERIFIED: 2, FORWARDED: 1, RETURNED_FOR_CORRECTION: 1 };
  const expectHod = { PENDING: 150, APPROVED: 1 };
  for (const [k, v] of Object.entries(expectTg)) if (tg[k] !== v) return `TG stage ${k}: expected ${v}, got ${tg[k]}`;
  for (const [k, v] of Object.entries(expectFac)) if (faculty[k] !== v) return `FACULTY stage ${k}: expected ${v}, got ${faculty[k]}`;
  for (const [k, v] of Object.entries(expectHod)) if (hod[k] !== v) return `HOD stage ${k}: expected ${v}, got ${hod[k]}`;
  if (Object.values(tg).reduce((n: number, v: any) => n + Number(v), 0) !== 151) return 'TG stages must sum to 151';
  if (Object.values(faculty).reduce((n: number, v: any) => n + Number(v), 0) !== 1208) return 'FACULTY stages must sum to 1208';
  if (Object.values(hod).reduce((n: number, v: any) => n + Number(v), 0) !== 151) return 'HOD stages must sum to 151';
  return true;
});

check('Overview: subject aggregates expose eligibility and clearance state per subject×section', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.subjects.length !== 16) return `expected 16 subject rows, got ${r.body.subjects.length}`;
  const find = (code: string, section: string) =>
    r.body.subjects.find((s: any) => s.subject_code === code && s.section_name === section);
  const bas = find('BAS301', 'B');
  const bcs = find('BCS301', 'B');
  if (!bas || !bcs) return 'BAS301/B or BCS301/B row missing';
  if (bas.students !== 75 || bas.faculty_count !== 1) return `BAS301/B shape: ${JSON.stringify(bas)}`;
  if (bas.eligible !== 1 || bas.not_eligible !== 1 || bas.data_pending !== 73) {
    return `BAS301/B eligibility: ${JSON.stringify(bas)}`;
  }
  if (bas.verified_rows !== 1 || bas.forwarded_rows !== 1 || bas.stale_rows !== 0) {
    return `BAS301/B clearance: ${JSON.stringify(bas)}`;
  }
  if (bcs.eligible !== 1 || bcs.not_eligible !== 0 || bcs.data_pending !== 74) {
    return `BCS301/B eligibility: ${JSON.stringify(bcs)}`;
  }
  if (bcs.verified_rows !== 1 || bcs.stale_rows !== 1) return `BCS301/B clearance: ${JSON.stringify(bcs)}`;
  return true;
});

check('Overview: faculty directory resolves subject loads and TG authority', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  if (r.body.faculty.length !== 9) return `expected 9 faculty rows, got ${r.body.faculty.length}`;
  const byId = Object.fromEntries(r.body.faculty.map((f: any) => [f.employee_id, f]));
  if (byId.FAC005.tg_sections !== 1) return `FAC005 tg_sections ${byId.FAC005.tg_sections}`;
  if (byId.FAC005.tg_students !== 75) return `FAC005 tg_students ${byId.FAC005.tg_students}`;
  if (byId.FAC005.subjects !== 2 || byId.FAC005.sections !== 2) return `FAC005 load ${JSON.stringify(byId.FAC005)}`;
  if (byId.FAC002.tg_students !== 76) return `FAC002 tg_students ${byId.FAC002.tg_students}`;
  if (byId.FAC007.tg_sections !== 0 || byId.FAC007.tg_explicit_students !== 5 || byId.FAC007.tg_students !== 5) {
    return `FAC007 TG authority ${JSON.stringify(byId.FAC007)}`;
  }
  return true;
});

check('Roster: 151 students with honest TG completeness and HOD stage defaults', async () => {
  const r = await apiGet(tokens.hod, '/api/hod/students');
  if (r.status !== 200) return `roster ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.students.length !== 151) return `expected 151 students, got ${r.body.students.length}`;

  const find = (id: string) => r.body.students.find((s: any) => s.id === id);
  const s1 = find(C.s1.id);
  const s2 = find(C.s2.id);
  const s3 = find(C.s3.id);
  if (!s1 || !s2 || !s3) return 'fixture students missing from roster';

  if (s1.tg_data_status !== 'COMPLETE') return `S1 data status ${s1.tg_data_status}`;
  if (Number(s1.erp_attendance_pct) !== 80 || Number(s1.total_dues) !== 0) return `S1 values ${JSON.stringify(s1)}`;
  if (s1.fees_cleared !== true || s1.tg_stage !== 'VERIFIED' || s1.hod_stage !== 'PENDING') {
    return `S1 stages ${JSON.stringify(s1)}`;
  }
  if (s1.verified !== 2 || s1.eligible !== 2) return `S1 subject counts ${JSON.stringify(s1)}`;

  if (s2.tg_data_status !== 'PARTIAL') return `S2 data status ${s2.tg_data_status}`;
  if (Number(s2.erp_attendance_pct) !== 55 || Number(s2.total_dues) !== 750) return `S2 values ${JSON.stringify(s2)}`;
  if (s2.fees_cleared !== false || s2.tg_stage !== 'PENDING_VERIFICATION' || s2.hod_stage !== 'APPROVED') {
    return `S2 stages ${JSON.stringify(s2)}`;
  }
  if (s2.forwarded !== 1 || s2.returned !== 1 || s2.stale_subjects !== 1 || s2.not_eligible !== 1) {
    return `S2 subject counts ${JSON.stringify(s2)}`;
  }

  if (s3.tg_data_status !== 'MISSING') return `S3 data status ${s3.tg_data_status}`;
  if (s3.tg_stage !== 'NOT_STARTED' || s3.hod_stage !== 'PENDING') return `S3 defaults ${JSON.stringify(s3)}`;
  if (s3.erp_attendance_pct !== null || s3.fees_cleared !== null) return `S3 should have no TG values: ${JSON.stringify(s3)}`;

  const sum = r.body.summary;
  const expected = {
    total: 151, complete: 1, partial: 1, missing: 149, outstanding: 1, fees_cleared: 1,
    hod_pending: 150, hod_approved: 1, hod_rejected: 0, with_stale: 1,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (sum[key] !== value) return `summary.${key}: expected ${value}, got ${sum[key]}`;
  }
  return true;
});

check('Roster filters: section, data state, TG/HOD stage, dues state and search', async () => {
  const sectionA = await apiGet(tokens.hod, `/api/hod/students?sectionId=${C.sectionA.id}`);
  if (sectionA.body.students.length !== 76) return `section A filter ${sectionA.body.students.length}`;
  const sectionB = await apiGet(tokens.hod, `/api/hod/students?sectionId=${C.sectionB.id}`);
  if (sectionB.body.students.length !== 75) return `section B filter ${sectionB.body.students.length}`;

  const complete = await apiGet(tokens.hod, '/api/hod/students?data=COMPLETE');
  if (complete.body.students.length !== 1 || complete.body.students[0].id !== C.s1.id) return 'COMPLETE filter mismatch';
  const missing = await apiGet(tokens.hod, '/api/hod/students?data=MISSING');
  if (missing.body.students.length !== 149) return `MISSING filter ${missing.body.students.length}`;

  const approved = await apiGet(tokens.hod, '/api/hod/students?hodStage=APPROVED');
  if (approved.body.students.length !== 1 || approved.body.students[0].id !== C.s2.id) return 'HOD APPROVED filter mismatch';
  const tgVerified = await apiGet(tokens.hod, '/api/hod/students?tgStage=VERIFIED');
  if (tgVerified.body.students.length !== 1 || tgVerified.body.students[0].id !== C.s1.id) return 'TG VERIFIED filter mismatch';

  const outstanding = await apiGet(tokens.hod, '/api/hod/students?dues=OUTSTANDING');
  if (outstanding.body.students.length !== 1 || outstanding.body.students[0].id !== C.s2.id) return 'OUTSTANDING filter mismatch';
  const cleared = await apiGet(tokens.hod, '/api/hod/students?dues=CLEARED');
  if (cleared.body.students.length !== 1 || cleared.body.students[0].id !== C.s1.id) return 'CLEARED filter mismatch';

  const search = await apiGet(tokens.hod, `/api/hod/students?q=${C.s3.enrollment_number}`);
  if (search.body.students.length !== 1 || search.body.students[0].id !== C.s3.id) return 'enrollment search mismatch';
  return true;
});

check('Detail: verified student exposes TG record, HOD stage, subjects and action ledger', async () => {
  const d = await apiGet(tokens.hod, `/api/hod/students/${C.s1.id}`);
  if (d.status !== 200) return `detail ${d.status}: ${JSON.stringify(d.body)}`;
  if (d.body.student.enrollment_number !== C.s1.enrollment_number) return 'student mismatch';
  if (d.body.student.section_name !== 'B') return `section ${d.body.student.section_name}`;
  if (d.body.tg_record.data_status !== 'COMPLETE') return `data status ${d.body.tg_record.data_status}`;
  if (Number(d.body.tg_record.effective_pct) !== 80 || Number(d.body.tg_record.total_dues) !== 0) {
    return `TG values ${JSON.stringify(d.body.tg_record)}`;
  }
  if (d.body.tg_clearance.tg_stage !== 'VERIFIED') return `tg clearance ${d.body.tg_clearance.tg_stage}`;
  if (d.body.hod_approval.hod_stage !== 'PENDING') return `hod approval ${d.body.hod_approval.hod_stage}`;
  if (d.body.subjects.length !== 8) return `expected 8 subjects, got ${d.body.subjects.length}`;
  if (d.body.summary.verified !== 2 || d.body.summary.eligible !== 2 || d.body.summary.stale !== 0) {
    return `detail summary ${JSON.stringify(d.body.summary)}`;
  }
  if (d.body.approval_actions.length !== 1) return `expected 1 action, got ${d.body.approval_actions.length}`;
  const action = d.body.approval_actions[0];
  if (action.action !== 'VERIFY' || action.actor_role !== 'TG' || action.entry_stage !== 'NOT_STARTED' || action.exit_stage !== 'VERIFIED') {
    return `action ledger ${JSON.stringify(action)}`;
  }
  if (!action.actor_name) return 'action actor name missing';
  return true;
});

check('Detail: partial student reports dues and returned/stale subjects honestly', async () => {
  const d = await apiGet(tokens.hod, `/api/hod/students/${C.s2.id}`);
  if (d.status !== 200) return `detail ${d.status}`;
  if (d.body.tg_record.data_status !== 'PARTIAL') return `data status ${d.body.tg_record.data_status}`;
  if (Number(d.body.tg_record.total_dues) !== 750 || d.body.tg_record.fees_cleared !== false) {
    return `TG values ${JSON.stringify(d.body.tg_record)}`;
  }
  if (d.body.hod_approval.hod_stage !== 'APPROVED' || !d.body.hod_approval.remarks) {
    return `hod approval ${JSON.stringify(d.body.hod_approval)}`;
  }
  if (d.body.summary.forwarded !== 1 || d.body.summary.returned !== 1 || d.body.summary.stale !== 1) {
    return `detail summary ${JSON.stringify(d.body.summary)}`;
  }
  if (d.body.summary.not_eligible !== 1) return `not_eligible ${d.body.summary.not_eligible}`;
  if (d.body.approval_actions.length !== 1 || d.body.approval_actions[0].action !== 'APPROVE') {
    return `action ledger ${JSON.stringify(d.body.approval_actions)}`;
  }
  return true;
});

check('Detail: student with no workflow rows surfaces default states (no fabrication)', async () => {
  const d = await apiGet(tokens.hod, `/api/hod/students/${C.s3.id}`);
  if (d.status !== 200) return `detail ${d.status}`;
  if (d.body.tg_record !== null) return `expected null TG record, got ${JSON.stringify(d.body.tg_record)}`;
  if (d.body.tg_clearance.tg_stage !== 'NOT_STARTED') return `tg clearance ${d.body.tg_clearance.tg_stage}`;
  if (d.body.hod_approval.hod_stage !== 'PENDING') return `hod approval ${d.body.hod_approval.hod_stage}`;
  if (Number(d.body.summary.total_dues) !== 0) return `dues ${d.body.summary.total_dues}`;
  if (d.body.subjects.length !== 8) return `expected 8 subjects, got ${d.body.subjects.length}`;
  if (d.body.approval_actions.length !== 0) return `expected no actions, got ${d.body.approval_actions.length}`;
  return true;
});

check('Detail validation: malformed id is 400 and unknown student is 404', async () => {
  const bad = await apiGet(tokens.hod, '/api/hod/students/not-a-uuid');
  if (bad.status !== 400) return `malformed id expected 400, got ${bad.status}`;
  const missing = await apiGet(tokens.hod, `/api/hod/students/${crypto.randomUUID()}`);
  if (missing.status !== 404) return `unknown id expected 404, got ${missing.status}`;
  return true;
});

check('Security: Faculty, TG and Student roles are rejected from the HOD module', async () => {
  for (const [name, token] of [['faculty', tokens.fac1], ['TG', tokens.fac5], ['student', tokens.student]] as const) {
    const overview = await apiGet(token, '/api/hod/overview');
    if (overview.status !== 403) return `${name} overview expected 403, got ${overview.status}`;
    const roster = await apiGet(token, '/api/hod/students');
    if (roster.status !== 403) return `${name} roster expected 403, got ${roster.status}`;
    const detail = await apiGet(token, `/api/hod/students/${C.s1.id}`);
    if (detail.status !== 403) return `${name} detail expected 403, got ${detail.status}`;
  }
  const anon = await fetch(`${baseUrl}/api/hod/overview`);
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;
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
