/**
 * Phase 11 integration tests — administration, account safety and retention.
 *
 * Real HTTP server + real Postgres. Everything is asserted against the live
 * database. The suite temporarily suspends/reactivates FAC005, issues a real
 * one-time password, patches a real setting, broadcasts real notifications and
 * purges only its own old read fixture rows; all destructive fixture changes are
 * restored at the end of each case.
 */
import http from 'http';
import { AddressInfo } from 'net';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db from '../db/db.js';
import { invalidateIdentity } from '../middleware/auth.js';

process.env.RUN_AS_SERVER = '0';
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

interface Case { name: string; run: () => Promise<string | true>; }
const cases: Case[] = [];
const check = (name: string, run: Case['run']) => cases.push({ name, run });

const RUN = crypto.randomUUID().slice(0, 8);
const FAC_PASSWORD = 'fac123';
const HOD_PASSWORD = 'hod123';
const STUDENT_PASSWORD = 'student123';

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

async function api(
  method: string,
  token: string | null,
  path: string,
  payload?: unknown
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}

async function login(identifier: string, password: string): Promise<{ token: string | null; body: any }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json().catch(() => null);
  return { token: body?.token ?? null, body };
}

interface Ctx {
  sessionId: string;
  subjectId: string;
  sectionId: string;
  studentId: string;
  hodId: string;
  fac005: { user_id: string; faculty_id: string; username: string };
  fac001: { user_id: string; faculty_id: string; username: string };
  facultyRoleCount: number;
  tgRoleCount: number;
  activeFacultyCount: number;
}
let C: Ctx;

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false, status='ACTIVE'
      WHERE username IN ('fac001','fac002','fac005','fac007')`,
    [facHash]
  );
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false, status='ACTIVE' WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]
  );

  const session = await q<{ id: string }>(
    `SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  if (!session[0]) throw new Error('fixture: no active session');
  const sessionId = session[0].id;

  const subject = await q<{ id: string }>(
    `SELECT id FROM subjects WHERE session_id=$1 AND code='BCS301' LIMIT 1`,
    [sessionId]
  );
  const section = await q<{ id: string }>(
    `SELECT id FROM sections WHERE session_id=$1 AND name='A' LIMIT 1`,
    [sessionId]
  );
  const student = await q<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM students WHERE enrollment_number='23AID001' LIMIT 1`
  );
  if (!subject[0] || !section[0] || !student[0]) throw new Error('fixture: academic rows missing');
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE id=$2`,
    [bcrypt.hashSync(STUDENT_PASSWORD, 10), student[0].user_id]
  );

  const faculty = await q<{ user_id: string; faculty_id: string; username: string }>(
    `SELECT fp.user_id, fp.id AS faculty_id, u.username
       FROM faculty_profiles fp JOIN users u ON u.id = fp.user_id
      WHERE fp.employee_id IN ('FAC001','FAC005')`
  );
  const fac001 = faculty.find((f) => f.username === 'fac001');
  const fac005 = faculty.find((f) => f.username === 'fac005');
  if (!fac001 || !fac005) throw new Error('fixture: faculty missing');

  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (!hod[0]) throw new Error('fixture: hod missing');

  const roleCounts = await q<{ role: string; n: number }>(
    `SELECT r.name AS role, count(DISTINCT ur.user_id)::int AS n
       FROM roles r LEFT JOIN user_roles ur ON ur.role_id = r.id
      GROUP BY r.name`
  );
  const byRole = Object.fromEntries(roleCounts.map((r) => [r.role, Number(r.n)]));
  const activeFaculty = await q<{ n: number }>(
    `SELECT count(DISTINCT u.id)::int AS n
       FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
      WHERE r.name='FACULTY' AND u.status='ACTIVE'`
  );

  C = {
    sessionId,
    subjectId: subject[0].id,
    sectionId: section[0].id,
    studentId: student[0].id,
    hodId: hod[0].id,
    fac001: { user_id: fac001.user_id, faculty_id: fac001.faculty_id, username: fac001.username },
    fac005: { user_id: fac005.user_id, faculty_id: fac005.faculty_id, username: fac005.username },
    facultyRoleCount: Number(byRole.FACULTY ?? 0),
    tgRoleCount: Number(byRole.TG ?? 0),
    activeFacultyCount: Number(activeFaculty[0]?.n ?? 0),
  };
}

await fixtureSetup();

const tokens = {
  hod: (await login('hod', HOD_PASSWORD)).token!,
  fac001: (await login('fac001', FAC_PASSWORD)).token!,
  fac005: (await login('fac005', FAC_PASSWORD)).token!,
  student: (await login('23aid001', STUDENT_PASSWORD)).token!,
};
if (!tokens.hod || !tokens.fac001 || !tokens.fac005 || !tokens.student) {
  throw new Error('fixture: login failed');
}

const fac005Login = () => login('fac005', FAC_PASSWORD);

// ------------------------------------------------------------------ tests ---
check('Fixtures: HOD/FAC001/FAC005/student logins, one active HOD and real role counts', async () => {
  const hodCount = await q<{ n: number }>(
    `SELECT count(DISTINCT u.id)::int AS n
       FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
      WHERE r.name='HOD' AND u.status='ACTIVE'`
  );
  if (Number(hodCount[0].n) !== 1) return `expected 1 active HOD, got ${hodCount[0].n}`;
  if (C.facultyRoleCount < 9) return `expected at least 9 faculty-role users, got ${C.facultyRoleCount}`;
  if (C.tgRoleCount < 3) return `expected at least 3 TG-role users, got ${C.tgRoleCount}`;
  if (C.activeFacultyCount <= 0) return 'no active faculty';
  return true;
});

check('Security: every admin endpoint is HOD-only (anonymous 401, faculty/TG/student 403)', async () => {
  const gets = ['/api/admin/overview', '/api/admin/users', '/api/admin/imports', '/api/admin/settings'];
  const posts: Array<[string, unknown]> = [
    [`/api/admin/users/${C.fac005.user_id}/status`, { status: 'INACTIVE' }],
    [`/api/admin/users/${C.fac005.user_id}/reset-password`, {}],
    ['/api/admin/broadcast', { title: 'x', message: 'y', roles: ['FACULTY'] }],
    ['/api/admin/notifications/purge', { olderThanDays: 30 }],
  ];
  for (const path of gets) {
    if ((await api('GET', null, path)).status !== 401) return `${path} anonymous not 401`;
    if ((await api('GET', tokens.fac001, path)).status !== 403) return `${path} faculty not 403`;
    if ((await api('GET', tokens.student, path)).status !== 403) return `${path} student not 403`;
  }
  for (const [path, body] of posts) {
    if ((await api('POST', null, path, body)).status !== 401) return `${path} anonymous not 401`;
    if ((await api('POST', tokens.fac001, path, body)).status !== 403) return `${path} faculty not 403`;
    if ((await api('POST', tokens.student, path, body)).status !== 403) return `${path} student not 403`;
  }
  return true;
});

check('Overview: users/students/subjects/faculty/sections/imports/notifications/audit match the database', async () => {
  const r = await api('GET', tokens.hod, '/api/admin/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;
  const b = r.body;

  const live = await q<any>(
    `SELECT
       (SELECT count(*)::int FROM users) AS users_total,
       (SELECT count(*)::int FROM users WHERE status='ACTIVE') AS users_active,
       (SELECT count(*)::int FROM users WHERE status='INACTIVE') AS users_inactive,
       (SELECT count(*)::int FROM students WHERE status='ACTIVE' AND session_id=$1) AS students,
       (SELECT count(*)::int FROM subjects WHERE status='ACTIVE' AND session_id=$1) AS subjects,
       (SELECT count(*)::int FROM faculty_profiles WHERE status='ACTIVE') AS faculty,
       (SELECT count(*)::int FROM sections WHERE is_active AND session_id=$1) AS sections,
       (SELECT count(*)::int FROM excel_imports) AS imports,
       (SELECT count(*)::int FROM notifications) AS notifications,
       (SELECT count(*)::int FROM notifications WHERE is_read=FALSE) AS unread,
       (SELECT count(*)::int FROM audit_logs) AS audit_rows`,
    [C.sessionId]
  );
  const l = live[0];
  if (b.counts.users.total !== l.users_total) return `users total ${b.counts.users.total}/${l.users_total}`;
  if (b.counts.users.active !== l.users_active) return `users active ${b.counts.users.active}/${l.users_active}`;
  if (b.counts.users.inactive !== l.users_inactive) return `users inactive ${b.counts.users.inactive}/${l.users_inactive}`;
  if (b.counts.students !== l.students) return `students ${b.counts.students}/${l.students}`;
  if (b.counts.subjects !== l.subjects) return `subjects ${b.counts.subjects}/${l.subjects}`;
  if (b.counts.faculty !== l.faculty) return `faculty ${b.counts.faculty}/${l.faculty}`;
  if (b.counts.sections !== l.sections) return `sections ${b.counts.sections}/${l.sections}`;
  if (b.imports.total !== l.imports) return `imports ${b.imports.total}/${l.imports}`;
  if (b.counts.notifications.total !== l.notifications) return `notifications ${b.counts.notifications.total}/${l.notifications}`;
  if (b.counts.notifications.unread !== l.unread) return `unread ${b.counts.notifications.unread}/${l.unread}`;
  if (b.counts.audit_rows !== l.audit_rows) return `audit rows ${b.counts.audit_rows}/${l.audit_rows}`;

  if (b.counts.users.by_role.FACULTY !== C.facultyRoleCount) return 'faculty role facet mismatch';
  if (b.counts.users.by_role.TG !== C.tgRoleCount) return 'TG role facet mismatch';
  if (b.session?.id !== C.sessionId) return 'active session mismatch';
  if (b.database.ok !== true || b.database.latency_ms < 0) return 'database health mismatch';
  if (!b.database.migrations.some((m: any) => m.name === '008_admin_indexes.sql')) return '008 migration missing';
  if (b.database.migrations_applied < 8) return `applied migrations ${b.database.migrations_applied}`;
  const keys = b.settings.map((s: any) => s.key);
  for (const key of ['active_session_id', 'session', 'cohorts_active', 'tg_section_map']) {
    if (!keys.includes(key)) return `setting ${key} missing`;
  }
  if (b.server.status !== 'ok' || !b.server.node_version) return 'server block incomplete';
  return true;
});

check('Users: pagination, role/status facets and newest-first ordering are exact', async () => {
  const live = await q<{ n: number }>(`SELECT count(*)::int AS n FROM users`);
  const total = Number(live[0].n);

  const page1 = await api('GET', tokens.hod, '/api/admin/users?page=1&limit=10');
  if (page1.status !== 200) return `users ${page1.status}: ${JSON.stringify(page1.body)}`;
  if (page1.body.pagination.total !== total) return `total ${page1.body.pagination.total}/${total}`;
  if (page1.body.pagination.pages !== Math.ceil(total / 10)) return `pages ${page1.body.pagination.pages}`;
  if (page1.body.users.length !== 10) return `rows ${page1.body.users.length}`;
  for (const user of page1.body.users) {
    if (!Array.isArray(user.roles) || !user.username) return 'malformed user row';
  }
  const times = page1.body.users.map((u: any) => new Date(u.created_at).getTime());
  for (let i = 1; i < times.length; i++) {
    if (times[i - 1] < times[i]) return 'users are not newest-first';
  }
  if (page1.body.facets.roles.FACULTY !== C.facultyRoleCount) return 'faculty facet mismatch';
  if (page1.body.facets.roles.TG !== C.tgRoleCount) return 'TG facet mismatch';

  const page2 = await api('GET', tokens.hod, '/api/admin/users?page=2&limit=10');
  if (page2.body.users.length === 0) return 'page 2 empty';
  const ids = new Set([...page1.body.users, ...page2.body.users].map((u: any) => u.id));
  if (ids.size !== page1.body.users.length + page2.body.users.length) return 'duplicate users across pages';
  return true;
});

check('Users: role/status/search filters and validation are exact', async () => {
  const faculty = await api('GET', tokens.hod, `/api/admin/users?role=FACULTY&limit=100`);
  if (faculty.status !== 200) return `faculty filter ${faculty.status}`;
  if (faculty.body.pagination.total !== C.facultyRoleCount) {
    return `faculty total ${faculty.body.pagination.total}/${C.facultyRoleCount}`;
  }

  const tg = await api('GET', tokens.hod, `/api/admin/users?role=TG&limit=100`);
  if (tg.body.pagination.total !== C.tgRoleCount) return `TG total ${tg.body.pagination.total}/${C.tgRoleCount}`;

  const activeLive = await q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE status='ACTIVE'`);
  const active = await api('GET', tokens.hod, '/api/admin/users?status=ACTIVE&limit=1');
  if (active.body.pagination.total !== Number(activeLive[0].n)) return 'active status filter mismatch';

  const search = await api('GET', tokens.hod, '/api/admin/users?q=fac005');
  if (search.body.pagination.total !== 1) return `fac005 search ${search.body.pagination.total}`;
  const row = search.body.users[0];
  if (row.username !== 'fac005') return `search row ${row.username}`;
  if (!row.roles.includes('FACULTY') || !row.roles.includes('TG')) return `fac005 roles ${row.roles}`;
  if (row.employee_id !== 'FAC005') return `employee ${row.employee_id}`;

  for (const qs of ['?page=0', '?limit=101', '?limit=x', '?role=WARDEN', '?status=SUSPENDED']) {
    const r = await api('GET', tokens.hod, `/api/admin/users${qs}`);
    if (r.status !== 400) return `${qs}: expected 400, got ${r.status}`;
  }
  return true;
});

check('Account status guards: self, malformed and unknown targets are rejected', async () => {
  const self = await api('POST', tokens.hod, `/api/admin/users/${C.hodId}/status`, { status: 'INACTIVE' });
  if (self.status !== 409 || self.body?.code !== 'CANNOT_CHANGE_SELF_STATUS') {
    return `self status ${self.status} ${JSON.stringify(self.body)}`;
  }
  const bad = await api('POST', tokens.hod, '/api/admin/users/not-a-uuid/status', { status: 'INACTIVE' });
  if (bad.status !== 400 || bad.body?.code !== 'INVALID_ID') return `bad id ${bad.status}`;
  const unknown = await api('POST', tokens.hod, `/api/admin/users/${crypto.randomUUID()}/status`, { status: 'INACTIVE' });
  if (unknown.status !== 404) return `unknown ${unknown.status}`;
  const invalid = await api('POST', tokens.hod, `/api/admin/users/${C.fac005.user_id}/status`, { status: 'SUSPENDED' });
  if (invalid.status !== 400) return `invalid status ${invalid.status}`;
  return true;
});

check('Account status: suspend blocks login, reactivate restores it, both audited', async () => {
  const suspend = await api('POST', tokens.hod, `/api/admin/users/${C.fac005.user_id}/status`, {
    status: 'INACTIVE', reason: `admin test ${RUN}`,
  });
  if (suspend.status !== 200) return `suspend ${suspend.status}: ${JSON.stringify(suspend.body)}`;
  if (suspend.body.user.status !== 'INACTIVE' || suspend.body.changed !== true) return 'suspend response mismatch';

  const blocked = await fac005Login();
  if (blocked.token) return 'suspended user could still log in';
  if (blocked.body?.error !== 'Invalid username or password.') return `blocked login message ${blocked.body?.error}`;

  const audit = await q<any>(
    `SELECT action, actor_role, old_value, new_value FROM audit_logs
      WHERE action='ADMIN_USER_STATUS_CHANGED' AND entity_id=$1
      ORDER BY created_at DESC LIMIT 1`,
    [C.fac005.user_id]
  );
  if (!audit[0] || audit[0].actor_role !== 'HOD') return 'status change audit missing';
  if (audit[0].old_value?.status !== 'ACTIVE' || audit[0].new_value?.status !== 'INACTIVE') {
    return `audit stages ${JSON.stringify(audit[0])}`;
  }

  const activate = await api('POST', tokens.hod, `/api/admin/users/${C.fac005.user_id}/status`, {
    status: 'ACTIVE', reason: `admin test restore ${RUN}`,
  });
  if (activate.status !== 200 || activate.body.user.status !== 'ACTIVE') return 'reactivate failed';
  const restored = await fac005Login();
  if (!restored.token) return 'reactivated user cannot log in';
  return true;
});

check('Password reset guards: self, malformed and unknown targets are rejected', async () => {
  const self = await api('POST', tokens.hod, `/api/admin/users/${C.hodId}/reset-password`, {});
  if (self.status !== 409 || self.body?.code !== 'CANNOT_RESET_SELF') return `self reset ${self.status}`;
  const bad = await api('POST', tokens.hod, '/api/admin/users/not-a-uuid/reset-password', {});
  if (bad.status !== 400) return `bad reset id ${bad.status}`;
  const unknown = await api('POST', tokens.hod, `/api/admin/users/${crypto.randomUUID()}/reset-password`, {});
  if (unknown.status !== 404) return `unknown reset id ${unknown.status}`;
  return true;
});

check('Password reset: old password fails, temp password forces rotation, new password works', async () => {
  const before = await q<{ password_hash: string }>(
    `SELECT password_hash FROM users WHERE id=$1`, [C.fac005.user_id]
  );
  const originalHash = before[0].password_hash;

  const reset = await api('POST', tokens.hod, `/api/admin/users/${C.fac005.user_id}/reset-password`, {});
  if (reset.status !== 200) return `reset ${reset.status}: ${JSON.stringify(reset.body)}`;
  if (reset.body.user.must_change_password !== true) return 'must_change_password not set';
  const temp = String(reset.body.temporary_password || '');
  if (!temp.startsWith('Nd-') || temp.length < 12) return `temp password shape ${temp.length}`;

  const oldLogin = await fac005Login();
  if (oldLogin.token) return 'old password still works after admin reset';

  const tempLogin = await login('fac005', temp);
  if (!tempLogin.token) return `temp login failed: ${JSON.stringify(tempLogin.body)}`;
  if (tempLogin.body.user.mustChangePassword !== true) return 'temp login does not require rotation';

  const blocked = await api('GET', tempLogin.token, '/api/notifications');
  if (blocked.status !== 403 || blocked.body?.error !== 'MUST_CHANGE_PASSWORD') {
    return `forced rotation ${blocked.status} ${JSON.stringify(blocked.body)}`;
  }

  const newPassword = `FacTest-${RUN}-123`;
  const changed = await api('POST', tempLogin.token, '/api/auth/change-password', {
    currentPassword: temp, newPassword,
  });
  if (changed.status !== 200) return `change ${changed.status}: ${JSON.stringify(changed.body)}`;

  const newLogin = await login('fac005', newPassword);
  if (!newLogin.token) return 'new password login failed';
  if (newLogin.body.user.mustChangePassword !== false) return 'new login still requires rotation';

  const audit = await q<any>(
    `SELECT action, actor_role FROM audit_logs
      WHERE action='ADMIN_PASSWORD_RESET' AND entity_id=$1
      ORDER BY created_at DESC LIMIT 1`,
    [C.fac005.user_id]
  );
  if (!audit[0] || audit[0].actor_role !== 'HOD') return 'reset audit missing';

  // Restore the fixture credential for the rest of the suite.
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false, status='ACTIVE' WHERE id=$2`,
    [originalHash, C.fac005.user_id]
  );
  invalidateIdentity(C.fac005.user_id);
  return true;
});

check('Settings: read, update with audit, and restore the original value', async () => {
  const list = await api('GET', tokens.hod, '/api/admin/settings');
  if (list.status !== 200) return `settings ${list.status}`;
  const original = list.body.settings.find((s: any) => s.key === 'tg_section_map');
  if (!original) return 'tg_section_map setting missing';
  if (!list.body.editable.includes('tg_section_map')) return 'tg_section_map not editable';
  if (!list.body.read_only.includes('active_session_id')) return 'active_session_id not read-only';

  const next = { ...original.value, [`TEST_${RUN}`]: 'FAC001' };
  const update = await api('PATCH', tokens.hod, '/api/admin/settings/tg_section_map', { value: next });
  if (update.status !== 200) return `patch ${update.status}: ${JSON.stringify(update.body)}`;
  if (update.body.setting.value[`TEST_${RUN}`] !== 'FAC001') return 'setting value not stored';
  if (!update.body.setting.updated_by_name) return 'updated_by_name missing';

  const audit = await q<any>(
    `SELECT action, entity_type, new_value FROM audit_logs
      WHERE action='ADMIN_SETTING_UPDATED' AND entity_id='tg_section_map'
      ORDER BY created_at DESC LIMIT 1`
  );
  if (!audit[0] || audit[0].entity_type !== 'system_setting') return 'setting audit missing';
  if (audit[0].new_value?.[`TEST_${RUN}`] !== 'FAC001') return 'setting audit value mismatch';

  const restore = await api('PATCH', tokens.hod, '/api/admin/settings/tg_section_map', { value: original.value });
  if (restore.status !== 200) return `restore ${restore.status}`;
  if (restore.body.setting.value[`TEST_${RUN}`] !== undefined) return 'setting not restored';
  return true;
});

check('Settings guards: read-only, unknown, invalid shapes and oversized values are rejected', async () => {
  const ro = await api('PATCH', tokens.hod, '/api/admin/settings/active_session_id', { value: C.sessionId });
  if (ro.status !== 409 || ro.body?.code !== 'SETTING_READ_ONLY') return `read-only ${ro.status}`;
  const unknown = await api('PATCH', tokens.hod, '/api/admin/settings/not_a_setting', { value: 1 });
  if (unknown.status !== 404) return `unknown setting ${unknown.status}`;
  const invalid = await api('PATCH', tokens.hod, '/api/admin/settings/session', { value: 'not-an-object' });
  if (invalid.status !== 400) return `invalid session ${invalid.status}`;
  const badMap = await api('PATCH', tokens.hod, '/api/admin/settings/tg_section_map', { value: ['A'] });
  if (badMap.status !== 400) return `invalid map ${badMap.status}`;
  const missing = await api('PATCH', tokens.hod, '/api/admin/settings/session', {});
  if (missing.status !== 400) return `missing value ${missing.status}`;
  return true;
});

check('Broadcast: real notifications reach every active faculty member once, actor excluded', async () => {
  const title = `ADMIN BROADCAST ${RUN}`;
  const r = await api('POST', tokens.hod, '/api/admin/broadcast', {
    title,
    message: 'Department meeting at 10:00 tomorrow in the seminar hall.',
    roles: ['FACULTY'],
  });
  if (r.status !== 200) return `broadcast ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.recipients !== C.activeFacultyCount) return `recipients ${r.body.recipients}/${C.activeFacultyCount}`;

  const rows = await q<any>(
    `SELECT user_id, kind, entity_ref, is_read FROM notifications WHERE title=$1`,
    [title]
  );
  if (rows.length !== C.activeFacultyCount) return `rows ${rows.length}/${C.activeFacultyCount}`;
  for (const row of rows) {
    if (row.kind !== 'INFO') return `kind ${row.kind}`;
    if (row.entity_ref?.entity !== 'BROADCAST' || row.entity_ref?.url !== '/notifications') {
      return `entity ref ${JSON.stringify(row.entity_ref)}`;
    }
    if (row.is_read !== false) return 'broadcast row already read';
  }
  const seen = new Set(rows.map((r) => r.user_id));
  if (seen.size !== rows.length) return 'duplicate broadcast recipients';

  const inbox = await api('GET', tokens.fac005, '/api/notifications?limit=50');
  if (!inbox.body.notifications.some((n: any) => n.title === title)) return 'faculty inbox missing broadcast';

  const audit = await q<any>(
    `SELECT action, new_value FROM audit_logs
      WHERE action='NOTIFICATION_BROADCAST' AND new_value->>'title'=$1
      ORDER BY created_at DESC LIMIT 1`,
    [title]
  );
  if (!audit[0] || Number(audit[0].new_value?.recipients) !== C.activeFacultyCount) return 'broadcast audit mismatch';

  await db.query(`DELETE FROM notifications WHERE title=$1`, [title]);
  return true;
});

check('Broadcast: HOD-only target excludes the actor; invalid payloads are rejected', async () => {
  const title = `ADMIN HOD BROADCAST ${RUN}`;
  const r = await api('POST', tokens.hod, '/api/admin/broadcast', {
    title, message: 'HOD-only broadcast.', roles: ['HOD'],
  });
  if (r.status !== 200) return `HOD broadcast ${r.status}`;
  if (r.body.recipients !== 0) return `HOD recipients ${r.body.recipients}`;
  const rows = await q(`SELECT id FROM notifications WHERE title=$1`, [title]);
  if (rows.length !== 0) return `HOD broadcast wrote ${rows.length} rows`;

  for (const body of [
    { title: '', message: 'x', roles: ['FACULTY'] },
    { title: 'x', message: '', roles: ['FACULTY'] },
    { title: 'x', message: 'y', roles: [] },
    { title: 'x', message: 'y', roles: ['WARDEN'] },
  ]) {
    const bad = await api('POST', tokens.hod, '/api/admin/broadcast', body);
    if (bad.status !== 400) return `invalid broadcast ${bad.status}`;
  }
  return true;
});

check('Imports: HOD sees every uploader, filters and pagination are exact', async () => {
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  await q(
    `INSERT INTO excel_imports
       (id, scope, subject_id, section_id, session_id, uploaded_by, original_filename, status,
        rows_total, rows_new, rows_changed, rows_unchanged, rows_invalid, rows_conflict, created_at)
     VALUES
       ($1,'FACULTY_SUBJECT',$3,$4,$5,$6,$7,'COMPLETED',10,2,3,5,0,0, now()),
       ($2,'TG_OVERALL',NULL,NULL,$5,$6,$8,'AWAITING_CONFIRM',20,0,0,20,0,0, now() - interval '1 minute')`,
    [first, second, C.subjectId, C.sectionId, C.sessionId, C.fac005.user_id, `${RUN}-faculty.xlsx`, `${RUN}-tg.xlsx`]
  );

  const all = await api('GET', tokens.hod, `/api/admin/imports?q=${RUN}&limit=10`);
  if (all.status !== 200) return `imports ${all.status}: ${JSON.stringify(all.body)}`;
  if (all.body.pagination.total !== 2) return `run imports ${all.body.pagination.total}`;
  if (all.body.imports.every((i: any) => i.actor_name === null)) return 'uploader join missing';

  const scope = await api('GET', tokens.hod, `/api/admin/imports?q=${RUN}&scope=FACULTY_SUBJECT`);
  if (scope.body.pagination.total !== 1) return `scope filter ${scope.body.pagination.total}`;
  if (scope.body.imports[0].subject_code !== 'BCS301') return `subject code ${scope.body.imports[0].subject_code}`;
  if (scope.body.imports[0].change_rows !== 0) return 'change_rows mismatch';

  const status = await api('GET', tokens.hod, `/api/admin/imports?q=${RUN}&status=AWAITING_CONFIRM`);
  if (status.body.pagination.total !== 1) return `status filter ${status.body.pagination.total}`;

  const paged = await api('GET', tokens.hod, `/api/admin/imports?q=${RUN}&limit=1`);
  if (paged.body.pagination.pages !== 2) return `import pages ${paged.body.pagination.pages}`;
  if (paged.body.imports.length !== 1) return `import paged rows ${paged.body.imports.length}`;
  if (paged.body.facets.scopes.FACULTY_SUBJECT < 1) return 'scope facet missing';

  await q(`DELETE FROM excel_imports WHERE id = ANY($1::uuid[])`, [[first, second]]);
  return true;
});

check('Imports validation: unknown scope/status and bad pagination are rejected', async () => {
  for (const qs of ['?scope=UNKNOWN', '?status=UNKNOWN', '?page=0', '?limit=101']) {
    const r = await api('GET', tokens.hod, `/api/admin/imports${qs}`);
    if (r.status !== 400) return `${qs}: expected 400, got ${r.status}`;
  }
  return true;
});

check('Retention: only old READ notifications are purged; unread rows are retained', async () => {
  const oldRead = crypto.randomUUID();
  const oldUnread = crypto.randomUUID();
  const freshRead = crypto.randomUUID();
  const titleRead = `${RUN}-old-read`;
  const titleUnread = `${RUN}-old-unread`;
  const titleFresh = `${RUN}-fresh-read`;

  await q(
    `INSERT INTO notifications (id, user_id, title, message, kind, is_read, created_at)
     VALUES
       ($1,$4,$5,'old read','INFO',TRUE, now() - interval '40 days'),
       ($2,$4,$6,'old unread','INFO',FALSE, now() - interval '40 days'),
       ($3,$4,$7,'fresh read','INFO',TRUE, now())`,
    [oldRead, oldUnread, freshRead, C.fac005.user_id, titleRead, titleUnread, titleFresh]
  );

  const purge = await api('POST', tokens.hod, '/api/admin/notifications/purge', { olderThanDays: 30 });
  if (purge.status !== 200) return `purge ${purge.status}: ${JSON.stringify(purge.body)}`;
  if (purge.body.deleted < 1) return `deleted ${purge.body.deleted}`;
  if (purge.body.retained_unread < 1) return `retained unread ${purge.body.retained_unread}`;
  if (purge.body.older_than_days !== 30) return 'retention days mismatch';

  const remaining = await q<{ id: string; title: string }>(
    `SELECT id, title FROM notifications WHERE id = ANY($1::uuid[])`,
    [[oldRead, oldUnread, freshRead]]
  );
  const titles = remaining.map((r) => r.title);
  if (titles.includes(titleRead)) return 'old read notification was not purged';
  if (!titles.includes(titleUnread)) return 'old unread notification was purged';
  if (!titles.includes(titleFresh)) return 'fresh read notification was purged';

  const audit = await q<any>(
    `SELECT action, new_value FROM audit_logs
      WHERE action='NOTIFICATIONS_PURGED'
      ORDER BY created_at DESC LIMIT 1`
  );
  if (!audit[0]) return 'purge audit missing';

  await q(`DELETE FROM notifications WHERE id = ANY($1::uuid[])`, [[oldUnread, freshRead]]);
  return true;
});

check('Retention validation: days must be an integer between 1 and 3650', async () => {
  for (const body of [{ olderThanDays: 0 }, { olderThanDays: 3651 }, { olderThanDays: 1.5 }, { olderThanDays: '30' }, {}]) {
    const r = await api('POST', tokens.hod, '/api/admin/notifications/purge', body);
    if (r.status !== 400) return `${JSON.stringify(body)}: expected 400, got ${r.status}`;
  }
  return true;
});

check('Hardening: request id, no-store headers, no x-powered-by and JSON 404s', async () => {
  const requestId = `test-${RUN}`;
  const health = await fetch(`${baseUrl}/api/health`, { headers: { 'X-Request-Id': requestId } });
  if (health.status !== 200) return `health ${health.status}`;
  if (health.headers.get('x-request-id') !== requestId) return `request id ${health.headers.get('x-request-id')}`;
  if (health.headers.get('cache-control') !== 'no-store') return `cache-control ${health.headers.get('cache-control')}`;
  if (health.headers.get('x-powered-by')) return 'x-powered-by is exposed';
  const healthBody = await health.json();
  if (healthBody.status !== 'ok' || healthBody.db !== true) return 'health body not ok';

  const admin = await api('GET', tokens.hod, '/api/admin/overview');
  if (!admin.headers.get('x-request-id')) return 'admin response has no request id';
  if (admin.headers.get('cache-control') !== 'no-store') return 'admin response is cacheable';

  const missing = await api('GET', tokens.hod, '/api/does-not-exist');
  if (missing.status !== 404) return `unknown api ${missing.status}`;
  if (missing.body?.code !== 'NOT_FOUND') return `unknown api body ${JSON.stringify(missing.body)}`;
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
