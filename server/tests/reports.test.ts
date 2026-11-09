/**
 * Phase 9 integration tests — Reports & Audit.
 *
 * Real HTTP server + real Postgres. The fixture resets the whole active
 * session's workflow skeleton to a deterministic baseline (151 students, 8
 * subjects, 2 sections) and then seeds five known states. Every aggregate in
 * this suite is asserted against an independently calculated expected value.
 *
 * Fixture states (all in section A):
 *   S1 23AID001 — complete TG record, fees cleared, zero dues, TG FORWARDED,
 *                 HOD APPROVED, 8 subjects FORWARDED; 7 eligible / 1 not.
 *   S2 23AID002 — complete TG record, fees pending ₹750, TG VERIFIED,
 *                 HOD PENDING, 8 subjects VERIFIED, 8 eligible.
 *   S3 23AID003 — partial TG record ₹100, TG NOT_STARTED,
 *                 HOD RETURNED_FOR_CORRECTION; subjects 4 verified,
 *                 2 returned (1 stale), 1 blocked, 1 data pending.
 *   S4 23AID004 — no TG record, TG NOT_STARTED, HOD REJECTED.
 *   S5 23AID005 — complete TG record, fees cleared, zero dues, TG BLOCKED,
 *                 8 subjects VERIFIED (1 stale), 8 eligible.
 *   All other 146 students — DATA_PENDING subjects, NOT_STARTED TG, PENDING HOD.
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

const HOD_PASSWORD = 'hod123';
const FAC_PASSWORD = 'fac123';
const STU_PASSWORD = 'student123';
const RUN_ID = crypto.randomBytes(8).toString('hex');

function shiftDay(offset: number): string {
  return new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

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

async function apiGet(token: string | null, path: string): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}

/** Raw-byte GET so UTF-8 BOM assertions are not defeated by Response.text(). */
async function apiGetBytes(
  token: string | null,
  path: string
): Promise<{ status: number; bytes: Uint8Array; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, bytes, headers: res.headers };
}

interface StudentRow { id: string; enrollment_number: string; full_name: string; section_id: string }
interface SubjectRow { id: string; code: string }
interface FacultyRow { employee_id: string; id: string; user_id: string; full_name: string }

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
  fac002: FacultyRow;
  hodUserId: string;
  auditIds: string[];
  runId: string;
}
let C: Ctx;

async function fixtureSetup(): Promise<void> {
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac002')`,
    [bcrypt.hashSync(FAC_PASSWORD, 10)]
  );
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]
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

  const students = await q<StudentRow>(
    `SELECT id, enrollment_number, full_name, section_id
       FROM students
      WHERE enrollment_number = ANY($1::text[]) AND status='ACTIVE'
      ORDER BY enrollment_number`,
    [['23AID001', '23AID002', '23AID003', '23AID004', '23AID005']]
  );
  if (students.length !== 5) throw new Error(`fixture: expected 5 students, got ${students.length}`);
  if (students.some((s) => s.section_id !== sectionA.id)) throw new Error('fixture: students must be in section A');
  const [s1, s2, s3, s4, s5] = students;

  const subjects = await q<SubjectRow>(
    `SELECT id, code FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' AND semester_id=(SELECT semester_id FROM students WHERE id=$2)
      ORDER BY code`,
    [sessionId, s1.id]
  );
  if (subjects.length !== 8) throw new Error(`fixture: expected 8 subjects, got ${subjects.length}`);

  const fac = await q<FacultyRow>(
    `SELECT fp.employee_id, fp.id, fp.user_id, u.full_name
       FROM faculty_profiles fp JOIN users u ON u.id=fp.user_id
      WHERE fp.employee_id='FAC002'`
  );
  if (fac.length === 0) throw new Error('fixture: FAC002 missing');
  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (hod.length === 0) throw new Error('fixture: hod user missing');

  // Student password for the security checks.
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE id=(SELECT user_id FROM students WHERE id=$2)`,
    [bcrypt.hashSync(STU_PASSWORD, 10), s1.id]
  );

  // ---- department-wide deterministic baseline ------------------------------
  const scope = `(SELECT id FROM students WHERE session_id=$1)`;
  await q(`DELETE FROM approval_actions WHERE student_id IN ${scope}`, [sessionId]);
  await q(`DELETE FROM tg_student_records WHERE session_id=$1`, [sessionId]);
  await q(`DELETE FROM tg_clearances WHERE student_id IN ${scope}`, [sessionId]);
  await q(`DELETE FROM hod_approvals WHERE student_id IN ${scope}`, [sessionId]);
  await q(`DELETE FROM subject_clearances WHERE student_id IN ${scope}`, [sessionId]);
  await q(`DELETE FROM eligibility_results WHERE student_id IN ${scope}`, [sessionId]);

  await q(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     SELECT gen_random_uuid(), st.id, $1, 'NOT_STARTED'
       FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE'`,
    [sessionId]
  );
  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     SELECT gen_random_uuid(), st.id, $1, 'PENDING'
       FROM students st WHERE st.session_id=$1 AND st.status='ACTIVE'`,
    [sessionId]
  );
  await q(
    `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
     SELECT gen_random_uuid(), st.id, s.id, st.section_id, 'DATA_PENDING', now()
       FROM students st CROSS JOIN subjects s
      WHERE st.session_id=$1 AND st.status='ACTIVE'
        AND s.session_id=$1 AND s.status='ACTIVE'`,
    [sessionId]
  );
  await q(
    `INSERT INTO eligibility_results
       (id, student_id, subject_id, policy_version_id, status, recalculated_at)
     SELECT gen_random_uuid(), st.id, s.id, s.current_policy_version_id, 'DATA_PENDING', now()
       FROM students st CROSS JOIN subjects s
      WHERE st.session_id=$1 AND st.status='ACTIVE'
        AND s.session_id=$1 AND s.status='ACTIVE'`,
    [sessionId]
  );

  const subjectStage = async (studentId: string, index: number, stage: string, stale: string | null, elig: string) => {
    await q(
      `UPDATE subject_clearances
          SET faculty_stage=$3, stale_reason=$4, updated_at=now()
        WHERE student_id=$1 AND subject_id=$2`,
      [studentId, subjects[index].id, stage, stale]
    );
    await q(
      `UPDATE eligibility_results
          SET status=$3, attendance_pct=85.00, mst_final_marks=20,
              assignments_completed=4, assignments_required=4, recalculated_at=now()
        WHERE student_id=$1 AND subject_id=$2`,
      [studentId, subjects[index].id, elig]
    );
  };

  const completeTg = async (studentId: string, fees: boolean, library: number) => {
    await q(
      `INSERT INTO tg_student_records
         (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
          fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, $3, $4, 0, 0, 0, 'fixture', now())`,
      [studentId, sessionId, fees, library]
    );
  };

  // S1 — fully approved case.
  await completeTg(s1.id, true, 0);
  await q(`UPDATE tg_clearances SET tg_stage='FORWARDED' WHERE student_id=$1 AND session_id=$2`, [s1.id, sessionId]);
  await q(
    `UPDATE hod_approvals SET hod_stage='APPROVED', decided_at=now(), decided_by=$3, remarks='approved'
      WHERE student_id=$1 AND session_id=$2`,
    [s1.id, sessionId, hod[0].id]
  );
  for (let i = 0; i < 8; i++) {
    await subjectStage(s1.id, i, 'FORWARDED', null, i === 7 ? 'NOT_ELIGIBLE' : 'ELIGIBLE');
  }

  // S2 — TG verified, fees pending, HOD pending.
  await completeTg(s2.id, false, 750);
  await q(`UPDATE tg_clearances SET tg_stage='VERIFIED' WHERE student_id=$1 AND session_id=$2`, [s2.id, sessionId]);
  for (let i = 0; i < 8; i++) await subjectStage(s2.id, i, 'VERIFIED', null, 'ELIGIBLE');

  // S3 — partial TG data, HOD returned; mixed subject stages.
  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 70, 70.00, NULL, 100, NULL, 0, 0, 'incomplete', now())`,
    [s3.id, sessionId]
  );
  await q(
    `UPDATE hod_approvals SET hod_stage='RETURNED_FOR_CORRECTION', decided_at=now(), decided_by=$3, remarks='fix dues'
      WHERE student_id=$1 AND session_id=$2`,
    [s3.id, sessionId, hod[0].id]
  );
  await subjectStage(s3.id, 0, 'VERIFIED', null, 'ELIGIBLE');
  await subjectStage(s3.id, 1, 'VERIFIED', null, 'ELIGIBLE');
  await subjectStage(s3.id, 2, 'VERIFIED', null, 'ELIGIBLE');
  await subjectStage(s3.id, 3, 'VERIFIED', null, 'ELIGIBLE');
  await subjectStage(s3.id, 4, 'RETURNED_FOR_CORRECTION', 'marks corrected', 'NOT_ELIGIBLE');
  await subjectStage(s3.id, 5, 'RETURNED_FOR_CORRECTION', null, 'NOT_ELIGIBLE');
  await subjectStage(s3.id, 6, 'BLOCKED', null, 'DATA_PENDING');
  await subjectStage(s3.id, 7, 'DATA_PENDING', null, 'DATA_PENDING');

  // S4 — no TG record, HOD rejected.
  await q(
    `UPDATE hod_approvals SET hod_stage='REJECTED', decided_at=now(), decided_by=$3, remarks='deficiencies'
      WHERE student_id=$1 AND session_id=$2`,
    [s4.id, sessionId, hod[0].id]
  );

  // S5 — complete data, TG blocked, one stale verified subject.
  await completeTg(s5.id, true, 0);
  await q(`UPDATE tg_clearances SET tg_stage='BLOCKED' WHERE student_id=$1 AND session_id=$2`, [s5.id, sessionId]);
  for (let i = 0; i < 8; i++) {
    await subjectStage(s5.id, i, 'VERIFIED', i === 0 ? 'source data changed' : null, 'ELIGIBLE');
  }

  // ---- approval ledger ------------------------------------------------------
  const [s1Tg] = await q<{ id: string }>(
    `SELECT id FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [s1.id, sessionId]
  );
  const [s1Hod] = await q<{ id: string }>(
    `SELECT id FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [s1.id, sessionId]
  );
  const [s2Tg] = await q<{ id: string }>(
    `SELECT id FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [s2.id, sessionId]
  );
  const [s3Hod] = await q<{ id: string }>(
    `SELECT id FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [s3.id, sessionId]
  );

  const ledger = [
    [fac[0].user_id, 'TG', 'VERIFY', 'TG', s1Tg.id, s1.id, 'NOT_STARTED', 'VERIFIED'],
    [fac[0].user_id, 'TG', 'FORWARD', 'TG', s1Tg.id, s1.id, 'VERIFIED', 'FORWARDED'],
    [hod[0].id, 'HOD', 'APPROVE', 'HOD', s1Hod.id, s1.id, 'PENDING', 'APPROVED'],
    [fac[0].user_id, 'TG', 'VERIFY', 'TG', s2Tg.id, s2.id, 'NOT_STARTED', 'VERIFIED'],
    [hod[0].id, 'HOD', 'RETURN', 'HOD', s3Hod.id, s3.id, 'PENDING', 'RETURNED_FOR_CORRECTION'],
  ];
  for (const row of ledger) {
    await q(
      `INSERT INTO approval_actions
         (id, actor_id, actor_role, action, record_type, record_id, student_id,
          entry_stage, exit_stage, reason, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
      [...row, `PHASE9-LEDGER-${RUN_ID}`]
    );
  }

  // ---- synthetic audit entries (audit_logs is append-only) ------------------
  const auditIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const { rows } = await db.query(
      `INSERT INTO audit_logs
         (id, actor_id, actor_role, action, entity_type, entity_id,
          old_value, new_value, reason, ip_address, created_at)
       VALUES (gen_random_uuid(), $1, 'HOD', $2, 'phase9_test', $3, $4::jsonb, $5::jsonb, $6, '127.0.0.1', now())
       RETURNING id`,
      [
        hod[0].id,
        `PHASE9_AUDIT_${i}`,
        RUN_ID,
        JSON.stringify({ index: i }),
        JSON.stringify({ state: 'recorded' }),
        `report fixture ${RUN_ID}`,
      ]
    );
    auditIds.push(rows[0].id);
  }

  C = {
    sessionId,
    sessionName: session[0].session_name,
    sectionAId: sectionA.id,
    sectionBId: sectionB.id,
    students,
    s1, s2, s3, s4, s5,
    subjects,
    fac002: fac[0],
    hodUserId: hod[0].id,
    auditIds,
    runId: RUN_ID,
  };
}

await fixtureSetup();
const tokens = {
  hod: (await login('hod', HOD_PASSWORD))!,
  fac: (await login('fac001', FAC_PASSWORD))!,
  tg: (await login('fac002', FAC_PASSWORD))!,
  student: (await login('23aid001', STU_PASSWORD))!,
};

// ------------------------------------------------------------------- tests ---
check('Fixtures: HOD/faculty/TG/student logins, 151 students, 2 sections, 8 subjects', async () => {
  for (const [name, token] of Object.entries(tokens)) {
    if (!token) return `${name} login failed`;
  }
  const [{ n }] = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM students WHERE session_id=$1 AND status='ACTIVE'`, [C.sessionId]
  );
  if (Number(n) !== 151) return `expected 151 students, got ${n}`;
  if (C.subjects.length !== 8) return `expected 8 subjects, got ${C.subjects.length}`;
  if (C.students.length !== 5) return `expected 5 fixture students, got ${C.students.length}`;
  return true;
});

check('Security: reports and audit are HOD-only; faculty, TG, student and anonymous are denied', async () => {
  const paths = [
    '/api/reports/overview',
    '/api/reports/students',
    '/api/reports/sections',
    '/api/reports/subjects',
    '/api/reports/export/students.csv',
    '/api/audit/logs',
    '/api/audit/approval-actions',
  ];
  for (const path of paths) {
    for (const [name, token] of [['faculty', tokens.fac], ['TG', tokens.tg], ['student', tokens.student]] as const) {
      const r = await apiGet(token, path);
      if (r.status !== 403) return `${path} ${name}: expected 403, got ${r.status}`;
    }
    const anon = await apiGet(null, path);
    if (anon.status !== 401) return `${path} anonymous: expected 401, got ${anon.status}`;
  }
  return true;
});

check('Overview: department totals and derived status counts are exact', async () => {
  const r = await apiGet(tokens.hod, '/api/reports/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;
  const s = r.body.summary;
  const expected: Record<string, number> = {
    total: 151,
    cleared: 1,
    rejected: 1,
    returned: 1,
    blocked: 1,
    in_progress: 1,
    not_started: 146,
    hod_pending: 148,
    fees_cleared: 2,
    fees_pending: 1,
    fees_unknown: 148,
    outstanding_students: 2,
    total_dues: 850,
    tg_complete: 3,
    tg_partial: 1,
    tg_missing: 147,
    subject_rows: 1208,
    subject_cleared: 28,
    subject_pending: 1180,
    subject_returned: 2,
    subject_blocked: 1,
    subject_stale: 2,
    eligible: 27,
    not_eligible: 3,
    eligibility_pending: 1178,
    not_evaluated: 0,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (Number(s[key]) !== value) return `${key}: expected ${value}, got ${s[key]}`;
  }
  if (Number(s.clearance_rate) !== 0.66) return `clearance_rate ${s.clearance_rate}`;
  if (Number(s.subject_clearance_rate) !== 2.32) return `subject_clearance_rate ${s.subject_clearance_rate}`;
  if (r.body.session.id !== C.sessionId) return 'session mismatch';
  return true;
});

check('Overview: stage distributions cover all real workflow stages', async () => {
  const r = await apiGet(tokens.hod, '/api/reports/overview');
  if (r.status !== 200) return `overview ${r.status}`;
  const dist = r.body.stage_distribution;

  const expectedSubject: Record<string, number> = {
    NOT_STARTED: 0, DATA_PENDING: 1177, DATA_AVAILABLE: 0, PENDING_VERIFICATION: 0,
    VERIFIED: 20, RETURNED_FOR_CORRECTION: 2, FORWARDED: 8, BLOCKED: 1,
  };
  for (const [key, value] of Object.entries(expectedSubject)) {
    if (Number(dist.subject[key]) !== value) return `subject ${key}: expected ${value}, got ${dist.subject[key]}`;
  }

  const expectedTg: Record<string, number> = {
    NOT_STARTED: 148, PENDING_VERIFICATION: 0, VERIFIED: 1,
    RETURNED_FOR_CORRECTION: 0, FORWARDED: 1, BLOCKED: 1,
  };
  for (const [key, value] of Object.entries(expectedTg)) {
    if (Number(dist.tg[key]) !== value) return `TG ${key}: expected ${value}, got ${dist.tg[key]}`;
  }

  const expectedHod: Record<string, number> = {
    PENDING: 148, APPROVED: 1, REJECTED: 1, RETURNED_FOR_CORRECTION: 1,
    BLOCKED: 0, FORM_FORWARDED: 0, CERTIFICATE_ISSUED: 0,
  };
  for (const [key, value] of Object.entries(expectedHod)) {
    if (Number(dist.hod[key]) !== value) return `HOD ${key}: expected ${value}, got ${dist.hod[key]}`;
  }

  const expectedDerived: Record<string, number> = {
    CLEARED: 1, REJECTED: 1, RETURNED_FOR_CORRECTION: 1,
    BLOCKED: 1, IN_PROGRESS: 1, NOT_STARTED: 146,
  };
  for (const [key, value] of Object.entries(expectedDerived)) {
    if (Number(dist.derived[key]) !== value) return `derived ${key}: expected ${value}, got ${dist.derived[key]}`;
  }
  return true;
});

check('Sections: section A and B aggregates match the fixture exactly', async () => {
  const r = await apiGet(tokens.hod, '/api/reports/sections');
  if (r.status !== 200) return `sections ${r.status}`;
  if (r.body.sections.length !== 2) return `expected 2 sections, got ${r.body.sections.length}`;
  const a = r.body.sections.find((s: any) => s.section_id === C.sectionAId);
  const b = r.body.sections.find((s: any) => s.section_id === C.sectionBId);
  if (!a || !b) return 'section A/B missing';

  const expectedA: Record<string, number> = {
    students: 76, cleared: 1, rejected: 1, returned: 1, blocked: 1, hod_pending: 73,
    in_progress: 1, not_started: 71, outstanding_students: 2, total_dues: 850,
    fees_cleared: 2, subject_rows: 608, subject_cleared: 28, subject_stale: 2,
  };
  for (const [key, value] of Object.entries(expectedA)) {
    if (Number(a[key]) !== value) return `A ${key}: expected ${value}, got ${a[key]}`;
  }
  if (Number(a.clearance_rate) !== 1.32) return `A clearance_rate ${a.clearance_rate}`;
  if (Number(a.subject_clearance_rate) !== 4.61) return `A subject rate ${a.subject_clearance_rate}`;

  const expectedB: Record<string, number> = {
    students: 75, cleared: 0, rejected: 0, returned: 0, blocked: 0, hod_pending: 75,
    in_progress: 0, not_started: 75, outstanding_students: 0, total_dues: 0,
    fees_cleared: 0, subject_rows: 600, subject_cleared: 0, subject_stale: 0,
  };
  for (const [key, value] of Object.entries(expectedB)) {
    if (Number(b[key]) !== value) return `B ${key}: expected ${value}, got ${b[key]}`;
  }
  return true;
});

check('Subjects: 16 subject×section rows with exact clearance and eligibility counts', async () => {
  const r = await apiGet(tokens.hod, '/api/reports/subjects');
  if (r.status !== 200) return `subjects ${r.status}`;
  if (r.body.subjects.length !== 16) return `expected 16 subject rows, got ${r.body.subjects.length}`;

  const bcs301a = r.body.subjects.find((s: any) => s.subject_code === 'BCS301' && s.section_id === C.sectionAId);
  if (!bcs301a) return 'BCS301-A missing';
  const expected = {
    students: 76, rows: 76, not_started: 0, pending: 72, cleared: 4,
    verified: 3, forwarded: 1, returned: 0, blocked: 0, stale: 0,
    eligible: 4, not_eligible: 0, eligibility_pending: 72,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (Number(bcs301a[key]) !== value) return `BCS301-A ${key}: expected ${value}, got ${bcs301a[key]}`;
  }
  if (Number(bcs301a.completion_pct) !== 5.26) return `BCS301-A completion ${bcs301a.completion_pct}`;
  const fac001 = await q<{ full_name: string }>(
    `SELECT u.full_name FROM faculty_profiles fp JOIN users u ON u.id=fp.user_id WHERE fp.employee_id='FAC001'`
  );
  if (!bcs301a.faculty_names || !bcs301a.faculty_names.includes(fac001[0].full_name)) {
    return `BCS301-A faculty names ${bcs301a.faculty_names}`;
  }

  const bcs304a = r.body.subjects.find((s: any) => s.subject_code === 'BCS304' && s.section_id === C.sectionAId);
  if (!bcs304a) return 'BCS304-A missing';
  if (Number(bcs304a.returned) !== 1 || Number(bcs304a.stale) !== 1) {
    return `BCS304-A returned/stale: ${bcs304a.returned}/${bcs304a.stale}`;
  }
  if (Number(bcs304a.not_eligible) !== 1) return `BCS304-A not eligible ${bcs304a.not_eligible}`;

  const bcs301b = r.body.subjects.find((s: any) => s.subject_code === 'BCS301' && s.section_id === C.sectionBId);
  if (!bcs301b) return 'BCS301-B missing';
  if (Number(bcs301b.students) !== 75 || Number(bcs301b.pending) !== 75) {
    return `BCS301-B expected 75 students pending, got ${bcs301b.students}/${bcs301b.pending}`;
  }
  return true;
});

check('Students: unfiltered pagination returns 151 rows in 7 pages of 25', async () => {
  const r = await apiGet(tokens.hod, '/api/reports/students');
  if (r.status !== 200) return `students ${r.status}`;
  if (r.body.students.length !== 25) return `expected 25 page rows, got ${r.body.students.length}`;
  if (r.body.pagination.total !== 151) return `total ${r.body.pagination.total}`;
  if (r.body.pagination.pages !== 7) return `pages ${r.body.pagination.pages}`;
  if (r.body.summary.total !== 151) return `summary total ${r.body.summary.total}`;
  if (r.body.students[0].enrollment_number !== '23AID001') return `first row ${r.body.students[0].enrollment_number}`;
  return true;
});

check('Students: section, HOD stage, data, dues, stale, search and page filters are exact', async () => {
  const cases: Array<[string, number, string]> = [
    ['?q=23AID001', 1, 'cleared'],
    ['?hodStage=APPROVED', 1, 'approved'],
    ['?hodStage=RETURNED_FOR_CORRECTION', 1, 'returned'],
    ['?data=PARTIAL', 1, 'partial'],
    ['?dues=OUTSTANDING', 2, 'outstanding'],
    ['?stale=true', 2, 'stale'],
    [`?sectionId=${C.sectionAId}&limit=10&page=1`, 10, 'section page 1'],
  ];
  for (const [qs, expected, label] of cases) {
    const r = await apiGet(tokens.hod, `/api/reports/students${qs}`);
    if (r.status !== 200) return `${label}: ${r.status} ${JSON.stringify(r.body)}`;
    const actual = qs.includes('limit=10') ? r.body.students.length : r.body.pagination.total;
    if (Number(actual) !== expected) return `${label}: expected ${expected}, got ${actual}`;
  }

  const page2 = await apiGet(tokens.hod, '/api/reports/students?page=2&limit=10');
  if (page2.body.pagination.page !== 2) return `page ${page2.body.pagination.page}`;
  if (page2.body.students.length !== 10) return `page 2 rows ${page2.body.students.length}`;

  const aOnly = await apiGet(tokens.hod, `/api/reports/students?sectionId=${C.sectionAId}`);
  if (aOnly.body.pagination.total !== 76) return `section A total ${aOnly.body.pagination.total}`;

  const search = await apiGet(tokens.hod, '/api/reports/students?q=23aid005');
  if (search.body.pagination.total !== 1 || search.body.students[0].derived_status !== 'BLOCKED') {
    return `search row ${JSON.stringify(search.body.students[0])}`;
  }
  return true;
});

check('CSV export: authenticated download reflects the same filters and escapes safely', async () => {
  const r = await apiGetBytes(tokens.hod, '/api/reports/export/students.csv?q=23AID001');
  if (r.status !== 200) {
    return `csv ${r.status}: ${new TextDecoder().decode(r.bytes).slice(0, 200)}`;
  }
  const disposition = r.headers.get('content-disposition') ?? '';
  if (!disposition.includes('attachment') || !disposition.includes('.csv')) return `disposition ${disposition}`;
  if (r.bytes.length < 3 || r.bytes[0] !== 0xef || r.bytes[1] !== 0xbb || r.bytes[2] !== 0xbf) {
    return `UTF-8 BOM missing (first bytes ${Array.from(r.bytes.slice(0, 3)).join(',')})`;
  }
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(r.bytes);
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (lines.length !== 2) return `expected header + 1 row, got ${lines.length}`;
  if (!lines[0].startsWith('Enrollment,Student')) return `header ${lines[0].slice(0, 60)}`;
  if (!lines[1].startsWith('23AID001,')) return `row ${lines[1].slice(0, 60)}`;
  if (!lines[1].includes('CLEARED') || !lines[1].includes('APPROVED')) return 'derived/HOD status missing from CSV';

  const outstanding = await apiGetBytes(tokens.hod, '/api/reports/export/students.csv?dues=OUTSTANDING');
  if (outstanding.status !== 200) return `outstanding csv ${outstanding.status}`;
  const outText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(outstanding.bytes);
  const outLines = outText.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (outLines.length !== 3) return `expected header + 2 outstanding rows, got ${outLines.length}`;
  return true;
});

check('Reports validation: malformed filters and pagination are rejected', async () => {
  const badSection = await apiGet(tokens.hod, '/api/reports/students?sectionId=not-a-uuid');
  if (badSection.status !== 400 || badSection.body.code !== 'INVALID_FILTER') {
    return `bad section: ${badSection.status} ${JSON.stringify(badSection.body)}`;
  }
  for (const qs of ['?page=0', '?limit=0', '?limit=101', '?page=x']) {
    const r = await apiGet(tokens.hod, `/api/reports/students${qs}`);
    if (r.status !== 400 || r.body.code !== 'INVALID_PAGINATION') {
      return `${qs}: ${r.status} ${JSON.stringify(r.body)}`;
    }
  }
  const badCsv = await apiGet(tokens.hod, '/api/reports/export/students.csv?sectionId=nope');
  if (badCsv.status !== 400) return `bad csv filter ${badCsv.status}`;
  return true;
});

check('Audit logs: RUN_ID filter returns exactly the three synthetic entries', async () => {
  const r = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}`);
  if (r.status !== 200) return `logs ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.logs.length !== 3) return `expected 3 logs, got ${r.body.logs.length}`;
  if (r.body.pagination.total !== 3 || r.body.pagination.pages !== 1) {
    return `pagination ${JSON.stringify(r.body.pagination)}`;
  }
  const actions = r.body.logs.map((l: any) => l.action).sort();
  if (!actions.includes('PHASE9_AUDIT_0') || !actions.includes('PHASE9_AUDIT_2')) {
    return `actions ${actions.join(',')}`;
  }
  if (r.body.logs.some((l: any) => !l.actor_name)) return 'actor name missing';
  if (r.body.logs.some((l: any) => l.has_changes !== true)) return 'has_changes missing';
  if (!r.body.facets.actions.includes('PHASE9_AUDIT_1')) return 'facet action missing';
  if (!r.body.facets.entity_types.includes('phase9_test')) return 'facet entity type missing';
  if (!r.body.facets.actor_roles.includes('HOD')) return 'facet actor role missing';
  return true;
});

check('Audit logs: action/entity/role/date filters and pagination operate on real rows', async () => {
  const byAction = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}&action=PHASE9_AUDIT_0`);
  if (byAction.body.pagination.total !== 1) return `action filter ${byAction.body.pagination.total}`;

  const byEntity = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}&entityType=phase9_test`);
  if (byEntity.body.pagination.total !== 3) return `entity filter ${byEntity.body.pagination.total}`;

  const byRole = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}&actorRole=HOD`);
  if (byRole.body.pagination.total !== 3) return `role filter ${byRole.body.pagination.total}`;

  const today = await apiGet(
    tokens.hod,
    `/api/audit/logs?q=${C.runId}&from=${shiftDay(-1)}&to=${shiftDay(1)}`
  );
  if (today.body.pagination.total !== 3) return `today filter ${today.body.pagination.total}`;

  const future = await apiGet(tokens.hod, '/api/audit/logs?from=2099-01-01&to=2099-01-02');
  if (future.body.pagination.total !== 0) return `future filter ${future.body.pagination.total}`;

  const page1 = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}&limit=2&page=1`);
  const page2 = await apiGet(tokens.hod, `/api/audit/logs?q=${C.runId}&limit=2&page=2`);
  if (page1.body.logs.length !== 2 || page2.body.logs.length !== 1) {
    return `page sizes ${page1.body.logs.length}/${page2.body.logs.length}`;
  }
  if (page1.body.pagination.pages !== 2) return `pages ${page1.body.pagination.pages}`;
  return true;
});

check('Audit detail: full old/new values are returned by id', async () => {
  const id = C.auditIds[0];
  const r = await apiGet(tokens.hod, `/api/audit/logs/${id}`);
  if (r.status !== 200) return `detail ${r.status}: ${JSON.stringify(r.body)}`;
  const log = r.body.log;
  if (log.id !== id) return 'id mismatch';
  if (log.action !== 'PHASE9_AUDIT_0') return `action ${log.action}`;
  if (Number(log.old_value?.index) !== 0) return `old value ${JSON.stringify(log.old_value)}`;
  if (log.new_value?.state !== 'recorded') return `new value ${JSON.stringify(log.new_value)}`;
  if (log.entity_id !== C.runId) return `entity id ${log.entity_id}`;
  return true;
});

check('Audit validation: bad dates, ids and unknown entries are handled honestly', async () => {
  const badDate = await apiGet(tokens.hod, '/api/audit/logs?from=not-a-date');
  if (badDate.status !== 400 || badDate.body.code !== 'INVALID_DATE') {
    return `bad date: ${badDate.status} ${JSON.stringify(badDate.body)}`;
  }
  const badRange = await apiGet(tokens.hod, '/api/audit/logs?from=2026-12-31&to=2026-01-01');
  if (badRange.status !== 400 || badRange.body.code !== 'INVALID_DATE_RANGE') {
    return `bad range: ${badRange.status} ${JSON.stringify(badRange.body)}`;
  }
  const badId = await apiGet(tokens.hod, '/api/audit/logs/not-a-uuid');
  if (badId.status !== 400) return `bad id ${badId.status}`;
  const unknown = await apiGet(tokens.hod, `/api/audit/logs/${crypto.randomUUID()}`);
  if (unknown.status !== 404) return `unknown id ${unknown.status}`;
  return true;
});

check('Approval ledger: RUN_ID filter, roles, record types and pagination are exact', async () => {
  const all = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}`);
  if (all.status !== 200) return `ledger ${all.status}: ${JSON.stringify(all.body)}`;
  if (all.body.actions.length !== 5) return `expected 5 actions, got ${all.body.actions.length}`;
  if (all.body.pagination.total !== 5) return `total ${all.body.pagination.total}`;

  const tg = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}&actorRole=TG`);
  if (tg.body.pagination.total !== 3) return `TG filter ${tg.body.pagination.total}`;

  const approve = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}&action=APPROVE`);
  if (approve.body.pagination.total !== 1) return `APPROVE filter ${approve.body.pagination.total}`;

  const hod = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}&recordType=HOD`);
  if (hod.body.pagination.total !== 2) return `HOD record filter ${hod.body.pagination.total}`;

  const student = await apiGet(tokens.hod, `/api/audit/approval-actions?studentId=${C.s1.id}`);
  if (student.body.pagination.total < 3) return `student filter ${student.body.pagination.total}`;

  const page1 = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}&limit=2&page=1`);
  const page2 = await apiGet(tokens.hod, `/api/audit/approval-actions?q=${C.runId}&limit=2&page=3`);
  if (page1.body.actions.length !== 2 || page2.body.actions.length !== 1) {
    return `page sizes ${page1.body.actions.length}/${page2.body.actions.length}`;
  }
  if (!page1.body.facets.actions.includes('FORWARD')) return 'ledger action facet missing';
  if (!page1.body.facets.record_types.includes('HOD')) return 'ledger record facet missing';

  const first = all.body.actions[0];
  if (!first.actor_name || !first.student_name || !first.enrollment_number) {
    return `joined names missing ${JSON.stringify(first)}`;
  }
  return true;
});

check('Approval ledger validation: bad action, record type, role and student id are rejected', async () => {
  const cases: Array<[string, string]> = [
    ['?action=NOPE', 'INVALID_ACTION'],
    ['?recordType=NOPE', 'INVALID_RECORD_TYPE'],
    ['?actorRole=NOPE', 'INVALID_ROLE'],
    ['?studentId=nope', 'INVALID_STUDENT'],
    ['?page=0', 'INVALID_PAGINATION'],
  ];
  for (const [qs, code] of cases) {
    const r = await apiGet(tokens.hod, `/api/audit/approval-actions${qs}`);
    if (r.status !== 400 || r.body.code !== code) {
      return `${qs}: ${r.status} ${JSON.stringify(r.body)}`;
    }
  }
  const badDate = await apiGet(tokens.hod, '/api/audit/approval-actions?to=31-12-2026');
  if (badDate.status !== 400 || badDate.body.code !== 'INVALID_DATE') {
    return `bad date: ${badDate.status} ${JSON.stringify(badDate.body)}`;
  }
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
