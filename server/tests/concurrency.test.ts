/**
 * Phase 11 integration tests — concurrent duplicate workflow actions.
 *
 * Real HTTP server + real Postgres. Three students are reset to deterministic
 * pre-transition states, then the exact same transition is submitted twice at
 * the same time. The row locks in clearance.routes.ts must let exactly one
 * request commit; the second must fail with the documented 409, and neither the
 * ledger, subject rows, notifications nor audit may be duplicated.
 *
 *   S1 23AID001 — TG FORWARDED + HOD PENDING → duplicate HOD APPROVE.
 *   S2 23AID002 — TG VERIFIED   + HOD PENDING → duplicate TG FORWARD.
 *   S3 23AID003 — no BCS301 row              → duplicate faculty VERIFY.
 */
import http from 'http';
import { AddressInfo } from 'net';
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

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

async function login(identifier: string, password: string): Promise<string | null> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json().catch(() => null);
  return body?.token ?? null;
}

async function apiPost(
  token: string | null,
  path: string,
  payload?: unknown
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

interface StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  user_id: string;
  section_id: string;
  semester_id: string;
}
interface SubjectRow { id: string; code: string; name: string }
interface FacultyRow { employee_id: string; faculty_id: string; user_id: string }

interface Ctx {
  sessionId: string;
  sectionAId: string;
  s1: StudentRow;
  s2: StudentRow;
  s3: StudentRow;
  bcs301: SubjectRow;
  fac001: FacultyRow;
  fac002: FacultyRow;
  fac007: FacultyRow;
  hodUserId: string;
  s1HodApprovalId: string;
  s2TgClearanceId: string;
  s2SubjectIds: string[];
}
let C: Ctx;

async function resetStudentWorkflow(
  student: StudentRow,
  opts: {
    tgStage: string;
    hodStage: string;
    subjectStage?: string;
    completeTg?: boolean;
    verifiedSubjects?: boolean;
  }
): Promise<{ hodApprovalId: string; tgClearanceId: string; subjectIds: string[] }> {
  await q(`DELETE FROM subject_clearances WHERE student_id=$1`, [student.id]);
  await q(`DELETE FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM tg_student_records WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM approval_actions WHERE student_id=$1`, [student.id]);
  await q(`DELETE FROM eligibility_results WHERE student_id=$1`, [student.id]);

  const tg = await q<{ id: string }>(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id`,
    [student.id, C.sessionId, opts.tgStage]
  );
  const hod = await q<{ id: string }>(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id`,
    [student.id, C.sessionId, opts.hodStage]
  );

  if (opts.completeTg) {
    await q(
      `INSERT INTO tg_student_records
         (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
          fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 100, 85, 85.00, TRUE, 0, 0, 0, 0, 'concurrency fixture', now())`,
      [student.id, C.sessionId]
    );
  }

  let subjectIds: string[] = [];
  if (opts.verifiedSubjects) {
    const rows = await q<{ subject_id: string }>(
      `INSERT INTO subject_clearances
         (id, student_id, subject_id, section_id, faculty_stage, updated_at)
       SELECT gen_random_uuid(), $1, s.id, $2, $3, now()
         FROM subjects s
        WHERE s.session_id = $4 AND s.status='ACTIVE' AND s.semester_id = $5
       RETURNING subject_id`,
      [student.id, student.section_id, opts.subjectStage ?? 'VERIFIED', C.sessionId, student.semester_id]
    );
    subjectIds = rows.map((r) => r.subject_id);
  }

  return { hodApprovalId: hod[0].id, tgClearanceId: tg[0].id, subjectIds };
}

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE username IN ('fac001','fac002','fac005','fac007')`,
    [facHash]
  );
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]
  );

  const session = await q<{ id: string }>(
    `SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  if (session.length === 0) throw new Error('fixture: no active academic session');
  const sessionId = session[0].id;

  const sectionA = await q<{ id: string }>(
    `SELECT id FROM sections WHERE session_id=$1 AND is_active AND name='A' LIMIT 1`, [sessionId]
  );
  if (sectionA.length === 0) throw new Error('fixture: section A missing');

  const students = await q<StudentRow>(
    `SELECT st.id, st.enrollment_number, st.full_name, st.user_id, st.section_id, st.semester_id
       FROM students st
      WHERE st.enrollment_number = ANY($1::text[]) AND st.status='ACTIVE'
      ORDER BY st.enrollment_number`,
    [['23AID001', '23AID002', '23AID003']]
  );
  if (students.length !== 3) throw new Error(`fixture: expected 3 students, got ${students.length}`);
  const [s1, s2, s3] = students;

  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE id = ANY($2::uuid[])`,
    [bcrypt.hashSync(STU_PASSWORD, 10), students.map((s) => s.user_id)]
  );

  const subjects = await q<SubjectRow>(
    `SELECT id, code, name FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' AND semester_id=$2
      ORDER BY code`,
    [sessionId, s1.semester_id]
  );
  if (subjects.length !== 8) throw new Error(`fixture: expected 8 subjects, got ${subjects.length}`);
  const bcs301 = subjects.find((s) => s.code === 'BCS301');
  if (!bcs301) throw new Error('fixture: BCS301 missing');

  const faculty = await q<FacultyRow>(
    `SELECT fp.employee_id, fp.id AS faculty_id, fp.user_id
       FROM faculty_profiles fp
      WHERE fp.employee_id IN ('FAC001','FAC002','FAC007')`
  );
  const byEmp = Object.fromEntries(faculty.map((f) => [f.employee_id, f]));
  if (!byEmp.FAC001 || !byEmp.FAC002 || !byEmp.FAC007) throw new Error('fixture: faculty missing');
  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (hod.length === 0) throw new Error('fixture: hod missing');

  C = {
    sessionId,
    sectionAId: sectionA[0].id,
    s1, s2, s3,
    bcs301,
    fac001: byEmp.FAC001,
    fac002: byEmp.FAC002,
    fac007: byEmp.FAC007,
    hodUserId: hod[0].id,
    s1HodApprovalId: '',
    s2TgClearanceId: '',
    s2SubjectIds: [],
  };

  await q(
    `DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`,
    [[s1.user_id, s2.user_id, s3.user_id, C.fac001.user_id, C.fac002.user_id, C.fac007.user_id, C.hodUserId]]
  );

  // S1: everything cleared, case forwarded — duplicate HOD approval race.
  const r1 = await resetStudentWorkflow(s1, {
    tgStage: 'FORWARDED', hodStage: 'PENDING',
    subjectStage: 'FORWARDED', completeTg: true, verifiedSubjects: true,
  });
  C.s1HodApprovalId = r1.hodApprovalId;

  // S2: TG verified, subjects verified — duplicate TG forward race.
  const r2 = await resetStudentWorkflow(s2, {
    tgStage: 'VERIFIED', hodStage: 'PENDING',
    subjectStage: 'VERIFIED', completeTg: true, verifiedSubjects: true,
  });
  C.s2TgClearanceId = r2.tgClearanceId;
  C.s2SubjectIds = r2.subjectIds;

  // S3: no subject clearance rows — duplicate faculty verify race.
  await resetStudentWorkflow(s3, { tgStage: 'NOT_STARTED', hodStage: 'PENDING' });
}

await fixtureSetup();

const tokens = {
  hod: (await login('hod', HOD_PASSWORD))!,
  fac001: (await login('fac001', FAC_PASSWORD))!,
  fac002: (await login('fac002', FAC_PASSWORD))!,
};
if (!tokens.hod || !tokens.fac001 || !tokens.fac002) throw new Error('fixture: login failed');

async function countNotifications(studentId: string, userId: string, kind: string): Promise<number> {
  const rows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM notifications
      WHERE user_id=$1 AND kind=$2 AND entity_ref->>'student_id'=$3`,
    [userId, kind, studentId]
  );
  return Number(rows[0]?.n ?? 0);
}

async function countAudit(action: string, entityId: string): Promise<number> {
  const rows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_logs WHERE action=$1 AND entity_id=$2`,
    [action, entityId]
  );
  return Number(rows[0]?.n ?? 0);
}

const subjectVerify = (studentId: string) =>
  apiPost(tokens.fac001, `/api/clearance/subjects/${C.bcs301.id}/students/${studentId}/action`, {
    action: 'VERIFY', sectionId: C.sectionAId,
  });

const tgForward = (studentId: string) =>
  apiPost(tokens.fac002, `/api/clearance/tg/students/${studentId}/action`, { action: 'FORWARD' });

const hodApprove = (studentId: string) =>
  apiPost(tokens.hod, `/api/clearance/hod/students/${studentId}/action`, { action: 'APPROVE' });

// ------------------------------------------------------------------- tests ---
check('Fixtures: three students reset to deterministic pre-transition states, inboxes cleared', async () => {
  const hod = await q<{ hod_stage: string }>(
    `SELECT hod_stage FROM hod_approvals WHERE id=$1`, [C.s1HodApprovalId]
  );
  if (hod[0]?.hod_stage !== 'PENDING') return `S1 HOD stage ${hod[0]?.hod_stage}`;

  const s1Tg = await q<{ tg_stage: string }>(
    `SELECT tg_stage FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [C.s1.id, C.sessionId]
  );
  if (s1Tg[0]?.tg_stage !== 'FORWARDED') return `S1 TG stage ${s1Tg[0]?.tg_stage}`;

  const s1Subjects = await q<{ n: number; bad: number }>(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE faculty_stage <> 'FORWARDED')::int AS bad
       FROM subject_clearances WHERE student_id=$1`, [C.s1.id]
  );
  if (Number(s1Subjects[0].n) !== 8 || Number(s1Subjects[0].bad) !== 0) return 'S1 subjects not all FORWARDED';

  const s2Tg = await q<{ tg_stage: string }>(
    `SELECT tg_stage FROM tg_clearances WHERE id=$1`, [C.s2TgClearanceId]
  );
  if (s2Tg[0]?.tg_stage !== 'VERIFIED') return `S2 TG stage ${s2Tg[0]?.tg_stage}`;
  if (C.s2SubjectIds.length !== 8) return `S2 subjects ${C.s2SubjectIds.length}`;

  const s3Rows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM subject_clearances WHERE student_id=$1`, [C.s3.id]
  );
  if (Number(s3Rows[0].n) !== 0) return `S3 has ${s3Rows[0].n} subject rows before the race`;

  for (const userId of [C.s1.user_id, C.fac001.user_id, C.fac002.user_id, C.fac007.user_id, C.hodUserId]) {
    const n = await countNotifications(C.s1.id, userId, 'APPROVED');
    if (n !== 0) return `stale S1 APPROVED notification for ${userId}`;
  }
  return true;
});

check('Concurrency: duplicate HOD APPROVE — one 200, one 409, one ledger row and one notification set', async () => {
  const auditBefore = await countAudit('HOD_APPROVAL_APPROVE', C.s1HodApprovalId);

  const results = await Promise.all([hodApprove(C.s1.id), hodApprove(C.s1.id)]);
  const statuses = results.map((r) => r.status).sort((a, b) => a - b);
  if (statuses[0] !== 200 || statuses[1] !== 409) {
    return `statuses ${JSON.stringify(results.map((r) => [r.status, r.body?.code]))}`;
  }
  const loser = results.find((r) => r.status === 409)!;
  if (loser.body?.code !== 'HOD_DECISION_LOCKED') {
    return `loser code ${loser.body?.code} (${loser.body?.error})`;
  }
  const winner = results.find((r) => r.status === 200)!;
  if (winner.body?.exit_stage !== 'APPROVED') return `winner exit ${winner.body?.exit_stage}`;

  const hod = await q<{ hod_stage: string; decided_by: string | null; decided_at: string | null }>(
    `SELECT hod_stage, decided_by, decided_at FROM hod_approvals WHERE id=$1`, [C.s1HodApprovalId]
  );
  if (hod[0]?.hod_stage !== 'APPROVED') return `stored HOD stage ${hod[0]?.hod_stage}`;
  if (hod[0]?.decided_by !== C.hodUserId) return `decided_by ${hod[0]?.decided_by}`;
  if (!hod[0]?.decided_at) return 'decided_at not set';

  const actions = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM approval_actions
      WHERE student_id=$1 AND record_type='HOD' AND action='APPROVE'`, [C.s1.id]
  );
  if (Number(actions[0].n) !== 1) return `HOD APPROVE ledger rows ${actions[0].n}`;

  const auditAfter = await countAudit('HOD_APPROVAL_APPROVE', C.s1HodApprovalId);
  if (auditAfter - auditBefore !== 1) return `audit delta ${auditAfter - auditBefore}`;

  const studentNotifs = await countNotifications(C.s1.id, C.s1.user_id, 'APPROVED');
  if (studentNotifs !== 1) return `student APPROVED notifications ${studentNotifs}`;
  for (const [label, userId] of [['FAC002', C.fac002.user_id], ['FAC007', C.fac007.user_id]] as const) {
    const n = await countNotifications(C.s1.id, userId, 'APPROVED');
    if (n !== 1) return `${label} APPROVED notifications ${n}`;
  }
  const actorNotifs = await countNotifications(C.s1.id, C.hodUserId, 'APPROVED');
  if (actorNotifs !== 0) return `HOD actor received ${actorNotifs} APPROVED notifications`;
  return true;
});

check('Concurrency: duplicate TG FORWARD — one 200, one 409 and subjects forwarded exactly once', async () => {
  const auditBefore = await countAudit('TG_CLEARANCE_FORWARD', C.s2TgClearanceId);

  const results = await Promise.all([tgForward(C.s2.id), tgForward(C.s2.id)]);
  const statuses = results.map((r) => r.status).sort((a, b) => a - b);
  if (statuses[0] !== 200 || statuses[1] !== 409) {
    return `statuses ${JSON.stringify(results.map((r) => [r.status, r.body?.code]))}`;
  }
  const loser = results.find((r) => r.status === 409)!;
  if (loser.body?.code !== 'NOT_VERIFIED') return `loser code ${loser.body?.code} (${loser.body?.error})`;

  const tg = await q<{ tg_stage: string; stale_reason: string | null }>(
    `SELECT tg_stage, stale_reason FROM tg_clearances WHERE id=$1`, [C.s2TgClearanceId]
  );
  if (tg[0]?.tg_stage !== 'FORWARDED') return `stored TG stage ${tg[0]?.tg_stage}`;
  if (tg[0]?.stale_reason) return `TG stale reason ${tg[0].stale_reason}`;

  const subjects = await q<{ n: number; bad: number }>(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE faculty_stage <> 'FORWARDED')::int AS bad
       FROM subject_clearances WHERE student_id=$1`, [C.s2.id]
  );
  if (Number(subjects[0].n) !== 8 || Number(subjects[0].bad) !== 0) {
    return `subject rows ${subjects[0].n}, not forwarded ${subjects[0].bad}`;
  }

  const actions = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM approval_actions
      WHERE student_id=$1 AND record_type='TG' AND action='FORWARD'`, [C.s2.id]
  );
  if (Number(actions[0].n) !== 1) return `TG FORWARD ledger rows ${actions[0].n}`;

  const auditAfter = await countAudit('TG_CLEARANCE_FORWARD', C.s2TgClearanceId);
  if (auditAfter - auditBefore !== 1) return `audit delta ${auditAfter - auditBefore}`;

  const studentNotifs = await countNotifications(C.s2.id, C.s2.user_id, 'FORWARDED');
  if (studentNotifs !== 1) return `student FORWARDED notifications ${studentNotifs}`;
  const hodNotifs = await countNotifications(C.s2.id, C.hodUserId, 'ACTION_REQUIRED');
  if (hodNotifs !== 1) return `HOD ACTION_REQUIRED notifications ${hodNotifs}`;
  const actorNotifs = await countNotifications(C.s2.id, C.fac002.user_id, 'FORWARDED');
  if (actorNotifs !== 0) return `TG actor received ${actorNotifs} FORWARDED notifications`;
  return true;
});

check('Concurrency: duplicate faculty VERIFY — one 200, one 409, one ledger row and one notification', async () => {
  const results = await Promise.all([subjectVerify(C.s3.id), subjectVerify(C.s3.id)]);
  const statuses = results.map((r) => r.status).sort((a, b) => a - b);
  if (statuses[0] !== 200 || statuses[1] !== 409) {
    return `statuses ${JSON.stringify(results.map((r) => [r.status, r.body?.code]))}`;
  }
  const loser = results.find((r) => r.status === 409)!;
  if (loser.body?.code !== 'ALREADY_VERIFIED') {
    return `loser code ${loser.body?.code} (${loser.body?.error})`;
  }

  const rows = await q<{ id: string; faculty_stage: string; verified_by: string | null }>(
    `SELECT id, faculty_stage, verified_by FROM subject_clearances
      WHERE student_id=$1 AND subject_id=$2`, [C.s3.id, C.bcs301.id]
  );
  if (rows.length !== 1) return `BCS301 rows ${rows.length}`;
  if (rows[0].faculty_stage !== 'VERIFIED') return `faculty stage ${rows[0].faculty_stage}`;
  if (rows[0].verified_by !== C.fac001.user_id) return `verified_by ${rows[0].verified_by}`;

  const actions = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM approval_actions
      WHERE student_id=$1 AND record_type='SUBJECT' AND action='VERIFY'`, [C.s3.id]
  );
  if (Number(actions[0].n) !== 1) return `SUBJECT VERIFY ledger rows ${actions[0].n}`;

  const auditRows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_logs
      WHERE action='SUBJECT_CLEARANCE_VERIFIED' AND entity_id=$1`, [rows[0].id]
  );
  if (Number(auditRows[0].n) !== 1) return `subject verified audit rows ${auditRows[0].n}`;

  const studentNotifs = await countNotifications(C.s3.id, C.s3.user_id, 'VERIFIED');
  if (studentNotifs !== 1) return `student VERIFIED notifications ${studentNotifs}`;
  const actorNotifs = await countNotifications(C.s3.id, C.fac001.user_id, 'VERIFIED');
  if (actorNotifs !== 0) return `faculty actor received ${actorNotifs} VERIFIED notifications`;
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
