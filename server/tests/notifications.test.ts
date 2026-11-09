/**
 * Phase 10 integration tests — real workflow notifications + inbox API.
 *
 * Real HTTP server + real Postgres. The fixture resets four section-A students
 * and the relevant notification inboxes, then drives the actual clearance
 * endpoints (faculty → TG → HOD) and asserts that notifications are created
 * atomically for the right recipients — never for the actor, never for another
 * section's TG.
 *
 * Event coverage:
 *   S1 23AID001 — faculty RETURN/VERIFY, TG VERIFY/FORWARD, HOD APPROVE.
 *   S2 23AID002 — HOD RETURN (student + TG notifications).
 *   S3 23AID003 — HOD REJECT (student + TG notifications).
 *   S4 23AID004 — TG BLOCK (student + HOD notifications).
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

async function apiGet(token: string | null, path: string): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function apiPost(token: string | null, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST', headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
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
}
interface SubjectRow { id: string; code: string; name: string }
interface FacultyRow { employee_id: string; faculty_id: string; user_id: string }

interface Ctx {
  sessionId: string;
  sectionAId: string;
  students: StudentRow[];
  s1: StudentRow;
  s2: StudentRow;
  s3: StudentRow;
  s4: StudentRow;
  subjects: SubjectRow[];
  bcs301: SubjectRow;
  fac001: FacultyRow;
  fac002: FacultyRow;
  fac005: FacultyRow;
  fac007: FacultyRow;
  hodUserId: string;
}
let C: Ctx;

async function clearNotifications(userIds: string[]): Promise<void> {
  await q(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [userIds]);
}

async function resetStudentWorkflow(
  student: StudentRow,
  opts: { tgStage: string; hodStage: string; completeTg?: boolean; verifiedSubjects?: boolean }
): Promise<void> {
  await q(`DELETE FROM subject_clearances WHERE student_id=$1`, [student.id]);
  await q(`DELETE FROM tg_clearances WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM hod_approvals WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM tg_student_records WHERE student_id=$1 AND session_id=$2`, [student.id, C.sessionId]);
  await q(`DELETE FROM approval_actions WHERE student_id=$1`, [student.id]);
  await q(`DELETE FROM eligibility_results WHERE student_id=$1`, [student.id]);

  await q(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     VALUES (gen_random_uuid(), $1, $2, $3)`,
    [student.id, C.sessionId, opts.tgStage]
  );
  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     VALUES (gen_random_uuid(), $1, $2, $3)`,
    [student.id, C.sessionId, opts.hodStage]
  );

  if (opts.completeTg) {
    await q(
      `INSERT INTO tg_student_records
         (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
          fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 100, 85, 85.00, TRUE, 0, 0, 0, 0, 'notification fixture', now())`,
      [student.id, C.sessionId]
    );
  }

  if (opts.verifiedSubjects) {
    await q(
      `INSERT INTO subject_clearances
         (id, student_id, subject_id, section_id, faculty_stage, updated_at)
       SELECT gen_random_uuid(), $1, s.id, $2, 'VERIFIED', now()
         FROM subjects s
        WHERE s.session_id = $3 AND s.status='ACTIVE' AND s.semester_id = $4`,
      [student.id, student.section_id, C.sessionId, student.semester_id]
    );
  }
}

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE username IN ('fac001','fac002','fac005','fac007')`,
    [facHash]
  );
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]);

  const session = await q<{ id: string; session_name: string }>(
    `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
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
    [['23AID001', '23AID002', '23AID003', '23AID004']]
  );
  if (students.length !== 4) throw new Error(`fixture: expected 4 students, got ${students.length}`);
  const [s1, s2, s3, s4] = students;

  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE id = ANY($2::uuid[])`,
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
      WHERE fp.employee_id IN ('FAC001','FAC002','FAC005','FAC007')`
  );
  const byEmp = Object.fromEntries(faculty.map((f) => [f.employee_id, f]));
  if (!byEmp.FAC001 || !byEmp.FAC002 || !byEmp.FAC005 || !byEmp.FAC007) {
    throw new Error('fixture: faculty missing');
  }

  const hod = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (hod.length === 0) throw new Error('fixture: hod user missing');

  const assignment = await q(
    `SELECT 1 FROM faculty_subject_assignments
      WHERE faculty_id=$1 AND subject_id=$2 AND section_id=$3`,
    [byEmp.FAC001.faculty_id, bcs301.id, sectionA[0].id]
  );
  if (assignment.length === 0) throw new Error('fixture: FAC001 is not assigned to BCS301-A');

  const tgSection = await q(
    `SELECT 1 FROM tg_section_assignments
      WHERE tg_id=$1 AND section_id=$2 AND session_id=$3`,
    [byEmp.FAC002.faculty_id, sectionA[0].id, sessionId]
  );
  if (tgSection.length === 0) throw new Error('fixture: FAC002 is not TG of section A');

  const tgExplicit = await q(
    `SELECT 1 FROM tg_student_assignments
      WHERE tg_id=$1 AND student_id=$2 AND session_id=$3`,
    [byEmp.FAC007.faculty_id, s1.id, sessionId]
  );
  if (tgExplicit.length === 0) throw new Error('fixture: FAC007 is not an explicit TG for 23AID001');

  C = {
    sessionId,
    sectionAId: sectionA[0].id,
    students,
    s1, s2, s3, s4,
    subjects,
    bcs301,
    fac001: byEmp.FAC001,
    fac002: byEmp.FAC002,
    fac005: byEmp.FAC005,
    fac007: byEmp.FAC007,
    hodUserId: hod[0].id,
  };

  // Deterministic inboxes for every fixture user (including the other-section TG).
  await clearNotifications([
    ...students.map((s) => s.user_id),
    byEmp.FAC001.user_id,
    byEmp.FAC002.user_id,
    byEmp.FAC005.user_id,
    byEmp.FAC007.user_id,
    hod[0].id,
  ]);

  // S1: all subjects verified, TG not started, HOD pending → drives the full chain.
  await resetStudentWorkflow(s1, { tgStage: 'NOT_STARTED', hodStage: 'PENDING', completeTg: true, verifiedSubjects: true });
  // S2: forwarded, ready for an HOD return.
  await resetStudentWorkflow(s2, { tgStage: 'FORWARDED', hodStage: 'PENDING', completeTg: true, verifiedSubjects: true });
  // S3: pending, ready for an HOD reject.
  await resetStudentWorkflow(s3, { tgStage: 'NOT_STARTED', hodStage: 'PENDING' });
  // S4: pending, ready for a TG block.
  await resetStudentWorkflow(s4, { tgStage: 'NOT_STARTED', hodStage: 'PENDING' });
}

await fixtureSetup();
const tokens = {
  hod: (await login('hod', HOD_PASSWORD))!,
  fac001: (await login('fac001', FAC_PASSWORD))!,
  fac002: (await login('fac002', FAC_PASSWORD))!,
  fac005: (await login('fac005', FAC_PASSWORD))!,
  fac007: (await login('fac007', FAC_PASSWORD))!,
  s1: (await login('23aid001', STU_PASSWORD))!,
  s2: (await login('23aid002', STU_PASSWORD))!,
  s3: (await login('23aid003', STU_PASSWORD))!,
  s4: (await login('23aid004', STU_PASSWORD))!,
};

async function inbox(token: string): Promise<any[]> {
  const r = await apiGet(token, '/api/notifications?limit=50');
  if (r.status !== 200) throw new Error(`inbox ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body.notifications;
}

async function unread(token: string): Promise<number> {
  const r = await apiGet(token, '/api/notifications/unread-count');
  if (r.status !== 200) throw new Error(`unread ${r.status}: ${JSON.stringify(r.body)}`);
  return Number(r.body.unread_count);
}

const subjectAction = (studentId: string, action: string, remarks?: string) =>
  apiPost(tokens.fac001, `/api/clearance/subjects/${C.bcs301.id}/students/${studentId}/action`, {
    action, sectionId: C.sectionAId, remarks,
  });

const tgAction = (studentId: string, action: string, remarks?: string) =>
  apiPost(tokens.fac002, `/api/clearance/tg/students/${studentId}/action`, { action, remarks });

const hodAction = (studentId: string, action: string, remarks?: string) =>
  apiPost(tokens.hod, `/api/clearance/hod/students/${studentId}/action`, { action, remarks });

// ------------------------------------------------------------------- tests ---
check('Fixtures: logins, 8 subjects, FAC001 assignment, FAC002/FAC007 TG authority, empty inboxes', async () => {
  for (const [name, token] of Object.entries(tokens)) {
    if (!token) return `${name} login failed`;
  }
  if (C.subjects.length !== 8) return `expected 8 subjects, got ${C.subjects.length}`;
  const total = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM students WHERE session_id=$1 AND status='ACTIVE'`, [C.sessionId]
  );
  if (Number(total[0].n) !== 151) return `expected 151 active students, got ${total[0].n}`;
  for (const [label, token] of Object.entries(tokens)) {
    if (await unread(token) !== 0) return `${label} inbox is not empty`;
  }
  return true;
});

check('Security: anonymous 401, every role reads only its own inbox, unknown ids are 404', async () => {
  for (const path of ['/api/notifications', '/api/notifications/unread-count']) {
    const anon = await apiGet(null, path);
    if (anon.status !== 401) return `${path} anonymous: expected 401, got ${anon.status}`;
  }
  const anonReadAll = await apiPost(null, '/api/notifications/read-all');
  if (anonReadAll.status !== 401) return `read-all anonymous: expected 401, got ${anonReadAll.status}`;
  const anonReadOne = await apiPost(null, `/api/notifications/${crypto.randomUUID()}/read`);
  if (anonReadOne.status !== 401) return `read-one anonymous: expected 401, got ${anonReadOne.status}`;

  for (const [label, token] of Object.entries(tokens)) {
    const r = await apiGet(token, '/api/notifications');
    if (r.status !== 200) return `${label} list: expected 200, got ${r.status}`;
    if (r.body.pagination.total !== 0) return `${label} list should start empty`;
  }
  return true;
});

check('Faculty RETURN creates exactly one student notification with subject context', async () => {
  const res = await subjectAction(C.s1.id, 'RETURN', 'Marks mismatch');
  if (res.status !== 200) return `return ${res.status}: ${JSON.stringify(res.body)}`;

  const s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 1) return `expected 1 student notification, got ${s1Inbox.length}`;
  const n = s1Inbox[0];
  if (n.title !== 'Subject clearance needs correction') return `title ${n.title}`;
  if (n.kind !== 'ACTION_REQUIRED') return `kind ${n.kind}`;
  if (!n.message.includes('BCS301') || !n.message.includes('Marks mismatch')) return `message ${n.message}`;
  if (n.is_read !== false) return 'new notification is already read';
  if (n.entity_ref?.record_type !== 'SUBJECT' || n.entity_ref?.action !== 'RETURN') return `entity ${JSON.stringify(n.entity_ref)}`;
  if (n.entity_ref?.subject_code !== 'BCS301') return `subject code ${n.entity_ref?.subject_code}`;
  if (n.entity_ref?.url !== '/student') return `student url ${n.entity_ref?.url}`;
  if (await unread(tokens.fac001) !== 0) return 'faculty actor received its own notification';
  if (await unread(tokens.fac002) !== 0) return 'TG was notified for a faculty-only event';
  if (await unread(tokens.hod) !== 0) return 'HOD was notified for a faculty-only event';
  return true;
});

check('Faculty VERIFY creates a second notification; a failed repeat verify adds none', async () => {
  const res = await subjectAction(C.s1.id, 'VERIFY');
  if (res.status !== 200) return `verify ${res.status}: ${JSON.stringify(res.body)}`;
  let s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 2) return `expected 2 notifications, got ${s1Inbox.length}`;
  if (s1Inbox[0].kind !== 'VERIFIED') return `kind ${s1Inbox[0].kind}`;
  if (s1Inbox[0].entity_ref?.stage !== 'VERIFIED') return `stage ${s1Inbox[0].entity_ref?.stage}`;

  const repeat = await subjectAction(C.s1.id, 'VERIFY');
  if (repeat.status !== 409 || repeat.body?.code !== 'ALREADY_VERIFIED') {
    return `repeat verify: ${repeat.status} ${JSON.stringify(repeat.body)}`;
  }
  s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 2) return `notification written for a rolled-back action (${s1Inbox.length})`;
  return true;
});

check('TG VERIFY notifies the student only; the TG actor and co-TG receive nothing', async () => {
  const res = await tgAction(C.s1.id, 'VERIFY');
  if (res.status !== 200) return `tg verify ${res.status}: ${JSON.stringify(res.body)}`;
  const s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 3) return `expected 3 notifications, got ${s1Inbox.length}`;
  if (s1Inbox[0].title !== 'TG clearance verified') return `title ${s1Inbox[0].title}`;
  if (s1Inbox[0].entity_ref?.record_type !== 'TG') return `record type ${s1Inbox[0].entity_ref?.record_type}`;
  if (await unread(tokens.fac002) !== 0) return 'TG actor was notified';
  if (await unread(tokens.fac007) !== 0) return 'co-TG was notified for a TG action';
  return true;
});

check('TG FORWARD notifies the student and the HOD; other-section TG is excluded', async () => {
  const res = await tgAction(C.s1.id, 'FORWARD');
  if (res.status !== 200) return `forward ${res.status}: ${JSON.stringify(res.body)}`;

  const s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 4) return `expected 4 student notifications, got ${s1Inbox.length}`;
  if (s1Inbox[0].kind !== 'FORWARDED') return `student kind ${s1Inbox[0].kind}`;

  const hodInbox = await inbox(tokens.hod);
  if (hodInbox.length !== 1) return `expected 1 HOD notification, got ${hodInbox.length}`;
  if (hodInbox[0].title !== 'Clearance ready for HOD review') return `HOD title ${hodInbox[0].title}`;
  if (hodInbox[0].kind !== 'ACTION_REQUIRED') return `HOD kind ${hodInbox[0].kind}`;
  if (!hodInbox[0].message.includes('23AID001')) return `HOD message ${hodInbox[0].message}`;
  if (hodInbox[0].entity_ref?.url !== '/hod/students') return `HOD url ${hodInbox[0].entity_ref?.url}`;
  if (await unread(tokens.fac005) !== 0) return 'other-section TG received a section-A notification';
  if (await unread(tokens.fac002) !== 0) return 'forwarding TG notified itself';
  return true;
});

check('HOD APPROVE notifies the student and both TG authorities, never the HOD actor', async () => {
  const res = await hodAction(C.s1.id, 'APPROVE');
  if (res.status !== 200) return `approve ${res.status}: ${JSON.stringify(res.body)}`;

  const s1Inbox = await inbox(tokens.s1);
  if (s1Inbox.length !== 5) return `expected 5 student notifications, got ${s1Inbox.length}`;
  if (s1Inbox[0].title !== 'No dues cleared' || s1Inbox[0].kind !== 'APPROVED') {
    return `student approval ${s1Inbox[0].title}/${s1Inbox[0].kind}`;
  }

  for (const [label, token] of [['FAC002', tokens.fac002], ['FAC007', tokens.fac007]] as const) {
    const tgInbox = await inbox(token);
    if (tgInbox.length !== 1) return `${label} expected 1 notification, got ${tgInbox.length}`;
    if (tgInbox[0].title !== 'HOD approved a clearance') return `${label} title ${tgInbox[0].title}`;
    if (tgInbox[0].entity_ref?.url !== '/tg/students') return `${label} url ${tgInbox[0].entity_ref?.url}`;
  }

  const hodInbox = await inbox(tokens.hod);
  if (hodInbox.length !== 1) return `HOD actor notification count changed to ${hodInbox.length}`;
  if (await unread(tokens.fac005) !== 0) return 'other-section TG received an approval notification';
  if (await unread(tokens.fac001) !== 0) return 'faculty actor received an approval notification';
  return true;
});

check('Inbox API: counts, unread filter, ordering and pagination are exact', async () => {
  const list = await apiGet(tokens.s1, '/api/notifications?limit=10');
  if (list.status !== 200) return `list ${list.status}`;
  if (list.body.pagination.total !== 5 || list.body.pagination.pages !== 1) {
    return `pagination ${JSON.stringify(list.body.pagination)}`;
  }
  if (list.body.unread_count !== 5) return `unread_count ${list.body.unread_count}`;
  if (list.body.notifications.length !== 5) return `rows ${list.body.notifications.length}`;
  if (list.body.notifications[0].title !== 'No dues cleared') return `newest ${list.body.notifications[0].title}`;

  const unreadOnly = await apiGet(tokens.s1, '/api/notifications?unread=true');
  if (unreadOnly.body.pagination.total !== 5) return `unread filter ${unreadOnly.body.pagination.total}`;

  const hodList = await apiGet(tokens.hod, '/api/notifications');
  if (hodList.body.pagination.total !== 1 || hodList.body.unread_count !== 1) {
    return `HOD inbox ${hodList.body.pagination.total}/${hodList.body.unread_count}`;
  }
  const fac002List = await apiGet(tokens.fac002, '/api/notifications');
  if (fac002List.body.pagination.total !== 1) return `FAC002 inbox ${fac002List.body.pagination.total}`;
  const fac001List = await apiGet(tokens.fac001, '/api/notifications');
  if (fac001List.body.pagination.total !== 0) return `FAC001 inbox ${fac001List.body.pagination.total}`;
  return true;
});

check('Mark one read: owner succeeds, repeated marks are idempotent, unread count drops', async () => {
  const before = await inbox(tokens.s1);
  const target = before[0];
  const res = await apiPost(tokens.s1, `/api/notifications/${target.id}/read`);
  if (res.status !== 200) return `read ${res.status}: ${JSON.stringify(res.body)}`;
  if (res.body.notification.is_read !== true) return 'notification not marked read';
  if (res.body.unread_count !== 4) return `unread after read ${res.body.unread_count}`;

  const repeat = await apiPost(tokens.s1, `/api/notifications/${target.id}/read`);
  if (repeat.status !== 200 || repeat.body.unread_count !== 4) {
    return `repeat read ${repeat.status}/${repeat.body?.unread_count}`;
  }

  const unreadOnly = await apiGet(tokens.s1, '/api/notifications?unread=true');
  if (unreadOnly.body.pagination.total !== 4) return `unread filter after read ${unreadOnly.body.pagination.total}`;
  if (await unread(tokens.s1) !== 4) return 'unread-count endpoint disagrees';
  return true;
});

check('Ownership and validation: other users cannot mark or read someone else\'s notification', async () => {
  const s1Inbox = await inbox(tokens.s1);
  const unreadRow = s1Inbox.find((n: any) => !n.is_read);
  if (!unreadRow) return 'no unread student notification to test ownership';

  const foreign = await apiPost(tokens.hod, `/api/notifications/${unreadRow.id}/read`);
  if (foreign.status !== 404) return `foreign read: expected 404, got ${foreign.status}`;
  if (await unread(tokens.s1) !== 4) return 'foreign update changed the student unread count';

  const badId = await apiPost(tokens.s1, '/api/notifications/not-a-uuid/read');
  if (badId.status !== 400 || badId.body?.code !== 'INVALID_ID') {
    return `bad id: ${badId.status} ${JSON.stringify(badId.body)}`;
  }
  for (const qs of ['?page=0', '?limit=51', '?limit=x', '?unread=maybe']) {
    const r = await apiGet(tokens.s1, `/api/notifications${qs}`);
    if (r.status !== 400) return `${qs}: expected 400, got ${r.status}`;
  }
  const unknown = await apiPost(tokens.s1, `/api/notifications/${crypto.randomUUID()}/read`);
  if (unknown.status !== 404) return `unknown id: expected 404, got ${unknown.status}`;
  return true;
});

check('HOD RETURN on another student notifies that student and both TG authorities', async () => {
  const res = await hodAction(C.s2.id, 'RETURN', 'Fee receipt missing');
  if (res.status !== 200) return `HOD return ${res.status}: ${JSON.stringify(res.body)}`;

  const s2Inbox = await inbox(tokens.s2);
  if (s2Inbox.length !== 1) return `expected 1 S2 notification, got ${s2Inbox.length}`;
  if (s2Inbox[0].title !== 'No dues case returned') return `title ${s2Inbox[0].title}`;
  if (s2Inbox[0].kind !== 'ACTION_REQUIRED') return `kind ${s2Inbox[0].kind}`;
  if (!s2Inbox[0].message.includes('Fee receipt missing')) return `message ${s2Inbox[0].message}`;
  if (s2Inbox[0].entity_ref?.url !== '/student') return `url ${s2Inbox[0].entity_ref?.url}`;

  for (const [label, token] of [['FAC002', tokens.fac002], ['FAC007', tokens.fac007]] as const) {
    const tgInbox = await inbox(token);
    if (tgInbox.length !== 2) return `${label} expected 2 notifications, got ${tgInbox.length}`;
    if (!tgInbox.some((n: any) => n.title === 'HOD returned a clearance')) return `${label} return notification missing`;
    const n = tgInbox.find((row: any) => row.title === 'HOD returned a clearance');
    if (!n.message.includes('Fee receipt missing')) return `${label} reason missing`;
  }
  if (await unread(tokens.hod) !== 1) return 'HOD actor notified for its own return decision';
  return true;
});

check('HOD REJECT notifies the student and TG with the rejection reason', async () => {
  const res = await hodAction(C.s3.id, 'REJECT', 'Attendance deficiency');
  if (res.status !== 200) return `HOD reject ${res.status}: ${JSON.stringify(res.body)}`;

  const s3Inbox = await inbox(tokens.s3);
  if (s3Inbox.length !== 1) return `expected 1 S3 notification, got ${s3Inbox.length}`;
  if (s3Inbox[0].title !== 'No dues request rejected') return `title ${s3Inbox[0].title}`;
  if (s3Inbox[0].kind !== 'REJECTED') return `kind ${s3Inbox[0].kind}`;
  if (!s3Inbox[0].message.includes('Attendance deficiency')) return `message ${s3Inbox[0].message}`;

  for (const [label, token] of [['FAC002', tokens.fac002], ['FAC007', tokens.fac007]] as const) {
    const tgInbox = await inbox(token);
    if (tgInbox.length !== 3) return `${label} expected 3 notifications, got ${tgInbox.length}`;
    if (!tgInbox.some((n: any) => n.title === 'HOD rejected a clearance')) return `${label} rejection notification missing`;
  }
  return true;
});

check('TG BLOCK notifies the student and HOD, never the blocking TG or its co-TG', async () => {
  const res = await tgAction(C.s4.id, 'BLOCK', 'Hostel dues unresolved');
  if (res.status !== 200) return `TG block ${res.status}: ${JSON.stringify(res.body)}`;

  const s4Inbox = await inbox(tokens.s4);
  if (s4Inbox.length !== 1) return `expected 1 S4 notification, got ${s4Inbox.length}`;
  if (s4Inbox[0].title !== 'TG clearance blocked') return `title ${s4Inbox[0].title}`;
  if (s4Inbox[0].kind !== 'BLOCKED') return `kind ${s4Inbox[0].kind}`;
  if (!s4Inbox[0].message.includes('Hostel dues unresolved')) return `message ${s4Inbox[0].message}`;

  const hodInbox = await inbox(tokens.hod);
  if (hodInbox.length !== 2) return `expected 2 HOD notifications, got ${hodInbox.length}`;
  const blocked = hodInbox.find((n: any) => n.title === 'Clearance blocked by TG');
  if (!blocked) return 'HOD block notification missing';
  if (blocked.entity_ref?.url !== '/hod/students') return `HOD block url ${blocked.entity_ref?.url}`;
  if (await unread(tokens.fac002) !== 3) return 'blocking TG was notified for its own action';
  if (await unread(tokens.fac007) !== 3) return 'co-TG was notified for a TG action';
  return true;
});

check('Mark all read is user-scoped and leaves other inboxes untouched', async () => {
  const res = await apiPost(tokens.s1, '/api/notifications/read-all');
  if (res.status !== 200) return `read-all ${res.status}`;
  if (res.body.updated !== 4) return `updated ${res.body.updated}`;
  if (res.body.unread_count !== 0) return `unread ${res.body.unread_count}`;

  if (await unread(tokens.s1) !== 0) return 'student unread count not zero';
  const unreadOnly = await apiGet(tokens.s1, '/api/notifications?unread=true');
  if (unreadOnly.body.pagination.total !== 0) return `student unread filter ${unreadOnly.body.pagination.total}`;
  if (await unread(tokens.s2) !== 1) return 'S2 inbox was affected by S1 read-all';
  if (await unread(tokens.hod) !== 2) return 'HOD inbox was affected by student read-all';
  if (await unread(tokens.fac002) !== 3) return 'TG inbox was affected by student read-all';

  const facultyReadAll = await apiPost(tokens.fac001, '/api/notifications/read-all');
  if (facultyReadAll.status !== 200 || facultyReadAll.body.updated !== 0) {
    return `faculty read-all ${facultyReadAll.status}/${facultyReadAll.body?.updated}`;
  }
  return true;
});

check('Pagination: multi-page inbox preserves total, pages and ordering', async () => {
  const page1 = await apiGet(tokens.s1, '/api/notifications?page=1&limit=2');
  const page2 = await apiGet(tokens.s1, '/api/notifications?page=2&limit=2');
  const page3 = await apiGet(tokens.s1, '/api/notifications?page=3&limit=2');
  if (page1.body.pagination.total !== 5 || page1.body.pagination.pages !== 3) {
    return `pagination ${JSON.stringify(page1.body.pagination)}`;
  }
  if (page1.body.notifications.length !== 2 || page2.body.notifications.length !== 2 || page3.body.notifications.length !== 1) {
    return `page sizes ${page1.body.notifications.length}/${page2.body.notifications.length}/${page3.body.notifications.length}`;
  }
  const all = [...page1.body.notifications, ...page2.body.notifications, ...page3.body.notifications];
  const ids = new Set(all.map((n: any) => n.id));
  if (ids.size !== 5) return `duplicate pagination ids ${ids.size}`;
  for (let i = 1; i < all.length; i++) {
    if (new Date(all[i - 1].created_at).getTime() < new Date(all[i].created_at).getTime()) {
      return 'notifications are not newest-first';
    }
  }

  const hodPage1 = await apiGet(tokens.hod, '/api/notifications?page=1&limit=1');
  const hodPage2 = await apiGet(tokens.hod, '/api/notifications?page=2&limit=1');
  if (hodPage1.body.pagination.pages !== 2 || hodPage1.body.notifications.length !== 1 || hodPage2.body.notifications.length !== 1) {
    return `HOD pagination ${JSON.stringify(hodPage1.body.pagination)}`;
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
