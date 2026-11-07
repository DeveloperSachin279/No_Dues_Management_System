/**
 * Phase 3 integration tests — Excel Synchronization Engine.
 * Generates real .xlsx workbooks in-memory, drives the real HTTP API with
 * Faculty / TG / HOD / unauthorized actors, asserts DB state honestly.
 * Idempotent: fixtures restore deterministic credentials + wipe subject-scope data.
 */
import http from 'http';
import { AddressInfo } from 'net';
import * as XLSX from 'xlsx';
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

// ---------------------------------------------------------------- helpers ---
const HOD_PASSWORD = 'hod123';
const FAC_PASSWORD = 'fac123';
const STU_PASSWORD = 'student123';

/** Deterministic fixtures: reset credentials for every actor this suite needs,
 *  so results never depend on which tests ran before. */
async function fixtureReset(): Promise<void> {
  const hodHash = bcrypt.hashSync(HOD_PASSWORD, 10);
  const facHash = bcrypt.hashSync(FAC_PASSWORD, 10);
  const stuHash = bcrypt.hashSync(STU_PASSWORD, 10);
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`, [hodHash]);
  await db.query(`UPDATE users SET password_hash=$1, must_change_password=false WHERE username IN ('fac001','fac002','fac004')`, [facHash]);
  await db.query(
    `UPDATE users u SET password_hash=$1, must_change_password=false
       FROM students s WHERE s.user_id=u.id AND s.enrollment_number='23AID151'`,
    [stuHash]
  );
  // Test-scope DB cleanup: TG registry rows for the active session start empty.
  await db.query(`DELETE FROM tg_student_records WHERE session_id = (SELECT id FROM academic_sessions WHERE is_active LIMIT 1)`);
}
await fixtureReset();

async function login(identifier: string, password: string): Promise<{ token: string | null; mustChange: boolean }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  return { token: body?.token ?? null, mustChange: !!body?.user?.mustChangePassword };
}

let tokens: Record<string, string> = {};

async function uploadWorkbook(token: string, endpoint: string, buffer: Buffer, fields: Record<string, string> = {}):
  Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'workbook.xlsx');
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  let body: any = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

async function applyImport(token: string, importId: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/excel/imports/${importId}/apply`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
  let body: any = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

async function previewImport(token: string, importId: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/excel/imports/${importId}/preview`, {
    method: 'GET', headers: { Authorization: `Bearer ${token}` },
  });
  let body: any = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

function xlsxBuffer(rows: Array<Record<string, any>>, opts?: { titleRows?: string[]; secondSheetRows?: Array<Record<string, any>> }):
  Buffer {
  const wb = XLSX.utils.book_new();
  const aoa: any[][] = [];
  for (const t of opts?.titleRows ?? []) aoa.push([t, null, null, null, null, null, null, null, null, null, null, null]);
  const keys = Object.keys(rows[0] ?? {});
  aoa.push(keys);
  for (const r of rows) aoa.push(Object.values(r).map((v) => v));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
  if (opts?.secondSheetRows) {
    const keys2 = Object.keys(opts.secondSheetRows[0]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([keys2, ...opts.secondSheetRows.map((r) => Object.values(r))]), 'Secondary');
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

// faculty subject assignment context
interface AssignCtx { subjectId: string; sectionId: string; subjectCode: string; students: Array<{ id: string; enrollment_number: string }>; ownerEmployee: string; }
let A: AssignCtx;
let otherSubject: { subjectId: string; subjectCode: string };
let hodRowId: string;

async function cleanSubjectData(subjectId: string, sectionId: string): Promise<void> {
  // NOTE: excel_imports rows are intentionally RETAINED (audit_logs.import_ref FK;
  // they are legitimate history). Scenario buffers carry per-run stamps so the
  // content-hash dedupe never collides across test runs.
  await q(`DELETE FROM excel_column_mappings WHERE scope='FACULTY_SUBJECT' AND target_id=$1`, [subjectId]);
  await q(`DELETE FROM mst_records WHERE subject_id=$1`, [subjectId]);
  await q(`DELETE FROM assignment_records WHERE subject_id=$1`, [subjectId]);
  await q(`DELETE FROM student_subject_records WHERE subject_id=$1`, [subjectId]);
  await q(`DELETE FROM eligibility_results WHERE subject_id=$1`, [subjectId]);
  await q(`DELETE FROM subject_clearances WHERE subject_id=$1`, [subjectId]);
  // re-enable upcoming faculty stage states
  const sts = await q(`SELECT id FROM students WHERE section_id=$1 AND status='ACTIVE' LIMIT 8`, [sectionId]);
  for (const st of sts) {
    await db.query(
      `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
         VALUES ($1,$2,$3,$4,'DATA_PENDING',now())
       ON CONFLICT (student_id, subject_id) DO UPDATE SET faculty_stage='DATA_PENDING', stale_reason=NULL, verified_at=NULL`,
      [crypto.randomUUID(), st.id, subjectId, sectionId]
    );
    await db.query(
      `INSERT INTO eligibility_results (id, student_id, subject_id, policy_version_id, status)
       SELECT $1,$2,$3, s.current_policy_version_id, 'DATA_PENDING' FROM subjects s WHERE s.id=$3`,
      [crypto.randomUUID(), st.id, subjectId]
    );
  }
}

// ---------------------------------------------------------------- context ---
let importIds: string[] = [];
let regBuffer: Buffer; // Scenario 1's exact workbook bytes (reused for idempotency case)
const RUN_ID = Date.now().toString(36); // unique stamp per run → unique workbook hashes

// ++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++ tests +
check('fixtures: ownership/permissions resolved from live DB', async () => {
  const rows = await q(
    `SELECT fsa.subject_id, fsa.section_id, s.code AS subject_code, fp.employee_id
       FROM faculty_subject_assignments fsa
       JOIN subjects s   ON s.id  = fsa.subject_id
       JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
      WHERE fp.employee_id = 'FAC001'
      ORDER BY s.code LIMIT 2`
  );
  if (rows.length < 1) return 'FAC001 has no assignments';
  const chosen = rows[0];
  const students = await q(
    `SELECT id, enrollment_number FROM students WHERE section_id=$1 AND status='ACTIVE' ORDER BY enrollment_number LIMIT 8`,
    [chosen.section_id]
  );
  if (students.length < 8) return 'not enough students for fixture';
  A = { subjectId: chosen.subject_id, sectionId: chosen.section_id, subjectCode: chosen.subject_code, students, ownerEmployee: 'FAC001' };

  const other = await q(
    `SELECT fsa.subject_id, s.code AS subject_code FROM faculty_subject_assignments fsa
      JOIN subjects s ON s.id = fsa.subject_id
      JOIN faculty_profiles fp ON fp.id = fsa.faculty_id
      WHERE fp.employee_id = 'FAC004' AND fsa.subject_id <> $1 LIMIT 1`,
    [A.subjectId]
  );
  otherSubject = other[0];
  const hod = await q(`SELECT id FROM faculty_profiles WHERE employee_id='FAC001' LIMIT 1`);
  hodRowId = hod[0].id;

  await cleanSubjectData(A.subjectId, A.sectionId);
  return true;
});

check('fixture users can log in without forced rotation', async () => {
  const fac1 = await login('fac001', FAC_PASSWORD);
  const fac2 = await login('fac004', FAC_PASSWORD);
  const tg = await login('fac002', FAC_PASSWORD);
  const hod = await login('hod', HOD_PASSWORD);
  for (const [k, v] of Object.entries({ fac1, fac2, tg, hod })) {
    if (!v.token) return `${k} login failed`;
    if (v.mustChange) return `${k} forced-change not prepared`;
  }
  tokens = { fac1: fac1.token!, fac2: fac2.token!, tg: tg.token!, hod: hod.token! };
  return true;
});

check('Scenario 1: normal faculty workbook (standard headers) syncs', async () => {
  const rows = A.students.map((s, i) => ({
    'Enrollment No.': s.enrollment_number,
    'Student Name': `Name ${i} run ${RUN_ID}`,
    'MST1': 15 + i,
    'MST2': 18 - (i % 3),
    'Assignment 1': 8,
    'Assignment 2': i % 2 === 0 ? 9 : null,
  }));
  regBuffer = xlsxBuffer(rows);
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', regBuffer, {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  if (up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.status !== 'AWAITING_CONFIRM') return `expected AWAITING_CONFIRM, got ${up.body.status} (unresolved: ${JSON.stringify(up.body.unresolved)})`;
  importIds.push(up.body.importId);

  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200 || apply.body?.status !== 'COMPLETED') return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.changed < 8) return `expected >=8 changed students, got ${apply.body.counts.changed}`;

  const mst = await q(
    `SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`,
    [A.subjectId, A.students[0].id]
  );
  if (!mst[0] || Number(mst[0].marks_obtained) !== 15) return `MST1 not persisted: ${JSON.stringify(mst)}`;
  const eligibility = await q(
    `SELECT status FROM eligibility_results WHERE subject_id=$1 AND student_id=$2`,
    [A.subjectId, A.students[0].id]
  );
  if (!eligibility[0]) return 'eligibility recalculated row missing';
  return true;
});

check('Scenario 14: byte-identical file re-upload is a no-op (idempotency)', async () => {
  // EXACT same bytes as Scenario 1 by construction (same reference).
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', regBuffer, {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  if (up.status !== 200 || up.body?.duplicate !== true) return `expected duplicate/no-op, got ${up.status}: ${JSON.stringify(up.body)}`;
  return true;
});

check('Scenario 11/12: second upload with changed values updates only changed rows', async () => {
  const rows = A.students.map((s, i) => ({
    'Enrollment No.': s.enrollment_number,
    'MST1': i === 0 ? 20 : 15 + i,             // only student[0] changes (15→20)
    'MST2': 18 - (i % 3),
    'Assignment 1': 8,
    'Assignment 2': i % 2 === 0 ? 9 : null,
  }));
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  if (up.status !== 201) return `upload ${up.status}`;
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.changed !== 1) return `expected exactly 1 changed field, got ${apply.body.counts.changed}`;
  if (apply.body.counts.unchanged < 20) return `expected many unchanged, got ${apply.body.counts.unchanged}`;

  const mst = await q(
    `SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`,
    [A.subjectId, A.students[0].id]
  );
  if (Number(mst[0].marks_obtained) !== 20) return 'updated MST value not stored';
  const otherRow = await q(
    `SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`,
    [A.subjectId, A.students[1].id]
  );
  if (Number(otherRow[0].marks_obtained) !== 16) return 'unchanged student value was modified';
  return true;
});

check('Scenario 2/3: unrecognized columns gate the import behind the mapping step', async () => {
  const rows = [
    {
      'Enroll': A.students[0].enrollment_number,
      'MST 1': 17,
      'Totally Unknown KPI': 'hr-data',
    },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  if (up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.status !== 'AWAITING_MAPPING') return `expected AWAITING_MAPPING, got ${up.body.status} (unresolved: ${JSON.stringify(up.body.unresolved)})`;
  if (!JSON.stringify(up.body.unresolved).includes('Totally Unknown KPI')) return `unknown column not flagged: ${JSON.stringify(up.body.unresolved)}`;

  const preview = await previewImport(tokens.fac1, up.body.importId);
  if (preview.status !== 400) return `preview should be blocked before mapping, got ${preview.status}: ${JSON.stringify(preview.body)}`;

  // Confirm mapping: Enroll→enrollment_number, MST 1→MST1, unknown→IGNORE (persisted decision)
  const mp = await fetch(`${baseUrl}/api/excel/imports/${up.body.importId}/mapping`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.fac1}` },
    body: JSON.stringify({ mapping: { 0: 'enrollment_number', 1: 'MST1', 2: 'IGNORE' } }),
  });
  if (mp.status !== 200) return `mapping ${mp.status}: ${await mp.text()}`;

  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.changed !== 1) return `expected 1 changed (MST1 20→17 for first student), got ${JSON.stringify(apply.body.counts)}`;
  return true;
});

check('Scenario 4: saved mapping robotically reused for same workbook shape', async () => {
  // SAME headers as scenarios 2/3 (same signature) with different values:
  // confirmation from the previous upload must resolve everything automatically.
  const rows = [{ 'Enroll': A.students[1].enrollment_number, 'MST 1': 18, 'Totally Unknown KPI': 'irrelevant' }];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  if (up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.status !== 'AWAITING_CONFIRM') return `mapping not reused: ${up.body.status} (unresolved: ${JSON.stringify(up.body.unresolved)})`;
  if (up.body.mappingReused !== true) return 'expected mappingReused=true';
  return true;
});

check('Scenario 5: duplicate enrollment inside one file → later rows flagged invalid', async () => {
  const rows = [
    { 'Enrollment No.': A.students[0].enrollment_number, 'MST1': 21 },
    { 'Enrollment No.': A.students[0].enrollment_number, 'MST1': 22 },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.invalid !== 1) return `expected 1 invalid (dup), got ${JSON.stringify(apply.body.counts)}`;

  const mst = await q(`SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`, [A.subjectId, A.students[0].id]);
  if (Number(mst[0].marks_obtained) !== 21) return 'duplicate row overwrote first occurrence';
  return true;
});

check('Scenario 7: unknown student in workbook → invalid, never auto-created', async () => {
  const rows = [
    { 'Enrollment No.': '23AID999', 'MST1': 20 },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.invalid !== 1) return `expected 1 invalid student, got ${JSON.stringify(apply.body.counts)}`;
  const unknown = await q(
    `SELECT COUNT(*)::int AS n FROM mst_records m JOIN students s ON s.id=m.student_id WHERE s.enrollment_number='23AID999'`
  );
  if (unknown[0].n !== 0) return 'phantom student data inserted';
  return true;
});

check('Scenario 6: invalid marks value → INVALID field outcome, no write', async () => {
  const rows = [
    { 'Enrollment No.': A.students[2].enrollment_number, 'MST1': 'not-a-number' },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.invalid !== 1) return `expected invalid count 1, got ${JSON.stringify(apply.body.counts)}`;
  const detail = await q(
    `SELECT outcome, detail FROM excel_import_changes WHERE import_id=$1 AND field_name='MST1'`,
    [up.body.importId]
  );
  if (detail[0]?.outcome !== 'INVALID') return `change ledger didn't mark INVALID: ${JSON.stringify(detail)}`;
  return true;
});

check('Scenario 8: students absent from the workbook are reported, never deleted', async () => {
  const rows = [
    { 'Enrollment No.': A.students[0].enrollment_number, 'MST1': 19 },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.missing < 5) return `expected >=5 students missing from workbook, got ${JSON.stringify(apply.body.counts)}`;

  const stillThere = await q(
    `SELECT COUNT(*)::int AS n FROM mst_records WHERE subject_id=$1 AND student_id=$2`,
    [A.subjectId, A.students[4].id]
  );
  if (stillThere[0].n === 0) return 'data deleted for student absent from workbook';
  return true;
});

check('Scenario 16: multi-sheet workbook → best usable sheet selected automatically', async () => {
  const data = [{ 'Enrollment No.': A.students[3].enrollment_number, 'MST1': 16 }];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(data, {
    titleRows: [`INTERNAL REGISTRY v9 run ${RUN_ID}`],
    secondSheetRows: [{ 'Note': 'notes sheet, no student data' }],
  }), { subjectId: A.subjectId, sectionId: A.sectionId });
  if (up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.selectedSheetIndex !== 0) return `selected sheet index ${up.body.selectedSheetIndex}`;
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200 || apply.body.status !== 'COMPLETED') return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  return true;
});

check('Scenario 1b: blank/decorative rows ignored cleanly', async () => {
  const rows = [
    { 'Enrollment No.': A.students[5].enrollment_number, 'MST1': 11 },
    { 'Enrollment No.': '', 'MST1': null, 'Assignment 1': null },
    { 'Enrollment No.': A.students[6].enrollment_number, 'MST1': 12 },
  ];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.changed !== 2) return `expected 2 changed, got ${JSON.stringify(apply.body.counts)}`;
  return true;
});

// ------------------------------------------------------------------ TG scope ---
check('Scenario B: TG workbook syncs TG-owned fields only', async () => {
  const before = await q(
    `SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`,
    [A.subjectId, A.students[0].id]
  );

  const rows = [
    {
      'Enrollment No.': A.students[0].enrollment_number,
      'Overall Attendance': 88.5,
      'Fees Status': 'PAID',
      'Library Dues': 0,
      'Hostel Dues': 250,
      'TG Remarks': 'verified on visit',
    },
    { 'Enrollment No.': A.students[1].enrollment_number, 'Overall Attendance': 92.0, 'Fees Status': 'PENDING' },
  ];
  const up = await uploadWorkbook(tokens.tg, '/api/excel/tg/upload', xlsxBuffer(rows, {
    titleRows: [`TG CONSOLIDATED REGISTER run ${RUN_ID}`],
  }));
  if (up.status !== 201) return `upload ${up.status}: ${JSON.stringify(up.body)}`;
  if (up.body.status !== 'AWAITING_CONFIRM') return `TG mapping auto-fail: ${JSON.stringify(up.body)}`;

  const apply = await applyImport(tokens.tg, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.changed < 4) return `expected >=4 changed TG fields, got ${JSON.stringify(apply.body.counts)}`;

  const after = await q(
    `SELECT erp_attendance_pct, fees_cleared, library_dues, hostel_dues, tg_remarks
       FROM tg_student_records WHERE student_id=$1`,
    [A.students[0].id]
  );
  const rec = after[0];
  if (!rec) return 'tg_student_records row missing';
  if (Number(rec.erp_attendance_pct) !== 88.5) return `pct wrong: ${rec.erp_attendance_pct}`;
  if (rec.fees_cleared !== true) return `fees_cleared wrong: ${rec.fees_cleared}`;
  if (Number(rec.hostel_dues) !== 250) return `hostel dues wrong: ${rec.hostel_dues}`;
  if (rec.tg_remarks !== 'verified on visit') return 'remarks wrong';

  // faculty-owned subject data untouched by the TG import:
  const mstAfter = await q(
    `SELECT marks_obtained FROM mst_records WHERE subject_id=$1 AND student_id=$2 AND exam_name='MST1'`,
    [A.subjectId, A.students[0].id]
  );
  if (Number(mstAfter[0]?.marks_obtained ?? -1) !== Number(before[0]?.marks_obtained ?? -2)) {
    return 'TG upload modified faculty-owned subject data!';
  }
  return true;
});

check('Scenario B2: TG uploading rows for non-assigned students → INVALID (no silent data change)', async () => {
  // 23AID105 belongs to section B; TG (fac002) is assigned section A only.
  const rows = [{ 'Enrollment No.': '23AID105', 'Fees Status': 'PAID' }];
  const up = await uploadWorkbook(tokens.tg, '/api/excel/tg/upload', xlsxBuffer(rows, {
    titleRows: [`TG run ${RUN_ID}`],
  }));
  const apply = await applyImport(tokens.tg, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.counts.invalid !== 1) return `expected 1 invalid (unassigned), got ${JSON.stringify(apply.body.counts)}`;
  const noWrite = await q(
    `SELECT COUNT(*)::int AS n
       FROM tg_student_records r JOIN students s ON s.id = r.student_id
      WHERE s.enrollment_number='23AID105'`
  );
  if (noWrite[0].n !== 0) return `rogue TG write leaked (${noWrite[0].n} rows)`;
  return true;
});

// ------------------------------------------------------- staleness + history ---
check('Scenario 20: data change marks previously-verified clearance as stale', async () => {
  // simulate faculty verification done earlier for students[0]×subject
  await q(
    `UPDATE subject_clearances SET faculty_stage='VERIFIED', verified_at=now(), verified_by=(SELECT user_id FROM faculty_profiles WHERE employee_id='FAC001')
      WHERE student_id=$1 AND subject_id=$2`,
    [A.students[0].id, A.subjectId]
  );
  const rows = [{ 'Enrollment No.': A.students[0].enrollment_number, 'MST1': 24 }];
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), {
    subjectId: A.subjectId, sectionId: A.sectionId,
  });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  if (apply.body.staleRecords !== 1) return `expected 1 stale record, got ${apply.body.staleRecords}`;

  const cl = await q(`SELECT stale_reason, faculty_stage FROM subject_clearances WHERE student_id=$1 AND subject_id=$2`, [A.students[0].id, A.subjectId]);
  if (!cl[0]?.stale_reason) return `stale_reason missing: ${JSON.stringify(cl)}`;
  if (cl[0].faculty_stage !== 'VERIFIED') return 'stage should stay VERIFIED until re-verification (not lose state)';
  const ledger = await q(`SELECT action FROM approval_actions WHERE record_id=$1 AND action='STALE_MARKED' AND student_id=$2`, [A.subjectId, A.students[0].id]);
  if (ledger.length === 0) return 'approval_actions stale event missing';
  return true;
});

check('History + detail endpoints expose imports with change ledger', async () => {
  const h = await fetch(`${baseUrl}/api/excel/imports`, { headers: { Authorization: `Bearer ${tokens.fac1}` } });
  const hj = await h.json();
  if (!Array.isArray(hj.imports) || hj.imports.length === 0) return 'history empty';
  const last = hj.imports[0];
  const d = await fetch(`${baseUrl}/api/excel/imports/${last.id}`, { headers: { Authorization: `Bearer ${tokens.fac1}` } });
  const dj = await d.json();
  if (!Array.isArray(dj.changes)) return 'changes missing';
  if (dj.import.id !== last.id) return 'detail mismatch';
  return true;
});

check('Double-apply of one import rejected (ALREADY_APPLIED)', async () => {
  const first = importIds[0];
  const again = await applyImport(tokens.fac1, first);
  if (again.status === 200) return `double apply allowed — ${JSON.stringify(again.body)}`;
  if (![400, 409, 500].includes(again.status)) return `unexpected status ${again.status}`;
  return true;
});

check('Concurrency: two imports for different subjects applied in parallel complete safely', async () => {
  // Two DISTINCT subjects (any owners): distinct targets → distinct advisory locks.
  const subs = await q<{ subject_id: string; section_id: string; subject_code: string }>(
    `SELECT DISTINCT ON (fsa.subject_id) fsa.subject_id, fsa.section_id, s.code AS subject_code
       FROM faculty_subject_assignments fsa
       JOIN subjects s ON s.id = fsa.subject_id
      WHERE fsa.subject_id <> $1
      ORDER BY fsa.subject_id, fsa.section_id`,
    [A.subjectId]
  );
  if (subs.length < 2) return 'need 2 assignments for concurrency test';
  const [s1, s2] = subs;
  if (s1.subject_id === s2.subject_id) return 'fixtures picked the same subject twice';

  await cleanSubjectData(s1.subject_id, s1.section_id);
  await cleanSubjectData(s2.subject_id, s2.section_id);

  const students1 = await q(`SELECT id, enrollment_number FROM students WHERE section_id=$1 AND status='ACTIVE' ORDER BY enrollment_number LIMIT 8`, [s1.section_id]);
  const students2 = await q(`SELECT id, enrollment_number FROM students WHERE section_id=$1 AND status='ACTIVE' ORDER BY enrollment_number LIMIT 8`, [s2.section_id]);

  const up1 = await uploadWorkbook(tokens.hod, '/api/excel/faculty/upload',
    xlsxBuffer(students1.map((s, i) => ({ 'Enrollment No.': s.enrollment_number, 'MST1': 15 + i })), { titleRows: [`NDMS run ${RUN_ID} a`] }),
    { subjectId: s1.subject_id });
  const up2 = await uploadWorkbook(tokens.hod, '/api/excel/faculty/upload',
    xlsxBuffer(students2.map((s, i) => ({ 'Enrollment No.': s.enrollment_number, 'MST1': 20 - i })), { titleRows: [`NDMS run ${RUN_ID} b`] }),
    { subjectId: s2.subject_id });
  if (up1.status !== 201 || up2.status !== 201) return `uploads failed ${up1.status}/${up2.status}: ${JSON.stringify(up1.body)} ${JSON.stringify(up2.body)}`;

  const [a1, a2] = await Promise.all([
    applyImport(tokens.hod, up1.body.importId),
    applyImport(tokens.hod, up2.body.importId),
  ]);
  if (a1.status !== 200 || a2.status !== 200) return `parallel apply ${a1.status}/${a2.status}: ${JSON.stringify(a1.body || {})} ${JSON.stringify(a2.body || {})}`;

  const c1 = await q(`SELECT COUNT(*)::int AS n FROM mst_records WHERE subject_id=$1`, [s1.subject_id]);
  const c2 = await q(`SELECT COUNT(*)::int AS n FROM mst_records WHERE subject_id=$1`, [s2.subject_id]);
  if (c1[0].n !== students1.length || c2[0].n !== students2.length) {
    return `rows missing under concurrency (${c1[0].n}/${students1.length}, ${c2[0].n}/${students2.length})`;
  }
  return true;
});

check('Security: faculty cannot upload for a subject they do not teach', async () => {
  const up = await uploadWorkbook(tokens.fac2, '/api/excel/faculty/upload',
    xlsxBuffer([{ 'Enrollment No.': A.students[0].enrollment_number, 'MST1': 10 }]),
    { subjectId: A.subjectId });
  if (up.status !== 403) return `expected 403 for unassigned faculty upload, got ${up.status}: ${JSON.stringify(up.body)}`;
  return true;
});

check('Security: student token is role-rejected on the excel namespace', async () => {
  const st = await login('23aid151', STU_PASSWORD);
  if (!st.token) return 'student login failed';
  const r = await fetch(`${baseUrl}/api/excel/imports`, { headers: { Authorization: `Bearer ${st.token}` } });
  if (r.status !== 403) return `expected 403 for student on /excel/imports, got ${r.status}`;
  return true;
});

check('Performance sanity: section-wide (~100-row) workbook syncs within scale budget', async () => {
  const students = await q(`SELECT id, enrollment_number FROM students WHERE section_id=$1 AND status='ACTIVE' ORDER BY enrollment_number LIMIT 100`, [A.sectionId]);
  const t0 = Date.now();
  const rows = students.map((s, i) => ({ 'Enrollment No.': s.enrollment_number, 'MST1': 10 + (i % 10) }));
  const up = await uploadWorkbook(tokens.fac1, '/api/excel/faculty/upload', xlsxBuffer(rows, {
    titleRows: [`NDMS run ${RUN_ID}`],
  }), { subjectId: A.subjectId, sectionId: A.sectionId });
  const apply = await applyImport(tokens.fac1, up.body.importId);
  const ms = Date.now() - t0;
  if (apply.status !== 200) return `apply ${apply.status}: ${JSON.stringify(apply.body)}`;
  console.log(`  (${students.length}-row sync took ${ms}ms)`);
  if (ms > 15000) return `import took ${ms}ms — investigate batching before scale-out`;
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
