/**
 * Phase 12 QA — role-abuse and authorization matrix.
 *
 * Real HTTP server + real Postgres. Every request goes through requireAuth and
 * the route's own guards; expectations are the documented 401/403 boundaries,
 * not mocked responses. The suite also proves that denied writes leave the
 * workflow, audit trail, accounts and settings untouched.
 *
 * Scope:
 *   - anonymous and malformed/forged token rejection (role claims are ignored)
 *   - read matrix across HOD / FACULTY / TG / STUDENT surfaces
 *   - fine-grained scope: faculty subject×section, TG section/explicit students
 *   - write guards: subject/tg/HOD actions, admin operations, Excel uploads
 *   - Excel import ownership (detail, mapping, history)
 *   - notification IDOR (a user cannot mark another user's notification read)
 *   - post-abuse integrity snapshot and response-hygiene checks
 *
 * Run: npm run test:security
 */
import http from 'http';
import crypto from 'crypto';
import { AddressInfo } from 'net';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db from '../db/db.js';
import { JWT_SECRET } from '../middleware/auth.js';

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

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

interface HttpResult { status: number; body: any; text: string; headers: Headers }
async function api(
  method: string,
  token: string | null,
  path: string,
  body?: unknown
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, text, headers: res.headers };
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

interface StudentRow {
  id: string;
  enrollment_number: string;
  full_name: string;
  user_id: string;
  section_id: string;
}
interface FacultyRow { employee_id: string; faculty_id: string; user_id: string }

interface Snapshot {
  subject_rows: number;
  tg_rows: number;
  hod_rows: number;
  action_rows: number;
  notifications_total: number;
  audit_rows: number;
}

interface Ctx {
  sessionId: string;
  sectionAId: string;
  sectionBId: string;
  s1: StudentRow;
  s5: StudentRow;
  s6: StudentRow;
  sB: StudentRow;
  bcs301Id: string;
  fac001: FacultyRow;
  fac002: FacultyRow;
  fac005: FacultyRow;
  fac007: FacultyRow;
  hodUserId: string;
  importId: string;
  notificationId: string;
  tokens: Record<string, string>;
  snapshot: Snapshot;
}
let C!: Ctx;

async function snapshot(studentIds: string[]): Promise<Snapshot> {
  const rows = await q<Snapshot>(
    `SELECT
       (SELECT count(*)::int FROM subject_clearances WHERE student_id = ANY($1::uuid[])) AS subject_rows,
       (SELECT count(*)::int FROM tg_clearances     WHERE student_id = ANY($1::uuid[])) AS tg_rows,
       (SELECT count(*)::int FROM hod_approvals     WHERE student_id = ANY($1::uuid[])) AS hod_rows,
       (SELECT count(*)::int FROM approval_actions  WHERE student_id = ANY($1::uuid[])) AS action_rows,
       (SELECT count(*)::int FROM notifications) AS notifications_total,
       (SELECT count(*)::int FROM audit_logs)   AS audit_rows`,
    [studentIds]
  );
  const r = rows[0];
  return {
    subject_rows: Number(r.subject_rows),
    tg_rows: Number(r.tg_rows),
    hod_rows: Number(r.hod_rows),
    action_rows: Number(r.action_rows),
    notifications_total: Number(r.notifications_total),
    audit_rows: Number(r.audit_rows),
  };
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
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE username = ANY($2::text[])`,
    [bcrypt.hashSync(STU_PASSWORD, 10), ['23aid001', '23aid005', '23aid006', '23aid077']]
  );

  const session = await q<{ id: string }>(
    `SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  if (session.length === 0) throw new Error('fixture: no active academic session');
  const sessionId = session[0].id;

  const sections = await q<{ id: string; name: string }>(
    `SELECT id, name FROM sections
      WHERE session_id=$1 AND is_active AND name IN ('A','B')`,
    [sessionId]
  );
  const sectionAId = sections.find((s) => s.name === 'A')?.id;
  const sectionBId = sections.find((s) => s.name === 'B')?.id;
  if (!sectionAId || !sectionBId) throw new Error('fixture: sections A/B missing');

  const studentRows = await q<StudentRow>(
    `SELECT st.id, st.enrollment_number, st.full_name, st.user_id, st.section_id
       FROM students st
      WHERE st.enrollment_number = ANY($1::text[]) AND st.status='ACTIVE'`,
    [['23AID001', '23AID005', '23AID006', '23AID077']]
  );
  const byEnrollment = Object.fromEntries(studentRows.map((s) => [s.enrollment_number, s]));
  for (const enrollment of ['23AID001', '23AID005', '23AID006', '23AID077']) {
    if (!byEnrollment[enrollment]) throw new Error(`fixture: ${enrollment} missing`);
  }

  const subjects = await q<{ id: string; code: string }>(
    `SELECT id, code FROM subjects
      WHERE session_id=$1 AND status='ACTIVE' AND code='BCS301'
      LIMIT 1`,
    [sessionId]
  );
  if (subjects.length === 0) throw new Error('fixture: BCS301 missing');

  const faculty = await q<FacultyRow>(
    `SELECT fp.employee_id, fp.id AS faculty_id, fp.user_id
       FROM faculty_profiles fp
      WHERE fp.employee_id IN ('FAC001','FAC002','FAC005','FAC007')`
  );
  const facByEmp = Object.fromEntries(faculty.map((f) => [f.employee_id, f]));
  for (const emp of ['FAC001', 'FAC002', 'FAC005', 'FAC007']) {
    if (!facByEmp[emp]) throw new Error(`fixture: ${emp} missing`);
  }

  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (hod.length === 0) throw new Error('fixture: hod missing');

  const s1 = byEnrollment['23AID001'];
  const s5 = byEnrollment['23AID005'];
  const s6 = byEnrollment['23AID006'];
  const sB = byEnrollment['23AID077'];

  const importId = crypto.randomUUID();
  await q(
    `INSERT INTO excel_imports
       (id, scope, subject_id, section_id, session_id, uploaded_by,
        original_filename, status, mapping_version)
     VALUES ($1, 'FACULTY_SUBJECT', $2, $3, $4, $5,
             'security-ownership-fixture.xlsx', 'AWAITING_CONFIRM', 1)`,
    [importId, subjects[0].id, sectionAId, sessionId, facByEmp.FAC001.user_id]
  );

  const notificationId = crypto.randomUUID();
  await q(
    `INSERT INTO notifications (id, user_id, title, message, kind)
     VALUES ($1, $2, 'Security fixture', 'IDOR probe owned by 23AID001', 'INFO')`,
    [notificationId, s1.user_id]
  );

  C = {
    sessionId,
    sectionAId,
    sectionBId,
    s1, s5, s6, sB,
    bcs301Id: subjects[0].id,
    fac001: facByEmp.FAC001,
    fac002: facByEmp.FAC002,
    fac005: facByEmp.FAC005,
    fac007: facByEmp.FAC007,
    hodUserId: hod[0].id,
    importId,
    notificationId,
    tokens: {},
    // Baseline is captured after the fixture logins below: LOGIN writes an
    // audit row, and the integrity check must not count fixture noise.
    snapshot: {
      subject_rows: 0, tg_rows: 0, hod_rows: 0,
      action_rows: 0, notifications_total: 0, audit_rows: 0,
    },
  };

  const hodToken = await login('hod', HOD_PASSWORD);
  const fac001Token = await login('fac001', FAC_PASSWORD);
  const fac002Token = await login('fac002', FAC_PASSWORD);
  const fac005Token = await login('fac005', FAC_PASSWORD);
  const fac007Token = await login('fac007', FAC_PASSWORD);
  const s1Token = await login('23aid001', STU_PASSWORD);
  const sBToken = await login('23aid077', STU_PASSWORD);
  if (!hodToken || !fac001Token || !fac002Token || !fac005Token || !fac007Token || !s1Token || !sBToken) {
    throw new Error('fixture: login failed');
  }
  C.tokens = {
    HOD: hodToken,
    FAC001: fac001Token,
    FAC002: fac002Token,
    FAC005: fac005Token,
    FAC007: fac007Token,
    STUDENT: s1Token,
    STUDENT_B: sBToken,
  };
  C.snapshot = await snapshot([s1.id, s5.id, s6.id, sB.id]);
}

async function cleanup(): Promise<void> {
  try {
    await q(`DELETE FROM notifications WHERE id=$1`, [C.notificationId]);
    await q(`DELETE FROM excel_import_changes WHERE import_id=$1`, [C.importId]);
    await q(`DELETE FROM excel_import_sheets WHERE import_id=$1`, [C.importId]);
    await q(`DELETE FROM excel_imports WHERE id=$1`, [C.importId]);
  } catch (err) {
    console.error('cleanup failed:', err);
  }
}

await fixtureSetup();

const roleToken: Record<string, string> = {
  HOD: C.tokens.HOD,
  FACULTY: C.tokens.FAC001,
  TG: C.tokens.FAC002,
  STUDENT: C.tokens.STUDENT,
};

// ------------------------------------------------------------------- tests ---
check('Fixtures: real role accounts, sections, BCS301 ownership and 4 scoped students', async () => {
  const staffRoles = await q<{ username: string; roles: string[] }>(
    `SELECT u.username, array_agg(r.name ORDER BY r.name) AS roles
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
      WHERE u.username = ANY($1::text[])
      GROUP BY u.username`,
    [['hod', 'fac001', 'fac002', 'fac005', 'fac007', '23aid001']]
  );
  const byUser = Object.fromEntries(staffRoles.map((r) => [r.username, r.roles]));
  const expected: Record<string, string[]> = {
    hod: ['HOD'],
    fac001: ['FACULTY'],
    fac002: ['FACULTY', 'TG'],
    fac005: ['FACULTY', 'TG'],
    fac007: ['FACULTY', 'TG'],
    '23aid001': ['STUDENT'],
  };
  for (const [username, roles] of Object.entries(expected)) {
    if (JSON.stringify(byUser[username]) !== JSON.stringify(roles)) {
      return `roles for ${username}: ${JSON.stringify(byUser[username])}`;
    }
  }
  if (C.s1.section_id !== C.sectionAId) return '23AID001 is not in section A';
  if (C.s6.section_id !== C.sectionAId) return '23AID006 is not in section A';
  if (C.sB.section_id !== C.sectionBId) return '23AID077 is not in section B';

  const owners = await q<{ name: string; employee_id: string }>(
    `SELECT sec.name, fp.employee_id
       FROM faculty_subject_assignments fsa
       JOIN subjects s ON s.id = fsa.subject_id
       JOIN sections sec ON sec.id = fsa.section_id
       JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
      WHERE s.id=$1 AND s.session_id=$2
      ORDER BY sec.name`,
    [C.bcs301Id, C.sessionId]
  );
  if (owners.length !== 2) return `BCS301 assignment rows ${owners.length}`;
  if (owners[0].employee_id !== 'FAC001' || owners[0].name !== 'A') return 'BCS301-A owner is not FAC001';
  if (owners[1].employee_id !== 'FAC002' || owners[1].name !== 'B') return 'BCS301-B owner is not FAC002';

  const explicit = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM tg_student_assignments
      WHERE tg_id=$1 AND student_id = ANY($2::uuid[])`,
    [C.fac007.faculty_id, [C.s1.id, C.s5.id]]
  );
  if (Number(explicit[0].n) !== 2) return `FAC007 explicit assignments for 001/005: ${explicit[0].n}`;

  const fixtureImport = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM excel_imports WHERE id=$1 AND uploaded_by=$2`,
    [C.importId, C.fac001.user_id]
  );
  if (Number(fixtureImport[0].n) !== 1) return 'synthetic import fixture missing';
  const fixtureNotif = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM notifications WHERE id=$1 AND user_id=$2`,
    [C.notificationId, C.s1.user_id]
  );
  if (Number(fixtureNotif[0].n) !== 1) return 'synthetic notification fixture missing';
  return true;
});

check('Anonymous: every protected read surface returns 401; /api/health stays public', async () => {
  const protectedReads = [
    '/api/auth/me',
    '/api/faculty/overview',
    '/api/tg/overview',
    '/api/hod/overview',
    '/api/student/overview',
    '/api/reports/overview',
    '/api/audit/logs',
    '/api/admin/overview',
    '/api/excel/imports',
    '/api/notifications?limit=5',
    '/api/notifications/unread-count',
  ];
  const failures: string[] = [];
  for (const path of protectedReads) {
    const res = await api('GET', null, path);
    if (res.status !== 401) failures.push(`${path}=${res.status}`);
  }
  const health = await api('GET', null, '/api/health');
  if (health.status !== 200) failures.push(`/api/health=${health.status}`);
  if (health.body?.db !== true) failures.push('health db flag is not true');
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Auth: malformed, wrong-secret, expired and unknown-subject tokens are rejected', async () => {
  const expired = jwt.sign(
    { sub: C.hodUserId, username: 'hod', roles: ['HOD'], ver: 1 },
    JWT_SECRET,
    { expiresIn: -10 }
  );
  const wrongSecret = jwt.sign(
    { sub: C.hodUserId, username: 'hod', roles: ['HOD'], ver: 1 },
    'definitely-not-the-signing-secret',
    { expiresIn: 3600 }
  );
  const unknownSubject = jwt.sign(
    { sub: crypto.randomUUID(), username: 'ghost', roles: ['HOD'], ver: 1 },
    JWT_SECRET,
    { expiresIn: 3600 }
  );

  const variants: Array<[string, string]> = [
    ['malformed', 'abc.def.ghi'],
    ['wrong secret', wrongSecret],
    ['expired', expired],
    ['unknown subject', unknownSubject],
  ];
  const failures: string[] = [];
  for (const [label, token] of variants) {
    const me = await api('GET', token, '/api/auth/me');
    if (me.status !== 401) failures.push(`${label} /auth/me=${me.status}`);
    const admin = await api('GET', token, '/api/admin/overview');
    if (admin.status !== 401) failures.push(`${label} /admin/overview=${admin.status}`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Auth: role claims inside a correctly signed token are ignored (student→HOD forgery)', async () => {
  const forged = jwt.sign(
    { sub: C.s1.user_id, username: '23aid001', roles: ['HOD'], ver: 1 },
    JWT_SECRET,
    { expiresIn: 3600 }
  );
  const adminRead = await api('GET', forged, '/api/admin/overview');
  if (adminRead.status !== 403) return `forged HOD read got ${adminRead.status}`;

  const adminWrite = await api('POST', forged, '/api/admin/broadcast', {
    title: 'Forged HOD broadcast', message: 'must never be sent', roles: ['FACULTY'],
  });
  if (adminWrite.status !== 403) return `forged HOD write got ${adminWrite.status}`;

  const me = await api('GET', forged, '/api/auth/me');
  if (me.status !== 200) return `/auth/me got ${me.status}`;
  const roles = me.body?.user?.roles;
  if (JSON.stringify(roles) !== JSON.stringify(['STUDENT'])) {
    return `server returned roles ${JSON.stringify(roles)} for a forged token`;
  }
  if (me.body?.user?.username !== '23aid001') return `unexpected username ${me.body?.user?.username}`;
  return true;
});

check('Read matrix: HOD / FACULTY / TG / STUDENT boundaries match the route guards', async () => {
  const matrix: Array<Record<'HOD' | 'FACULTY' | 'TG' | 'STUDENT', number> & { path: string }> = [
    { path: '/api/auth/me', HOD: 200, FACULTY: 200, TG: 200, STUDENT: 200 },
    // Every TG account also holds FACULTY in this deployment (additive roles),
    // so the faculty workspace is legitimately open to the TG identity.
    { path: '/api/faculty/overview', HOD: 200, FACULTY: 200, TG: 200, STUDENT: 403 },
    { path: '/api/tg/overview', HOD: 200, FACULTY: 403, TG: 200, STUDENT: 403 },
    { path: '/api/hod/overview', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/student/overview', HOD: 403, FACULTY: 403, TG: 403, STUDENT: 200 },
    { path: '/api/reports/overview', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/audit/logs', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/admin/overview', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/admin/users?limit=5', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/admin/imports?limit=5', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/admin/settings', HOD: 200, FACULTY: 403, TG: 403, STUDENT: 403 },
    { path: '/api/excel/imports?limit=5', HOD: 200, FACULTY: 200, TG: 200, STUDENT: 403 },
    { path: '/api/notifications?limit=5', HOD: 200, FACULTY: 200, TG: 200, STUDENT: 200 },
    { path: '/api/notifications/unread-count', HOD: 200, FACULTY: 200, TG: 200, STUDENT: 200 },
  ];
  const failures: string[] = [];
  for (const row of matrix) {
    for (const role of ['HOD', 'FACULTY', 'TG', 'STUDENT'] as const) {
      const res = await api('GET', roleToken[role], row.path);
      if (res.status !== row[role]) failures.push(`${role} ${row.path}=${res.status} (want ${row[role]})`);
    }
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Read scope: HOD spans both sections; faculty and TG are confined to their assignments', async () => {
  const expectations: Array<[string, string, string, number]> = [
    ['HOD reads section-B student', C.tokens.HOD, `/api/hod/students/${C.sB.id}`, 200],
    ['HOD reads TG detail for section B', C.tokens.HOD, `/api/tg/students/${C.sB.id}`, 200],
    ['TG section A reads own student', C.tokens.FAC002, `/api/tg/students/${C.s1.id}`, 200],
    ['TG explicit reads assigned student', C.tokens.FAC007, `/api/tg/students/${C.s1.id}`, 200],
    ['TG explicit cannot read 23AID006', C.tokens.FAC007, `/api/tg/students/${C.s6.id}`, 403],
    ['TG section B cannot read section-A student', C.tokens.FAC005, `/api/tg/students/${C.s1.id}`, 403],
    ['TG section A cannot read section-B student', C.tokens.FAC002, `/api/tg/students/${C.sB.id}`, 403],
    ['FAC001 reads BCS301 section-A student', C.tokens.FAC001, `/api/faculty/students/${C.s1.id}?subjectId=${C.bcs301Id}`, 200],
    ['FAC001 cannot read BCS301 section-B student', C.tokens.FAC001, `/api/faculty/students/${C.sB.id}?subjectId=${C.bcs301Id}`, 403],
    ['FAC002 cannot read BCS301 section-A student', C.tokens.FAC002, `/api/faculty/students/${C.s1.id}?subjectId=${C.bcs301Id}`, 403],
    ['HOD reads BCS301 section-B student', C.tokens.HOD, `/api/faculty/students/${C.sB.id}?subjectId=${C.bcs301Id}`, 200],
  ];
  const failures: string[] = [];
  for (const [label, token, path, expected] of expectations) {
    const res = await api('GET', token, path);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Write scope: subject clearance rejects HOD, students and non-owning faculty', async () => {
  const path = `/api/clearance/subjects/${C.bcs301Id}/students/${C.s1.id}/action`;
  const body = { action: 'VERIFY', sectionId: C.sectionAId };
  const beforeRows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM subject_clearances
      WHERE student_id = ANY($1::uuid[]) AND subject_id=$2`,
    [[C.s1.id, C.sB.id], C.bcs301Id]
  );
  const expectations: Array<[string, string | null, number]> = [
    ['anonymous', null, 401],
    ['HOD', C.tokens.HOD, 403],
    ['student', C.tokens.STUDENT, 403],
    ['FAC002 (BCS301-B owner)', C.tokens.FAC002, 403],
    ['FAC007 (not a BCS301-A owner)', C.tokens.FAC007, 403],
  ];
  const failures: string[] = [];
  for (const [label, token, expected] of expectations) {
    const res = await api('POST', token, path, body);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }

  const crossPath = `/api/clearance/subjects/${C.bcs301Id}/students/${C.sB.id}/action`;
  const cross = await api('POST', C.tokens.FAC001, crossPath, { action: 'VERIFY', sectionId: C.sectionBId });
  if (cross.status !== 403) failures.push(`FAC001 on BCS301-B: ${cross.status} (want 403)`);

  const noRows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM subject_clearances
      WHERE student_id = ANY($1::uuid[]) AND subject_id=$2`,
    [[C.s1.id, C.sB.id], C.bcs301Id]
  );
  if (Number(noRows[0].n) !== Number(beforeRows[0].n)) {
    failures.push(`denied subject actions changed clearance rows ${beforeRows[0].n} → ${noRows[0].n}`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Write scope: TG action rejects HOD, non-TG faculty, students and out-of-scope TGs', async () => {
  const body = { action: 'VERIFY' };
  const targetIds = [C.s1.id, C.s6.id];
  const beforeRows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM tg_clearances WHERE student_id = ANY($1::uuid[])`,
    [targetIds]
  );
  const expectations: Array<[string, string | null, string, number]> = [
    ['anonymous', null, C.s1.id, 401],
    ['HOD', C.tokens.HOD, C.s1.id, 403],
    ['FAC001 (no TG role)', C.tokens.FAC001, C.s1.id, 403],
    ['student', C.tokens.STUDENT, C.s1.id, 403],
    ['FAC005 (TG section B on section A)', C.tokens.FAC005, C.s1.id, 403],
    ['FAC007 (explicit 001–005; 006 is out of scope)', C.tokens.FAC007, C.s6.id, 403],
  ];
  const failures: string[] = [];
  for (const [label, token, studentId, expected] of expectations) {
    const res = await api('POST', token, `/api/clearance/tg/students/${studentId}/action`, body);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }

  const sectionB = await api('POST', C.tokens.FAC002, `/api/clearance/tg/students/${C.sB.id}/action`, body);
  if (sectionB.status !== 403) failures.push(`FAC002 on section-B student: ${sectionB.status} (want 403)`);

  const noRows = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM tg_clearances WHERE student_id = ANY($1::uuid[])`,
    [targetIds]
  );
  if (Number(noRows[0].n) !== Number(beforeRows[0].n)) {
    failures.push(`denied TG actions changed clearance rows ${beforeRows[0].n} → ${noRows[0].n}`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Write scope: HOD decision rejects other roles; HOD reaches business validation', async () => {
  const path = `/api/clearance/hod/students/${C.s1.id}/action`;
  const body = { action: 'APPROVE' };
  const expectations: Array<[string, string | null, number]> = [
    ['anonymous', null, 401],
    ['FAC001', C.tokens.FAC001, 403],
    ['FAC002 (TG)', C.tokens.FAC002, 403],
    ['student', C.tokens.STUDENT, 403],
  ];
  const failures: string[] = [];
  for (const [label, token, expected] of expectations) {
    const res = await api('POST', token, path, body);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }

  const invalid = await api('POST', C.tokens.HOD, path, { action: 'NOPE' });
  if (invalid.status !== 400 || invalid.body?.code !== 'INVALID_ACTION') {
    failures.push(`HOD invalid action: ${invalid.status}/${invalid.body?.code}`);
  }
  const ghost = await api('POST', C.tokens.HOD, `/api/clearance/hod/students/${crypto.randomUUID()}/action`, body);
  if (ghost.status !== 404) failures.push(`HOD unknown student: ${ghost.status} (want 404)`);
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Admin writes: every mutating route is HOD-only and denied calls change nothing', async () => {
  const before = await q<{
    status: string; password_hash: string; must_change_password: boolean;
    session_value: any; notifications: number;
  }>(
    `SELECT u.status, u.password_hash, u.must_change_password,
            (SELECT value FROM system_settings WHERE key='session') AS session_value,
            (SELECT count(*)::int FROM notifications) AS notifications
       FROM users u WHERE u.id=$1`,
    [C.fac005.user_id]
  );
  const baseline = before[0];

  const attempts: Array<[string, string, string, string, unknown?]> = [
    ['faculty status change', C.tokens.FAC001, 'POST', `/api/admin/users/${C.fac005.user_id}/status`, { status: 'INACTIVE', reason: 'abuse probe' }],
    ['faculty password reset', C.tokens.FAC001, 'POST', `/api/admin/users/${C.fac005.user_id}/reset-password`, undefined],
    ['faculty broadcast', C.tokens.FAC001, 'POST', '/api/admin/broadcast', { title: 'Abuse probe', message: 'must not send', roles: ['FACULTY'] }],
    ['faculty retention purge', C.tokens.FAC001, 'POST', '/api/admin/notifications/purge', { olderThanDays: 30 }],
    ['faculty settings patch', C.tokens.FAC001, 'PATCH', '/api/admin/settings/session', { value: { current: '2099-00' } }],
    ['student broadcast', C.tokens.STUDENT, 'POST', '/api/admin/broadcast', { title: 'Abuse probe', message: 'must not send', roles: ['HOD'] }],
    ['anonymous settings patch', null as any, 'PATCH', '/api/admin/settings/session', { value: { current: '2099-00' } }],
  ];
  const failures: string[] = [];
  for (const [label, token, method, path, body] of attempts) {
    const expected = token ? 403 : 401;
    const res = await api(method, token, path, body);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }

  const after = await q<{
    status: string; password_hash: string; must_change_password: boolean;
    session_value: any; notifications: number;
  }>(
    `SELECT u.status, u.password_hash, u.must_change_password,
            (SELECT value FROM system_settings WHERE key='session') AS session_value,
            (SELECT count(*)::int FROM notifications) AS notifications
       FROM users u WHERE u.id=$1`,
    [C.fac005.user_id]
  );
  const post = after[0];
  if (post.status !== baseline.status) failures.push('account status changed');
  if (post.password_hash !== baseline.password_hash) failures.push('password hash changed');
  if (post.must_change_password !== baseline.must_change_password) failures.push('password-rotation flag changed');
  if (JSON.stringify(post.session_value) !== JSON.stringify(baseline.session_value)) {
    failures.push('session setting changed');
  }
  if (Number(post.notifications) !== Number(baseline.notifications)) failures.push('notification count changed');
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Excel uploads: roles are enforced before file handling; missing files return 400 for allowed roles', async () => {
  const importsBefore = await q<{ n: number }>(`SELECT count(*)::int AS n FROM excel_imports`);

  const failures: string[] = [];
  const facultyBody = { subjectId: C.bcs301Id, sectionId: C.sectionAId };
  const cases: Array<[string, string | null, string, unknown, number]> = [
    ['anonymous faculty upload', null, '/api/excel/faculty/upload', facultyBody, 401],
    ['student faculty upload', C.tokens.STUDENT, '/api/excel/faculty/upload', facultyBody, 403],
    ['FAC001 faculty upload without file', C.tokens.FAC001, '/api/excel/faculty/upload', facultyBody, 400],
    ['HOD faculty upload without file', C.tokens.HOD, '/api/excel/faculty/upload', facultyBody, 400],
    ['anonymous TG upload', null, '/api/excel/tg/upload', {}, 401],
    ['FAC001 TG upload (no TG role)', C.tokens.FAC001, '/api/excel/tg/upload', {}, 403],
    ['student TG upload', C.tokens.STUDENT, '/api/excel/tg/upload', {}, 403],
    ['HOD TG upload without file', C.tokens.HOD, '/api/excel/tg/upload', {}, 400],
  ];
  for (const [label, token, path, body, expected] of cases) {
    const res = await api('POST', token, path, body);
    if (res.status !== expected) failures.push(`${label}: ${res.status} (want ${expected})`);
  }

  const importsAfter = await q<{ n: number }>(`SELECT count(*)::int AS n FROM excel_imports`);
  if (Number(importsAfter[0].n) !== Number(importsBefore[0].n)) {
    failures.push(`denied uploads created ${Number(importsAfter[0].n) - Number(importsBefore[0].n)} import row(s)`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Excel imports: detail, mapping and history enforce upload ownership', async () => {
  const failures: string[] = [];
  const detail = await api('GET', C.tokens.FAC002, `/api/excel/imports/${C.importId}`);
  if (detail.status !== 403) failures.push(`other faculty detail: ${detail.status} (want 403)`);
  const ownerDetail = await api('GET', C.tokens.FAC001, `/api/excel/imports/${C.importId}`);
  if (ownerDetail.status !== 200) failures.push(`owner detail: ${ownerDetail.status} (want 200)`);
  const hodDetail = await api('GET', C.tokens.HOD, `/api/excel/imports/${C.importId}`);
  if (hodDetail.status !== 200) failures.push(`HOD detail: ${hodDetail.status} (want 200)`);
  const studentDetail = await api('GET', C.tokens.STUDENT, `/api/excel/imports/${C.importId}`);
  if (studentDetail.status !== 403) failures.push(`student detail: ${studentDetail.status} (want 403)`);

  const mapping = await api('POST', C.tokens.FAC002, `/api/excel/imports/${C.importId}/mapping`, { mapping: {} });
  if (mapping.status !== 403) failures.push(`other faculty mapping: ${mapping.status} (want 403)`);
  const hodMapping = await api('POST', C.tokens.HOD, `/api/excel/imports/${C.importId}/mapping`, { mapping: {} });
  if (hodMapping.status === 401 || hodMapping.status === 403) {
    failures.push(`HOD mapping denied: ${hodMapping.status}`);
  }

  const otherHistory = await api('GET', C.tokens.FAC002, '/api/excel/imports?limit=50');
  if (otherHistory.status !== 200) failures.push(`other history: ${otherHistory.status}`);
  const otherIds = (otherHistory.body?.imports ?? []).map((row: any) => row.id);
  if (otherIds.includes(C.importId)) failures.push('FAC002 history leaked FAC001 import');

  const ownerHistory = await api('GET', C.tokens.FAC001, '/api/excel/imports?limit=50');
  if (ownerHistory.status !== 200) failures.push(`owner history: ${ownerHistory.status}`);
  const ownerIds = (ownerHistory.body?.imports ?? []).map((row: any) => row.id);
  if (!ownerIds.includes(C.importId)) failures.push('FAC001 history omitted own import');

  const stored = await q<{ status: string; mapping_version: number }>(
    `SELECT status, mapping_version FROM excel_imports WHERE id=$1`,
    [C.importId]
  );
  if (stored[0]?.status !== 'AWAITING_CONFIRM') failures.push(`import status changed to ${stored[0]?.status}`);
  if (Number(stored[0]?.mapping_version) !== 1) failures.push(`mapping_version changed to ${stored[0]?.mapping_version}`);
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Notifications: cross-user read is impossible; owner can mark the same notification read', async () => {
  const foreign = await api('POST', C.tokens.FAC001, `/api/notifications/${C.notificationId}/read`);
  if (foreign.status !== 404) return `faculty marking student notification: ${foreign.status} (want 404)`;

  const stored = await q<{ is_read: boolean }>(
    `SELECT is_read FROM notifications WHERE id=$1`, [C.notificationId]
  );
  if (stored[0]?.is_read !== false) return 'foreign read attempt changed is_read';

  const own = await api('POST', C.tokens.STUDENT, `/api/notifications/${C.notificationId}/read`);
  if (own.status !== 200) return `owner marking notification: ${own.status} (want 200)`;
  if (own.body?.notification?.is_read !== true) return 'owner response did not confirm is_read=true';

  const list = await api('GET', C.tokens.STUDENT, '/api/notifications?limit=50');
  if (list.status !== 200) return `student inbox: ${list.status}`;
  const ids = (list.body?.notifications ?? []).map((row: any) => row.id);
  if (!ids.includes(C.notificationId)) return 'student inbox omitted own notification';

  const facultyList = await api('GET', C.tokens.FAC001, '/api/notifications?limit=50');
  if (facultyList.status !== 200) return `faculty inbox: ${facultyList.status}`;
  const facultyIds = (facultyList.body?.notifications ?? []).map((row: any) => row.id);
  if (facultyIds.includes(C.notificationId)) return 'faculty inbox leaked student notification';
  return true;
});

check('Integrity: all denied writes left workflow, audit, notifications and accounts untouched', async () => {
  const after = await snapshot([C.s1.id, C.s5.id, C.s6.id, C.sB.id]);
  const failures: string[] = [];
  for (const key of Object.keys(C.snapshot) as Array<keyof Snapshot>) {
    if (Number(after[key]) !== Number(C.snapshot[key])) {
      failures.push(`${key} ${C.snapshot[key]} → ${after[key]}`);
    }
  }
  const importAudit = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1`,
    [C.importId]
  );
  if (Number(importAudit[0].n) !== 0) failures.push(`${importAudit[0].n} audit row(s) for the denied import`);

  const importRow = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM excel_imports WHERE id=$1 AND uploaded_by=$2`,
    [C.importId, C.fac001.user_id]
  );
  if (Number(importRow[0].n) !== 1) failures.push('synthetic import row disappeared');
  return failures.length > 0 ? failures.join(', ') : true;
});

check('Response hygiene: 401/403 replies are JSON, correlated, uncached and leak no internals', async () => {
  const probes: Array<[string, string | null, string]> = [
    ['anonymous admin', null, '/api/admin/overview'],
    ['student admin', C.tokens.STUDENT, '/api/admin/overview'],
    ['faculty reports', C.tokens.FAC001, '/api/reports/overview'],
    ['forged token', jwt.sign({ sub: C.s1.user_id, roles: ['HOD'] }, JWT_SECRET, { expiresIn: 60 }), '/api/admin/overview'],
    ['garbage token', 'garbage.token.value', '/api/auth/me'],
  ];
  const forbidden = [/password_hash/i, /JWT_SECRET/i, /SUPABASE_SERVICE/i, /\bat\s+\w+\s+\(.*:\d+:\d+\)/, /<html/i, /select\s+.*\s+from/i];
  const failures: string[] = [];
  for (const [label, token, path] of probes) {
    const res = await api('GET', token, path);
    if (res.status !== 401 && res.status !== 403) {
      failures.push(`${label}: unexpected status ${res.status}`);
      continue;
    }
    if (typeof res.body !== 'object' || res.body === null || typeof res.body.error !== 'string') {
      failures.push(`${label}: non-JSON error body`);
    }
    for (const pattern of forbidden) {
      if (pattern.test(res.text)) failures.push(`${label}: leaked ${pattern}`);
    }
    if (!res.headers.get('x-request-id')) failures.push(`${label}: missing X-Request-Id`);
    const cache = res.headers.get('cache-control') || '';
    if (!cache.includes('no-store')) failures.push(`${label}: cache-control ${cache || '(none)'}`);
  }
  return failures.length > 0 ? failures.join(', ') : true;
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

await cleanup();
for (const line of results) console.log(line);
console.log(`\n${cases.length - failures}/${cases.length} passed`);

await new Promise<void>((resolve) => server.close(() => resolve()));
await db.close();
process.exit(failures === 0 ? 0 : 1);
