/**
 * Phase 5 integration tests — TG (Teacher Guardian) workspace.
 * Real HTTP server + real Postgres data. All fixtures are isolated to FAC005's
 * TG section (B) and rebuilt at the start of every run. FAC002 (TG section A)
 * is used for cross-section denial checks.
 */
import http from 'http';
import { AddressInfo } from 'net';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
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

async function apiPost(token: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function uploadWorkbook(token: string, endpoint: string, buffer: Buffer):
  Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'tg-workbook.xlsx'
  );
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function previewImport(token: string, importId: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/excel/imports/${importId}/preview`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function applyImport(token: string, importId: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/excel/imports/${importId}/apply`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function xlsxBuffer(rows: Array<Record<string, any>>): Buffer {
  const wb = XLSX.utils.book_new();
  const aoa: any[][] = [[`TG consolidated register run ${RUN_ID}`]];
  const keys = Object.keys(rows[0] ?? {});
  aoa.push(keys);
  for (const r of rows) aoa.push(Object.values(r));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'TG');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

// ---------------------------------------------------------------- fixtures ---
interface Ctx {
  sessionId: string;
  sectionBId: string;
  sectionAId: string;
  students: Array<{ id: string; enrollment_number: string; full_name: string; section_id: string }>;
  fac005ProfileId: string;
  fac005UserId: string;
}
let C: Ctx;
let tokens: { fac5: string; fac2: string; hod: string; student: string };
let studentIds: string[];

async function fixtureSetup(): Promise<void> {
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac002','fac005')`,
    [facHash]
  );
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [bcrypt.hashSync(HOD_PASSWORD, 10)]);
  await db.query(
    `UPDATE users u SET password_hash=$1, must_change_password=false
       FROM students s WHERE s.user_id=u.id AND s.enrollment_number='23AID001'`,
    [bcrypt.hashSync(STU_PASSWORD, 10)]
  );

  const session = await q<{ id: string }>(`SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`);
  if (session.length === 0) throw new Error('fixture: no active academic session');
  const sessionId = session[0].id;

  const sections = await q<{ id: string; name: string }>(
    `SELECT DISTINCT sec.id, sec.name
       FROM sections sec JOIN students st ON st.section_id = sec.id
      WHERE st.session_id = $1 AND st.status = 'ACTIVE'`,
    [sessionId]
  );
  const sectionB = sections.find((s) => s.name === 'B');
  const sectionA = sections.find((s) => s.name === 'A');
  if (!sectionB || !sectionA) throw new Error('fixture: sections A/B missing');

  const students = await q<Ctx['students'][number]>(
    `SELECT id, enrollment_number, full_name, section_id
       FROM students
      WHERE section_id = $1 AND status = 'ACTIVE'
      ORDER BY enrollment_number`,
    [sectionB.id]
  );
  if (students.length !== 75) throw new Error(`fixture: expected 75 section-B students, got ${students.length}`);
  studentIds = students.map((s) => s.id);

  const fac5 = await q<{ profile_id: string; user_id: string }>(
    `SELECT fp.id AS profile_id, fp.user_id
       FROM faculty_profiles fp WHERE fp.employee_id='FAC005'`
  );
  if (fac5.length === 0) throw new Error('fixture: FAC005 missing');
  C = {
    sessionId,
    sectionBId: sectionB.id,
    sectionAId: sectionA.id,
    students,
    fac005ProfileId: fac5[0].profile_id,
    fac005UserId: fac5[0].user_id,
  };

  // Clean slate for the TG-owned registry in this section.
  await q(`DELETE FROM tg_student_records WHERE student_id = ANY($1::uuid[])`, [studentIds]);
  await q(`DELETE FROM tg_clearances WHERE student_id = ANY($1::uuid[]) AND session_id = $2`, [studentIds, sessionId]);

  // Student 1 — fully complete TG record (80% ERP attendance, no dues).
  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 80, 80.00, TRUE, 0, 0, 0, 0, 'all clear', now(), now())`,
    [studentIds[0], sessionId]
  );

  // Student 2 — partial TG record with an outstanding library due.
  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present, erp_attendance_pct,
        fees_cleared, library_dues, hostel_dues, transport_dues, other_dues, tg_remarks, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 100, 60, 60.00, FALSE, 500, NULL, 0, NULL, 'library pending', now(), now())`,
    [studentIds[1], sessionId]
  );
}

await fixtureSetup();
tokens = {
  fac5: (await login('fac005', FAC_PASSWORD))!,
  fac2: (await login('fac002', FAC_PASSWORD))!,
  hod: (await login('hod', HOD_PASSWORD))!,
  student: (await login('23aid001', STU_PASSWORD))!,
};

let tgImportId = '';
const tgTargets = [10, 11, 12].map((i) => C.students[i].id);

// ------------------------------------------------------------------- tests ---
check('fixtures: real logins + FAC005 resolved as TG for section B', async () => {
  if (!tokens.fac5 || !tokens.fac2 || !tokens.hod || !tokens.student) return 'one or more logins failed';
  const authority = await q(
    `SELECT 1 FROM tg_section_assignments WHERE tg_id=$1 AND section_id=$2 AND session_id=$3`,
    [C.fac005ProfileId, C.sectionBId, C.sessionId]
  );
  if (authority.length === 0) return 'FAC005 lacks TG authority over section B';
  return true;
});

check('Role alignment: TG role is granted to the real TG authorities only', async () => {
  const rows = await q<{ employee_id: string; has_tg: boolean }>(
    `SELECT fp.employee_id,
            EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
                     WHERE ur.user_id=fp.user_id AND r.name='TG') AS has_tg
       FROM faculty_profiles fp
      WHERE fp.employee_id IN ('FAC001','FAC002','FAC003','FAC005','FAC007')
      ORDER BY fp.employee_id`
  );
  const map = Object.fromEntries(rows.map((r) => [r.employee_id, r.has_tg]));
  if (!map.FAC002 || !map.FAC005 || !map.FAC007) return `TG role missing: ${JSON.stringify(map)}`;
  if (map.FAC001 || map.FAC003) return `stale TG role still granted: ${JSON.stringify(map)}`;
  return true;
});

check('Overview: FAC005 sees only section B with honest completeness/dues totals', async () => {
  const r = await apiGet(tokens.fac5, '/api/tg/overview');
  if (r.status !== 200) return `overview ${r.status}: ${JSON.stringify(r.body)}`;
  const t = r.body.totals;
  if (t.students !== 75) return `expected 75 students, got ${t.students}`;
  if (t.data_complete !== 1) return `expected 1 complete, got ${t.data_complete}`;
  if (t.data_partial !== 1) return `expected 1 partial, got ${t.data_partial}`;
  if (t.data_missing !== 73) return `expected 73 missing, got ${t.data_missing}`;
  if (t.fees_cleared !== 1) return `expected 1 fees-cleared, got ${t.fees_cleared}`;
  if (t.outstanding !== 1) return `expected 1 outstanding, got ${t.outstanding}`;
  if (Number(t.total_dues) !== 500) return `expected total dues 500, got ${t.total_dues}`;
  if (r.body.sections.length !== 1 || r.body.sections[0].name !== 'B') {
    return `expected only section B, got ${JSON.stringify(r.body.sections)}`;
  }
  if (r.body.explicit_students !== 0) return `expected 0 explicit students, got ${r.body.explicit_students}`;
  return true;
});

check('Roster: per-student completeness, attendance and dues from the central DB', async () => {
  const r = await apiGet(tokens.fac5, '/api/tg/students');
  if (r.status !== 200) return `roster ${r.status}: ${JSON.stringify(r.body)}`;
  if (r.body.students.length !== 75) return `expected 75 students, got ${r.body.students.length}`;
  const s1 = r.body.students.find((s: any) => s.id === studentIds[0]);
  const s2 = r.body.students.find((s: any) => s.id === studentIds[1]);
  if (!s1 || !s2) return 'seeded students missing from roster';
  if (s1.data_status !== 'COMPLETE') return `s1 expected COMPLETE, got ${s1.data_status}`;
  if (Number(s1.erp_attendance_pct) !== 80) return `s1 attendance ${s1.erp_attendance_pct}`;
  if (Number(s1.total_dues) !== 0 || s1.fees_cleared !== true) return 's1 dues/fees mismatch';
  if (s2.data_status !== 'PARTIAL') return `s2 expected PARTIAL, got ${s2.data_status}`;
  if (Number(s2.total_dues) !== 500) return `s2 total dues ${s2.total_dues}`;
  if (Number(s2.erp_attendance_pct) !== 60) return `s2 attendance ${s2.erp_attendance_pct}`;
  if (r.body.summary.complete !== 1 || r.body.summary.partial !== 1 || r.body.summary.missing !== 73) {
    return `summary mismatch: ${JSON.stringify(r.body.summary)}`;
  }
  if (r.body.summary.outstanding !== 1) return `outstanding ${r.body.summary.outstanding}`;
  return true;
});

check('Roster filters: data status, dues status and search operate on real rows', async () => {
  const complete = await apiGet(tokens.fac5, '/api/tg/students?data=COMPLETE');
  if (complete.body.students.length !== 1 || complete.body.students[0].id !== studentIds[0]) {
    return 'COMPLETE filter mismatch';
  }
  const missing = await apiGet(tokens.fac5, '/api/tg/students?data=MISSING');
  if (missing.body.students.length !== 73) return `MISSING filter got ${missing.body.students.length}`;
  const outstanding = await apiGet(tokens.fac5, '/api/tg/students?dues=OUTSTANDING');
  if (outstanding.body.students.length !== 1 || outstanding.body.students[0].id !== studentIds[1]) {
    return 'OUTSTANDING filter mismatch';
  }
  const cleared = await apiGet(tokens.fac5, '/api/tg/students?dues=CLEARED');
  if (cleared.body.students.length !== 1 || cleared.body.students[0].id !== studentIds[0]) {
    return 'CLEARED filter mismatch';
  }
  const search = await apiGet(tokens.fac5, `/api/tg/students?q=${C.students[0].enrollment_number}`);
  if (search.body.students.length !== 1 || search.body.students[0].id !== studentIds[0]) {
    return 'enrollment search mismatch';
  }
  return true;
});

check('Student detail: COMPLETE student exposes TG record, clearance and subject summary', async () => {
  const d = await apiGet(tokens.fac5, `/api/tg/students/${studentIds[0]}`);
  if (d.status !== 200) return `detail ${d.status}: ${JSON.stringify(d.body)}`;
  if (d.body.student.enrollment_number !== C.students[0].enrollment_number) return 'student mismatch';
  if (d.body.tg_record.data_status !== 'COMPLETE') return `data_status ${d.body.tg_record.data_status}`;
  if (Number(d.body.tg_record.effective_pct) !== 80) return `effective pct ${d.body.tg_record.effective_pct}`;
  if (Number(d.body.tg_record.total_dues) !== 0) return `total dues ${d.body.tg_record.total_dues}`;
  if (d.body.tg_clearance?.tg_stage !== 'NOT_STARTED') return `tg_stage ${d.body.tg_clearance?.tg_stage}`;
  if (!Array.isArray(d.body.subjects)) return 'subjects missing';
  if (d.body.summary.subjects_total !== d.body.subjects.length) return 'subjects summary mismatch';
  return true;
});

check('Student detail: PARTIAL student reports outstanding dues honestly', async () => {
  const d = await apiGet(tokens.fac5, `/api/tg/students/${studentIds[1]}`);
  if (d.status !== 200) return `detail ${d.status}`;
  if (d.body.tg_record.data_status !== 'PARTIAL') return `data_status ${d.body.tg_record.data_status}`;
  if (Number(d.body.tg_record.total_dues) !== 500) return `total dues ${d.body.tg_record.total_dues}`;
  if (d.body.tg_record.fees_cleared !== false) return 'fees_cleared should be false';
  return true;
});

check('Security: FAC002 (TG section A) cannot read section B roster students or detail', async () => {
  const roster = await apiGet(tokens.fac2, '/api/tg/students');
  if (roster.status !== 200) return `roster ${roster.status}`;
  if (roster.body.students.length !== 76) return `expected 76 section-A students, got ${roster.body.students.length}`;
  if (roster.body.students.some((s: any) => s.section_id === C.sectionBId)) {
    return 'section-B student leaked into FAC002 roster';
  }
  const detail = await apiGet(tokens.fac2, `/api/tg/students/${studentIds[0]}`);
  if (detail.status !== 403) return `cross-section detail expected 403, got ${detail.status}`;
  return true;
});

check('HOD: department-wide view covers all 151 students and 2 sections', async () => {
  const active = await q<{ n: string }>(
    `SELECT count(*)::text AS n FROM students WHERE session_id=$1 AND status='ACTIVE'`,
    [C.sessionId]
  );
  const expected = Number(active[0].n);
  if (expected !== 151) return `fixture drift: expected 151 active students, found ${expected}`;

  const overview = await apiGet(tokens.hod, '/api/tg/overview');
  if (overview.status !== 200) return `overview ${overview.status}: ${JSON.stringify(overview.body)}`;
  if (overview.body.totals.students !== 151) return `HOD total ${overview.body.totals.students}`;
  if (overview.body.sections.length !== 2) return `expected 2 sections, got ${overview.body.sections.length}`;

  const roster = await apiGet(tokens.hod, '/api/tg/students');
  if (roster.status !== 200) return `roster ${roster.status}`;
  if (roster.body.students.length !== 151) return `HOD roster ${roster.body.students.length}`;

  const detail = await apiGet(tokens.hod, `/api/tg/students/${studentIds[0]}`);
  if (detail.status !== 200) return `HOD detail expected 200, got ${detail.status}`;
  return true;
});

check('Security: student token and anonymous requests are rejected', async () => {
  const asStudent = await apiGet(tokens.student, '/api/tg/overview');
  if (asStudent.status !== 403) return `student expected 403, got ${asStudent.status}`;
  const anon = await fetch(`${baseUrl}/api/tg/overview`);
  if (anon.status !== 401) return `anonymous expected 401, got ${anon.status}`;
  return true;
});

check('TG Excel: FAC005 upload is parsed with all TG columns auto-mapped', async () => {
  const rows = tgTargets.map((_, i) => {
    const s = C.students[10 + i];
    return {
      'Enrollment No.': s.enrollment_number,
      'Total Held': 120,
      'Total Present': 90,
      'Fees Cleared': 'Yes',
      'Library Dues': 0,
      'Hostel Dues': 0,
      'Transport Dues': 0,
      'Other Dues': 0,
      'TG Remarks': `TG sync ${RUN_ID}`,
    };
  });
  const up = await uploadWorkbook(tokens.fac5, '/api/excel/tg/upload', xlsxBuffer(rows));
  if (up.status !== 200 && up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.status !== 'AWAITING_CONFIRM') {
    return `expected AWAITING_CONFIRM, got ${up.body.status} (unresolved ${JSON.stringify(up.body.unresolved)})`;
  }
  if (!up.body.importId) return 'no importId returned';
  tgImportId = up.body.importId;
  return true;
});

check('TG Excel: preview contains only TG-owned fields (no subject writes)', async () => {
  if (!tgImportId) return 'no import from previous case';
  const p = await previewImport(tokens.fac5, tgImportId);
  if (p.status !== 200) return `preview ${p.status}: ${JSON.stringify(p.body)}`;
  const allowed = new Set([
    'enrollment_number', 'student_name', 'erp_attendance_total', 'erp_attendance_present',
    'erp_attendance_pct', 'fees_cleared', 'library_dues', 'hostel_dues', 'transport_dues',
    'other_dues', 'tg_remarks',
  ]);
  for (const row of p.body.rows) {
    for (const f of row.fields) {
      if (!allowed.has(f.field)) return `unexpected TG-scope field ${f.field}`;
    }
  }
  if (p.body.counts.new < 3) return `expected >=3 new TG rows, got ${p.body.counts.new}`;
  return true;
});

check('Security: another TG cannot preview or apply FAC005\'s pending import', async () => {
  if (!tgImportId) return 'no import from previous case';
  const preview = await previewImport(tokens.fac2, tgImportId);
  if (preview.status !== 403) return `cross-TG preview expected 403, got ${preview.status}`;
  const apply = await applyImport(tokens.fac2, tgImportId);
  if (apply.status !== 403) return `cross-TG apply expected 403, got ${apply.status}`;
  return true;
});

check('TG Excel: apply writes real TG records (3 missing students become COMPLETE)', async () => {
  if (!tgImportId) return 'no import from previous case';
  const applied = await applyImport(tokens.fac5, tgImportId);
  if (applied.status !== 200) return `apply ${applied.status}: ${JSON.stringify(applied.body)}`;
  if (applied.body.status !== 'COMPLETED') return `status ${applied.body.status}`;
  if (applied.body.counts.changed < 18) return `expected >=18 field changes, got ${applied.body.counts.changed}`;
  if (applied.body.counts.invalid !== 0) return `unexpected invalid fields: ${applied.body.counts.invalid}`;

  const rows = await q(
    `SELECT student_id, erp_attendance_total, erp_attendance_present, fees_cleared,
            library_dues, hostel_dues, transport_dues, other_dues, tg_remarks
       FROM tg_student_records WHERE student_id = ANY($1::uuid[]) AND session_id = $2`,
    [tgTargets, C.sessionId]
  );
  if (rows.length !== 3) return `expected 3 TG records, got ${rows.length}`;
  for (const r of rows) {
    if (Number(r.erp_attendance_total) !== 120 || Number(r.erp_attendance_present) !== 90) {
      return 'attendance values not stored';
    }
    if (r.fees_cleared !== true) return 'fees_cleared not stored';
    if (Number(r.library_dues) !== 0 || Number(r.hostel_dues) !== 0 ||
        Number(r.transport_dues) !== 0 || Number(r.other_dues) !== 0) {
      return 'dues values not stored';
    }
    if (r.tg_remarks !== `TG sync ${RUN_ID}`) return 'remarks not stored';
  }
  return true;
});

check('TG Excel: post-apply overview/roster reflect the synchronized state', async () => {
  const overview = await apiGet(tokens.fac5, '/api/tg/overview');
  if (overview.status !== 200) return `overview ${overview.status}`;
  const t = overview.body.totals;
  if (t.data_complete !== 4) return `expected 4 complete, got ${t.data_complete}`;
  if (t.data_partial !== 1) return `expected 1 partial, got ${t.data_partial}`;
  if (t.data_missing !== 70) return `expected 70 missing, got ${t.data_missing}`;
  if (t.fees_cleared !== 4) return `expected 4 fees cleared, got ${t.fees_cleared}`;

  const roster = await apiGet(tokens.fac5, '/api/tg/students?data=COMPLETE');
  if (roster.status !== 200) return `roster ${roster.status}`;
  const ids = new Set(roster.body.students.map((s: any) => s.id));
  for (const id of tgTargets) if (!ids.has(id)) return 'synchronized student missing from COMPLETE roster';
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
