/**
 * Phase 4 integration tests — Faculty workspace APIs.
 * Real HTTP server + real Postgres data. Fixtures are isolated to FAC001's
 * BCS304 section B and rebuilt at the start of every run.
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
const STU_PASSWORD = 'student123';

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

async function apiPost(token: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// ---------------------------------------------------------------- fixtures ---
interface Ctx {
  subjectId: string;
  sectionId: string;
  subjectCode: string;
  students: Array<{ id: string; enrollment_number: string; full_name: string }>;
  facUserId: string;
}
let C: Ctx;
let tokens: { fac1: string; fac4: string; hod: string; student: string };
let studentIds: string[];

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  const hodHash = bcrypt.hashSync('hod123', 10);
  const stuHash = bcrypt.hashSync(STU_PASSWORD, 10);
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac004')`, [facHash]);
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`, [hodHash]);
  await db.query(
    `UPDATE users u SET password_hash=$1, must_change_password=false
       FROM students s WHERE s.user_id=u.id AND s.enrollment_number='23AID001'`,
    [stuHash]
  );

  const assignment = await q<{ subject_id: string; section_id: string; subject_code: string }>(
    `SELECT fsa.subject_id, fsa.section_id, s.code AS subject_code
       FROM faculty_subject_assignments fsa
       JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
       JOIN subjects s ON s.id = fsa.subject_id
      WHERE fp.employee_id = 'FAC001' AND s.code = 'BCS304'
      LIMIT 1`
  );
  if (assignment.length === 0) throw new Error('fixture assignment FAC001/BCS304 missing');
  const a = assignment[0];

  const students = await q<{ id: string; enrollment_number: string; full_name: string }>(
    `SELECT id, enrollment_number, full_name FROM students
      WHERE section_id = $1 AND status = 'ACTIVE' ORDER BY enrollment_number LIMIT 3`,
    [a.section_id]
  );
  if (students.length < 3) throw new Error('fixture needs 3 active students');

  studentIds = students.map((s) => s.id);
  const facUser = await q<{ id: string }>(
    `SELECT u.id FROM users u JOIN faculty_profiles fp ON fp.user_id = u.id WHERE fp.employee_id = 'FAC001'`
  );
  C = {
    subjectId: a.subject_id,
    sectionId: a.section_id,
    subjectCode: a.subject_code,
    students,
    facUserId: facUser[0].id,
  };

  // Clean slate for this subject, then seed three deterministic cases.
  await q(`DELETE FROM mst_records WHERE subject_id = $1`, [a.subject_id]);
  await q(`DELETE FROM assignment_records WHERE subject_id = $1`, [a.subject_id]);
  await q(`DELETE FROM student_subject_records WHERE subject_id = $1`, [a.subject_id]);
  await q(`DELETE FROM eligibility_results WHERE subject_id = $1`, [a.subject_id]);
  await q(`DELETE FROM subject_clearances WHERE subject_id = $1`, [a.subject_id]);

  // Student 1 — fully eligible (80% attendance, MST 20, 8/8 assignments)
  await q(
    `INSERT INTO student_subject_records (id, student_id, subject_id, attendance_total, attendance_present, attendance_pct, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, now())`,
    [students[0].id, a.subject_id]
  );
  await q(
    `INSERT INTO mst_records (id, student_id, subject_id, exam_name, marks_obtained, max_marks, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'MST1', 20, 25, now(), now())`,
    [students[0].id, a.subject_id]
  );
  for (let i = 1; i <= 8; i++) {
    await q(
      `INSERT INTO assignment_records (id, student_id, subject_id, assignment_name, marks_obtained, status, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'COMPLETED', now(), now())`,
      [students[0].id, a.subject_id, `A${i}`, 8]
    );
  }

  // Student 2 — not eligible (50%, MST 10, 2/8 assignments)
  await q(
    `INSERT INTO student_subject_records (id, student_id, subject_id, attendance_total, attendance_present, attendance_pct, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 50, 50.00, now())`,
    [students[1].id, a.subject_id]
  );
  await q(
    `INSERT INTO mst_records (id, student_id, subject_id, exam_name, marks_obtained, max_marks, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'MST1', 10, 25, now(), now())`,
    [students[1].id, a.subject_id]
  );
  for (let i = 1; i <= 2; i++) {
    await q(
      `INSERT INTO assignment_records (id, student_id, subject_id, assignment_name, marks_obtained, status, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'COMPLETED', now(), now())`,
      [students[1].id, a.subject_id, `A${i}`, 8]
    );
  }

  // Student 3 — no academic data yet (DATA_PENDING)
  await q(
    `INSERT INTO student_subject_records (id, student_id, subject_id, attendance_total, attendance_present, attendance_pct, updated_at)
     VALUES (gen_random_uuid(), $1, $2, NULL, NULL, NULL, now())`,
    [students[2].id, a.subject_id]
  );
}

await fixtureSetup();
tokens = {
  fac1: (await login('fac001', FAC_PASSWORD))!,
  fac4: (await login('fac004', FAC_PASSWORD))!,
  hod: (await login('hod', 'hod123'))!,
  student: (await login('23aid001', STU_PASSWORD))!,
};

// ------------------------------------------------------------------- tests ---
check('fixtures: tokens + assignment context resolved from live DB', async () => {
  if (!tokens.fac1 || !tokens.fac4 || !tokens.hod || !tokens.student) return 'one or more logins failed';
  return true;
});

check('Overview: faculty sees only own assignments with real aggregate counts', async () => {
  const ownDb = await q<{ n: string }>(
    `SELECT count(*)::text AS n FROM faculty_subject_assignments fsa
       JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
       JOIN subjects s ON s.id = fsa.subject_id
       JOIN academic_sessions sess ON sess.id = s.session_id AND sess.is_active
      WHERE fp.employee_id = 'FAC001'`
  );
  const own = await apiGet(tokens.fac1, '/api/faculty/overview');
  if (own.status !== 200) return `overview ${own.status}: ${JSON.stringify(own.body)}`;
  if (own.body.assignments.length !== Number(ownDb[0].n)) {
    return `expected ${ownDb[0].n} assignments, got ${own.body.assignments.length}`;
  }
  const bcs304 = own.body.assignments.find((a: any) => a.subject_code === 'BCS304');
  if (!bcs304) return 'BCS304 assignment missing from overview';
  if (Number(bcs304.student_count) !== 75) return `expected 75 students, got ${bcs304.student_count}`;
  if (Number(bcs304.evaluated_count) !== 0 || Number(bcs304.not_evaluated_count) !== 75) {
    return `unexpected evaluated split: ${bcs304.evaluated_count}/${bcs304.not_evaluated_count}`;
  }
  const totals = own.body.totals;
  if (totals.assignments !== own.body.assignments.length) return 'totals.assignment mismatch';
  if (totals.student_records !== own.body.assignments.reduce((n: number, a: any) => n + Number(a.student_count), 0)) {
    return 'totals.student_records mismatch';
  }
  return true;
});

check('Overview: HOD sees all department assignments (department-wide authority)', async () => {
  const dbCount = await q<{ n: string }>(
    `SELECT count(*)::text AS n FROM faculty_subject_assignments fsa
       JOIN subjects s ON s.id = fsa.subject_id
       JOIN academic_sessions sess ON sess.id = s.session_id AND sess.is_active`
  );
  const hod = await apiGet(tokens.hod, '/api/faculty/overview');
  if (hod.status !== 200) return `HOD overview ${hod.status}: ${JSON.stringify(hod.body)}`;
  if (hod.body.assignments.length !== Number(dbCount[0].n)) {
    return `expected ${dbCount[0].n} assignments, got ${hod.body.assignments.length}`;
  }
  return true;
});

check('Roster: returns all 75 active students before recalculation, all NOT_EVALUATED', async () => {
  const r = await apiGet(tokens.fac1, `/api/faculty/subjects/${C.subjectId}/students?sectionId=${C.sectionId}`);
  if (r.status !== 200) return `roster ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.students.length !== 75) return `expected 75 students, got ${r.body.students.length}`;
  if (r.body.summary.not_evaluated !== 75) return `expected all NOT_EVALUATED, got ${JSON.stringify(r.body.summary)}`;
  if (r.body.subject.subject_code !== 'BCS304') return 'subject context mismatch';
  return true;
});

check('Recalculation: real eligibility evaluation produces ELIGIBLE / NOT_ELIGIBLE / DATA_PENDING', async () => {
  const rec = await apiPost(tokens.fac1, `/api/faculty/subjects/${C.subjectId}/recalculate`, { sectionId: C.sectionId });
  if (rec.status !== 200) return `recalculate ${rec.status}: ${JSON.stringify(rec.body)}`;
  if (rec.body.recalculated !== 3) return `expected 3 evaluated students, got ${rec.body.recalculated}`;
  const s = rec.body.statuses;
  if (s.ELIGIBLE !== 1 || s.NOT_ELIGIBLE !== 1 || s.DATA_PENDING !== 1) {
    return `unexpected statuses: ${JSON.stringify(s)}`;
  }
  return true;
});

check('Roster: eligibility, deficiencies, MST and attendance reflect the central DB', async () => {
  const r = await apiGet(tokens.fac1, `/api/faculty/subjects/${C.subjectId}/students?sectionId=${C.sectionId}`);
  if (r.status !== 200) return `roster ${r.status}`;
  const s1 = r.body.students.find((s: any) => s.id === studentIds[0]);
  const s2 = r.body.students.find((s: any) => s.id === studentIds[1]);
  const s3 = r.body.students.find((s: any) => s.id === studentIds[2]);
  if (!s1 || !s2 || !s3) return 'seeded students missing from roster';
  if (s1.eligibility !== 'ELIGIBLE') return `student1 expected ELIGIBLE, got ${s1.eligibility}`;
  if (Number(s1.attendance_pct) !== 80) return `student1 attendance ${s1.attendance_pct}`;
  if (Number(s1.mst.MST1) !== 20) return `student1 MST1 ${s1.mst.MST1}`;
  if (s1.assignments_completed !== 8 || s1.assignments_total !== 8) return 'student1 assignments mismatch';
  if (s2.eligibility !== 'NOT_ELIGIBLE') return `student2 expected NOT_ELIGIBLE, got ${s2.eligibility}`;
  if (s2.deficiencies.length !== 3) return `student2 expected 3 deficiencies, got ${JSON.stringify(s2.deficiencies)}`;
  if (!s2.extra_work_required) return 'student2 should require extra work';
  if (s3.eligibility !== 'DATA_PENDING') return `student3 expected DATA_PENDING, got ${s3.eligibility}`;
  if (r.body.summary.eligible !== 1 || r.body.summary.not_eligible !== 1 || r.body.summary.data_pending !== 1) {
    return `summary mismatch: ${JSON.stringify(r.body.summary)}`;
  }
  return true;
});

check('Roster: status filter returns only matching students', async () => {
  const r = await apiGet(tokens.fac1, `/api/faculty/subjects/${C.subjectId}/students?sectionId=${C.sectionId}&status=NOT_ELIGIBLE`);
  if (r.status !== 200) return `filtered roster ${r.status}`;
  if (r.body.students.length !== 1) return `expected 1 filtered student, got ${r.body.students.length}`;
  if (r.body.students[0].id !== studentIds[1]) return 'wrong student in filtered result';
  return true;
});

check('Student detail: raw MST/assignment/attendance rows + eligibility snapshot', async () => {
  const d = await apiGet(tokens.fac1, `/api/faculty/students/${studentIds[0]}?subjectId=${C.subjectId}`);
  if (d.status !== 200) return `detail ${d.status}: ${JSON.stringify(d.body)}`;
  if (d.body.student.enrollment_number !== C.students[0].enrollment_number) return 'student mismatch';
  if (d.body.mst.length !== 1 || Number(d.body.mst[0].marks_obtained) !== 20) return 'MST rows mismatch';
  if (d.body.assignments.length !== 8) return `expected 8 assignments, got ${d.body.assignments.length}`;
  if (Number(d.body.attendance.effective_pct) !== 80) return 'attendance effective pct mismatch';
  if (d.body.eligibility.status !== 'ELIGIBLE') return `eligibility ${d.body.eligibility.status}`;
  return true;
});

check('Security: unassigned faculty denied roster, detail and recalculation', async () => {
  const roster = await apiGet(tokens.fac4, `/api/faculty/subjects/${C.subjectId}/students?sectionId=${C.sectionId}`);
  if (roster.status !== 403) return `roster expected 403, got ${roster.status}`;
  const detail = await apiGet(tokens.fac4, `/api/faculty/students/${studentIds[0]}?subjectId=${C.subjectId}`);
  if (detail.status !== 403) return `detail expected 403, got ${detail.status}`;
  const recalc = await apiPost(tokens.fac4, `/api/faculty/subjects/${C.subjectId}/recalculate`, { sectionId: C.sectionId });
  if (recalc.status !== 403) return `recalc expected 403, got ${recalc.status}`;
  return true;
});

check('Security: student token and unauthenticated requests are rejected', async () => {
  const asStudent = await apiGet(tokens.student, '/api/faculty/overview');
  if (asStudent.status !== 403) return `student expected 403, got ${asStudent.status}`;
  const anon = await fetch(`${baseUrl}/api/faculty/overview`);
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;
  return true;
});

check('Audit: manual recalculation is recorded against the real actor', async () => {
  const rows = await q(
    `SELECT actor_id, entity_id, new_value FROM audit_logs
      WHERE action = 'ELIGIBILITY_RECALCULATED' AND entity_id = $1
      ORDER BY created_at DESC LIMIT 1`,
    [C.subjectId]
  );
  if (rows.length === 0) return 'audit row missing';
  if (rows[0].actor_id !== C.facUserId) return 'wrong audit actor';
  const nv = typeof rows[0].new_value === 'string' ? JSON.parse(rows[0].new_value) : rows[0].new_value;
  if (Number(nv?.recalculated) !== 3) return `audit payload recalculated=${nv?.recalculated}`;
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
