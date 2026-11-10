/**
 * Phase 12 QA — 151 → 310 student load test (real HTTP, real Postgres, real Excel).
 *
 * Steps:
 *   1. Assert the seeded 151-student baseline (76 A / 75 B).
 *   2. Measure the HOD/reports/admin read endpoints at 151 in this process.
 *   3. Insert 159 synthetic students (84 A + 75 B) with STUDENT accounts.
 *   4. Upload + apply a 160-row BCS301-A workbook as FAC001 and a 150-row
 *      BCS301-B workbook as FAC002 through the real Excel routes.
 *   5. Seed realistic TG / HOD / subject workflow rows for the synthetic students.
 *   6. Measure the same endpoints at 310 and record baseline-vs-load ratios.
 *   7. Clean up synthetic students/users and their workflow rows.
 *
 * Cleanup note: the two imports are intentionally left in `excel_imports`.
 * `audit_logs.import_ref` references them and the audit ledger is append-only
 * (DB trigger), so deleting the imports would either violate the FK or require
 * mutating the audit trail. The workbook change ledgers for the 151 real
 * students are therefore retained as ordinary import history; only rows that
 * reference synthetic students are removed.
 *
 * Run: npm run test:load
 * Optional: LOAD_ITERATIONS=15 npm run test:load
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { AddressInfo } from 'net';
import { performance } from 'perf_hooks';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import db from '../db/db.js';

process.env.RUN_AS_SERVER = '0';
const { createServer } = await import('../index.js');
const app = await createServer();
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const ITERATIONS = Math.max(5, Number(process.env.LOAD_ITERATIONS || 10));
const WARMUP = Math.max(1, Number(process.env.LOAD_WARMUP || 2));
const RUN = Date.now().toString(36);
const SYNTHETIC_PREFIX = '23LOAD';
const USER_PREFIX = 'loadqa';
const SYNTHETIC_TOTAL = 159;
const SYNTHETIC_A = 84;
const REAL_A = 76;
const REAL_B = 75;

async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

interface HttpResult { status: number; body: any; text: string }
async function api(
  method: string,
  token: string | null,
  endpoint: string,
  body?: unknown
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, text };
}

async function login(identifier: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.token) {
    throw new Error(`load login failed for ${identifier}: ${res.status} ${JSON.stringify(body)}`);
  }
  return body.token as string;
}

interface Counts {
  active_students: number;
  section_a: number;
  section_b: number;
  subject_clearances: number;
  tg_clearances: number;
  hod_approvals: number;
  eligibility_results: number;
  mst_records: number;
  assignment_records: number;
  excel_imports: number;
}

async function datasetCounts(): Promise<Counts> {
  const rows = await q<any>(
    `SELECT
       (SELECT count(*)::int FROM students WHERE status='ACTIVE') AS active_students,
       (SELECT count(*)::int FROM students st JOIN sections sec ON sec.id=st.section_id
         WHERE st.status='ACTIVE' AND sec.name='A') AS section_a,
       (SELECT count(*)::int FROM students st JOIN sections sec ON sec.id=st.section_id
         WHERE st.status='ACTIVE' AND sec.name='B') AS section_b,
       (SELECT count(*)::int FROM subject_clearances) AS subject_clearances,
       (SELECT count(*)::int FROM tg_clearances) AS tg_clearances,
       (SELECT count(*)::int FROM hod_approvals) AS hod_approvals,
       (SELECT count(*)::int FROM eligibility_results) AS eligibility_results,
       (SELECT count(*)::int FROM mst_records) AS mst_records,
       (SELECT count(*)::int FROM assignment_records) AS assignment_records,
       (SELECT count(*)::int FROM excel_imports) AS excel_imports`
  );
  const r = rows[0];
  return {
    active_students: Number(r.active_students),
    section_a: Number(r.section_a),
    section_b: Number(r.section_b),
    subject_clearances: Number(r.subject_clearances),
    tg_clearances: Number(r.tg_clearances),
    hod_approvals: Number(r.hod_approvals),
    eligibility_results: Number(r.eligibility_results),
    mst_records: Number(r.mst_records),
    assignment_records: Number(r.assignment_records),
    excel_imports: Number(r.excel_imports),
  };
}

interface Stats { min: number; p50: number; p95: number; p99: number; max: number; mean: number }
interface Measurement {
  path: string;
  iterations: number;
  warmup: number;
  all_ok: boolean;
  statuses: number[];
  response_bytes: number;
  latency_ms: Stats;
  error_sample?: string;
}

const SCENARIOS: Array<{ name: string; path: string; baseline: boolean }> = [
  { name: 'hod_overview', path: '/api/hod/overview', baseline: true },
  { name: 'hod_students', path: '/api/hod/students', baseline: true },
  { name: 'hod_students_100', path: '/api/hod/students?limit=100', baseline: false },
  { name: 'reports_overview', path: '/api/reports/overview', baseline: true },
  { name: 'reports_students', path: '/api/reports/students?limit=50', baseline: true },
  { name: 'reports_sections', path: '/api/reports/sections', baseline: false },
  { name: 'reports_subjects', path: '/api/reports/subjects', baseline: false },
  { name: 'admin_overview', path: '/api/admin/overview', baseline: true },
  { name: 'faculty_overview', path: '/api/faculty/overview', baseline: false },
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    min: Number(sorted[0].toFixed(2)),
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
  };
}

async function measurePhase(token: string): Promise<Record<string, Measurement>> {
  const phase: Record<string, Measurement> = {};
  for (const scenario of SCENARIOS) {
    for (let i = 0; i < WARMUP; i++) {
      const warm = await fetch(`${baseUrl}${scenario.path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      await warm.text();
    }

    const samples: number[] = [];
    const statuses = new Set<number>();
    let responseBytes = 0;
    let errorSample: string | undefined;
    for (let i = 0; i < ITERATIONS; i++) {
      const started = performance.now();
      const res = await fetch(`${baseUrl}${scenario.path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      samples.push(performance.now() - started);
      statuses.add(res.status);
      responseBytes = Buffer.byteLength(text);
      if (res.status !== 200 && !errorSample) {
        errorSample = `${res.status} ${text.slice(0, 240)}`;
      }
    }
    const latency = stats(samples);
    const statusList = Array.from(statuses).sort((a, b) => a - b);
    phase[scenario.name] = {
      path: scenario.path,
      iterations: ITERATIONS,
      warmup: WARMUP,
      all_ok: statusList.length === 1 && statusList[0] === 200,
      statuses: statusList,
      response_bytes: responseBytes,
      latency_ms: latency,
      ...(errorSample ? { error_sample: errorSample } : {}),
    };
    console.log(
      `${statusList.length === 1 && statusList[0] === 200 ? '✓' : '✗'} ${scenario.name.padEnd(22)} ` +
      `p50 ${String(latency.p50).padStart(8)} ms · p95 ${String(latency.p95).padStart(8)} ms · ` +
      `p99 ${String(latency.p99).padStart(8)} ms · ${responseBytes} B`
    );
  }
  return phase;
}

// ---------------------------------------------------------------- fixtures ---
async function prepareAccounts(): Promise<void> {
  const facHash = bcrypt.hashSync('fac123', 10);
  const hodHash = bcrypt.hashSync('hod123', 10);
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false
      WHERE username IN ('fac001','fac002')`,
    [facHash]
  );
  await db.query(
    `UPDATE users SET password_hash=$1, must_change_password=false WHERE username='hod'`,
    [hodHash]
  );
}

interface Template {
  sessionId: string;
  sectionAId: string;
  sectionBId: string;
  departmentId: string;
  semesterId: string;
}

async function loadTemplate(): Promise<Template> {
  const rows = await q<any>(
    `SELECT st.session_id, st.department_id, st.semester_id,
            secA.id AS section_a_id, secB.id AS section_b_id
       FROM students st
       JOIN sections secA ON secA.session_id = st.session_id AND secA.name='A' AND secA.is_active
       JOIN sections secB ON secB.session_id = st.session_id AND secB.name='B' AND secB.is_active
       JOIN academic_sessions s ON s.id = st.session_id AND s.is_active
      WHERE st.enrollment_number='23AID001'
      LIMIT 1`
  );
  const row = rows[0];
  if (!row) throw new Error('load fixture: active session/student template missing');
  return {
    sessionId: row.session_id,
    sectionAId: row.section_a_id,
    sectionBId: row.section_b_id,
    departmentId: row.department_id,
    semesterId: row.semester_id,
  };
}

async function createSyntheticStudents(t: Template): Promise<void> {
  const role = await q<{ id: string }>(`SELECT id FROM roles WHERE name='STUDENT'`);
  if (!role[0]) throw new Error('load fixture: STUDENT role missing');

  const hash = bcrypt.hashSync('loadtest123', 10);
  const userIds: string[] = [];
  const studentIds: string[] = [];
  const usernames: string[] = [];
  const emails: string[] = [];
  const names: string[] = [];
  const enrollments: string[] = [];
  const sectionIds: string[] = [];

  for (let i = 1; i <= SYNTHETIC_TOTAL; i++) {
    const seq = String(i).padStart(3, '0');
    const userSeq = String(i).padStart(3, '0');
    userIds.push(crypto.randomUUID());
    studentIds.push(crypto.randomUUID());
    usernames.push(`${USER_PREFIX}${userSeq}`);
    emails.push(`${USER_PREFIX}${userSeq}@loadtest.invalid`);
    names.push(`Load QA ${seq}`);
    enrollments.push(`${SYNTHETIC_PREFIX}${seq}`);
    sectionIds.push(i <= SYNTHETIC_A ? t.sectionAId : t.sectionBId);
  }

  await db.query(
    `INSERT INTO users (id, username, email, password_hash, full_name)
     SELECT u.id, u.username, u.email, $5, u.full_name
       FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[])
         AS u(id, username, email, full_name)`,
    [userIds, usernames, emails, names, hash]
  );
  await db.query(
    `INSERT INTO user_roles (id, user_id, role_id)
     SELECT gen_random_uuid(), u.user_id, $2
       FROM unnest($1::uuid[]) AS u(user_id)`,
    [userIds, role[0].id]
  );
  await db.query(
    `INSERT INTO students
       (id, user_id, enrollment_number, full_name, email,
        department_id, session_id, semester_id, section_id, status)
     SELECT u.id, u.user_id, u.enrollment, u.full_name, u.email,
            $7, $8, $9, u.section_id, 'ACTIVE'
       FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::text[], $6::uuid[])
         AS u(id, user_id, enrollment, full_name, email, section_id)`,
    [studentIds, userIds, enrollments, names, emails, sectionIds, t.departmentId, t.sessionId, t.semesterId]
  );
}

interface WorkbookStudent { id: string; enrollment_number: string; full_name: string }
async function sectionStudents(sessionId: string, sectionId: string): Promise<WorkbookStudent[]> {
  return q<WorkbookStudent>(
    `SELECT id, enrollment_number, full_name
       FROM students
      WHERE session_id=$1 AND section_id=$2 AND status='ACTIVE'
      ORDER BY enrollment_number`,
    [sessionId, sectionId]
  );
}

function buildWorkbook(rows: WorkbookStudent[], run: string): Buffer {
  const header = [
    'Roll No', 'Student Name', 'MST 1', 'MST 2',
    'Assignment 1', 'Assignment 2', 'Classes Held', 'Classes Attended',
  ];
  const data = rows.map((student) => {
    const n = Number(student.enrollment_number.slice(-3)) || 1;
    return [
      student.enrollment_number,
      student.full_name,
      16 + (n % 10),
      15 + ((n * 3) % 10),
      4 + (n % 2),
      3 + ((n * 3) % 3),
      40,
      31 + (n % 10),
    ];
  });
  const wb = XLSX.utils.book_new();
  const sheetName = `Load ${run}`.slice(0, 31);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...data]), sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

interface ImportRun {
  label: string;
  subject: string;
  section: string;
  expected_rows: number;
  import_id: string | null;
  upload_status: number;
  upload_ms: number;
  apply_status: number;
  apply_ms: number;
  response: any;
  stored: any;
  error?: string;
}

async function uploadWorkbook(
  token: string,
  subjectId: string,
  sectionId: string,
  buffer: Buffer,
  filename: string
): Promise<{ status: number; body: any; ms: number }> {
  const started = performance.now();
  const form = new FormData();
  form.append('subjectId', subjectId);
  form.append('sectionId', sectionId);
  form.append(
    'file',
    new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );
  const res = await fetch(`${baseUrl}/api/excel/faculty/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ms: performance.now() - started };
}

async function importSection(args: {
  label: string;
  token: string;
  subjectId: string;
  subjectCode: string;
  sectionId: string;
  sectionName: string;
  rows: WorkbookStudent[];
}): Promise<ImportRun> {
  const { label, token, subjectId, subjectCode, sectionId, sectionName, rows } = args;
  const buffer = buildWorkbook(rows, `${RUN}-${subjectCode}-${sectionName}`);
  const filename = `loadtest-${subjectCode}-${sectionName}-${RUN}.xlsx`;
  const upload = await uploadWorkbook(token, subjectId, sectionId, buffer, filename);

  const run: ImportRun = {
    label,
    subject: subjectCode,
    section: sectionName,
    expected_rows: rows.length,
    import_id: null,
    upload_status: upload.status,
    upload_ms: Number(upload.ms.toFixed(2)),
    apply_status: 0,
    apply_ms: 0,
    response: null,
    stored: null,
  };

  if (upload.status !== 201) {
    run.error = `upload ${upload.status}: ${upload.body?.error ?? JSON.stringify(upload.body)?.slice(0, 300)}`;
    return run;
  }
  run.import_id = upload.body.importId ?? null;
  if (upload.body?.status !== 'AWAITING_CONFIRM') {
    run.error = `upload status ${upload.body?.status}; unresolved=${JSON.stringify(upload.body?.unresolved)}`;
    return run;
  }
  if (!run.import_id) {
    run.error = 'upload response did not contain importId';
    return run;
  }

  const started = performance.now();
  const apply = await api('POST', token, `/api/excel/imports/${run.import_id}/apply`, {});
  run.apply_ms = Number((performance.now() - started).toFixed(2));
  run.apply_status = apply.status;
  run.response = apply.body;
  if (apply.status !== 200) {
    run.error = `apply ${apply.status}: ${apply.body?.error ?? apply.text.slice(0, 300)}`;
    return run;
  }

  const stored = await q(
    `SELECT status, rows_total, rows_changed, rows_unchanged, rows_invalid,
            rows_conflict, completed_at
       FROM excel_imports WHERE id=$1`,
    [run.import_id]
  );
  run.stored = stored[0] ?? null;
  if (run.stored?.status !== 'COMPLETED') run.error = `stored status ${run.stored?.status}`;
  if (Number(run.stored?.rows_total) !== rows.length) {
    run.error = `stored rows_total ${run.stored?.rows_total}, expected ${rows.length}`;
  }
  return run;
}

async function seedWorkflow(t: Template, hodUserId: string): Promise<{ subject_rows: number }> {
  const synthetic = await q<{ id: string }>(
    `SELECT id FROM students WHERE enrollment_number LIKE $1 AND status='ACTIVE'`,
    [`${SYNTHETIC_PREFIX}%`]
  );
  const ids = synthetic.map((s) => s.id);
  if (ids.length !== SYNTHETIC_TOTAL) {
    throw new Error(`load fixture: ${ids.length} synthetic students before workflow seed`);
  }

  await q(
    `INSERT INTO tg_student_records
       (id, student_id, session_id, erp_attendance_total, erp_attendance_present,
        erp_attendance_pct, fees_cleared, library_dues, hostel_dues, transport_dues,
        other_dues, tg_remarks, updated_at)
     SELECT gen_random_uuid(), st.id, $1, 100,
            85 + (right(st.enrollment_number, 3)::int % 10), 85.00,
            (right(st.enrollment_number, 3)::int % 7 <> 0),
            0, 0, 0, 0, 'load fixture', now()
       FROM students st
      WHERE st.id = ANY($2::uuid[])
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [t.sessionId, ids]
  );

  await q(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage, verified_at, remarks, updated_at)
     SELECT gen_random_uuid(), st.id, $1,
            CASE right(st.enrollment_number, 3)::int % 5
              WHEN 0 THEN 'FORWARDED'
              WHEN 1 THEN 'FORWARDED'
              WHEN 2 THEN 'VERIFIED'
              WHEN 3 THEN 'RETURNED_FOR_CORRECTION'
              ELSE 'NOT_STARTED'
            END,
            CASE WHEN right(st.enrollment_number, 3)::int % 5 IN (0,1,2) THEN now() ELSE NULL END,
            'load fixture', now()
       FROM students st
      WHERE st.id = ANY($2::uuid[])
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [t.sessionId, ids]
  );

  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage, decided_at, decided_by, updated_at)
     SELECT gen_random_uuid(), st.id, $1,
            CASE WHEN right(st.enrollment_number, 3)::int % 5 = 0 THEN 'APPROVED' ELSE 'PENDING' END,
            CASE WHEN right(st.enrollment_number, 3)::int % 5 = 0 THEN now() ELSE NULL END,
            CASE WHEN right(st.enrollment_number, 3)::int % 5 = 0 THEN $3::uuid ELSE NULL END,
            now()
       FROM students st
      WHERE st.id = ANY($2::uuid[])
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [t.sessionId, ids, hodUserId]
  );

  const subjectInsert = await q<{ id: string }>(
    `INSERT INTO subject_clearances
       (id, student_id, subject_id, section_id, eligibility_status, faculty_stage, updated_at)
     SELECT gen_random_uuid(), st.id, s.id, st.section_id,
            (SELECT er.status FROM eligibility_results er
              WHERE er.student_id=st.id AND er.subject_id=s.id),
            CASE right(st.enrollment_number, 3)::int % 5
              WHEN 0 THEN 'FORWARDED'
              WHEN 1 THEN 'FORWARDED'
              WHEN 2 THEN 'VERIFIED'
              WHEN 3 THEN CASE WHEN s.code IN ('BCS301','BCS302')
                               THEN 'RETURNED_FOR_CORRECTION' ELSE 'VERIFIED' END
              ELSE CASE WHEN s.code = 'BCS301' THEN 'VERIFIED' ELSE 'NOT_STARTED' END
            END,
            now()
       FROM students st
       CROSS JOIN subjects s
      WHERE st.id = ANY($1::uuid[])
        AND s.session_id = $2 AND s.status = 'ACTIVE'
     ON CONFLICT (student_id, subject_id) DO NOTHING
     RETURNING id`,
    [ids, t.sessionId]
  );

  const subjectCount = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM subject_clearances WHERE student_id = ANY($1::uuid[])`,
    [ids]
  );
  return { subject_rows: Number(subjectCount[0].n) };
}

// ------------------------------------------------------------------ cleanup ---
async function cleanupSynthetic(): Promise<{
  synthetic_students_found: number;
  synthetic_users_found: number;
  imports_retained: string[];
  remaining_active_students: number;
  errors: string[];
}> {
  const errors: string[] = [];
  const students = await q<{ id: string; user_id: string | null }>(
    `SELECT id, user_id FROM students WHERE enrollment_number LIKE $1`,
    [`${SYNTHETIC_PREFIX}%`]
  );
  const ids = students.map((s) => s.id);
  const userIds = students.map((s) => s.user_id).filter((id): id is string => !!id);

  if (ids.length > 0) {
    const deletes: Array<[string, string]> = [
      ['excel_import_changes', `DELETE FROM excel_import_changes WHERE student_id = ANY($1::uuid[])`],
      ['approval_actions', `DELETE FROM approval_actions WHERE student_id = ANY($1::uuid[])`],
      ['subject_clearances', `DELETE FROM subject_clearances WHERE student_id = ANY($1::uuid[])`],
      ['tg_clearances', `DELETE FROM tg_clearances WHERE student_id = ANY($1::uuid[])`],
      ['hod_approvals', `DELETE FROM hod_approvals WHERE student_id = ANY($1::uuid[])`],
      ['tg_student_records', `DELETE FROM tg_student_records WHERE student_id = ANY($1::uuid[])`],
      ['eligibility_results', `DELETE FROM eligibility_results WHERE student_id = ANY($1::uuid[])`],
      ['mst_records', `DELETE FROM mst_records WHERE student_id = ANY($1::uuid[])`],
      ['assignment_records', `DELETE FROM assignment_records WHERE student_id = ANY($1::uuid[])`],
      ['student_subject_records', `DELETE FROM student_subject_records WHERE student_id = ANY($1::uuid[])`],
    ];
    for (const [label, sql] of deletes) {
      try { await q(sql, [ids]); } catch (err: any) { errors.push(`${label}: ${err?.message ?? err}`); }
    }
    try { await q(`DELETE FROM students WHERE id = ANY($1::uuid[])`, [ids]); }
    catch (err: any) { errors.push(`students: ${err?.message ?? err}`); }
  }

  try {
    await q(`DELETE FROM users WHERE username LIKE $1`, [`${USER_PREFIX}%`]);
  } catch (err: any) {
    errors.push(`users: ${err?.message ?? err}`);
  }

  const remaining = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM students WHERE status='ACTIVE'`
  );
  const retainedImports = await q<{ id: string }>(
    `SELECT id FROM excel_imports
      WHERE original_filename LIKE 'loadtest-%'
      ORDER BY created_at`
  );
  return {
    synthetic_students_found: students.length,
    synthetic_users_found: userIds.length,
    imports_retained: retainedImports.map((r) => r.id),
    remaining_active_students: Number(remaining[0]?.n ?? 0),
    errors,
  };
}

// ---------------------------------------------------------------------- main ---
interface Report {
  generated_at: string;
  run_id: string;
  runtime: { node: string; platform: string; arch: string };
  iterations: number;
  warmup: number;
  target: { baseline_students: number; load_students: number; synthetic_students: number };
  dataset: { before: Counts | null; load: Counts | null };
  imports: ImportRun[];
  measurements: {
    at_151: Record<string, Measurement> | null;
    at_310: Record<string, Measurement> | null;
  };
  comparisons: Array<{
    endpoint: string;
    p50_151_ms: number;
    p95_151_ms: number;
    p50_310_ms: number;
    p95_310_ms: number;
    p95_ratio: number;
    phase11_p95_ms: number | null;
    vs_phase11_pct: number | null;
  }>;
  cleanup: Awaited<ReturnType<typeof cleanupSynthetic>> | null;
  error: string | null;
  notes: string[];
}

const report: Report = {
  generated_at: new Date().toISOString(),
  run_id: RUN,
  runtime: { node: process.version, platform: process.platform, arch: process.arch },
  iterations: ITERATIONS,
  warmup: WARMUP,
  target: {
    baseline_students: 151,
    load_students: 310,
    synthetic_students: SYNTHETIC_TOTAL,
  },
  dataset: { before: null, load: null },
  imports: [],
  measurements: { at_151: null, at_310: null },
  comparisons: [],
  cleanup: null,
  error: null,
  notes: [
    'Sequential single-client latency against the remote Supabase database; no concurrent load generator.',
    'The 151 baseline and the 310 load phase are measured in the same process on the same machine for a like-for-like ratio.',
    'Both workbooks are full-section imports (160 section-A rows and 150 section-B rows), applied through the real upload/apply HTTP routes.',
    'Synthetic students 23LOAD001–23LOAD159 and their STUDENT accounts are removed after measurement.',
    'The two load-test imports remain in excel_imports: audit_logs.import_ref references them and the audit ledger is append-only. This is recorded residue, not hidden state.',
  ],
};

let failures = 0;

try {
  await prepareAccounts();
  const template = await loadTemplate();
  const hodUserIdRows = await q<{ id: string }>(`SELECT id FROM users WHERE username='hod'`);
  if (!hodUserIdRows[0]) throw new Error('load fixture: hod user missing');
  const hodUserId = hodUserIdRows[0].id;

  const before = await datasetCounts();
  report.dataset.before = before;
  if (before.active_students !== 151) {
    throw new Error(`expected 151 active students at baseline, found ${before.active_students}`);
  }
  if (before.section_a !== REAL_A || before.section_b !== REAL_B) {
    throw new Error(`expected 76/75 sections, found ${before.section_a}/${before.section_b}`);
  }

  const hodToken = await login('hod', 'hod123');
  const fac001Token = await login('fac001', 'fac123');
  const fac002Token = await login('fac002', 'fac123');
  console.log(`\nBaseline: ${before.active_students} students (${before.section_a} A / ${before.section_b} B). Measuring at 151…`);
  report.measurements.at_151 = await measurePhase(hodToken);
  const failed151 = Object.entries(report.measurements.at_151)
    .filter(([, m]) => !m.all_ok)
    .map(([name, m]) => `${name}:${m.statuses.join('/')}`);
  if (failed151.length > 0) throw new Error(`baseline measurement failed: ${failed151.join(', ')}`);

  await createSyntheticStudents(template);
  const afterInsert = await datasetCounts();
  if (afterInsert.active_students !== 310 || afterInsert.section_a !== 160 || afterInsert.section_b !== 150) {
    throw new Error(
      `expected 310 students (160/150), found ${afterInsert.active_students} (${afterInsert.section_a}/${afterInsert.section_b})`
    );
  }
  console.log(`\nInserted ${SYNTHETIC_TOTAL} synthetic students: ${afterInsert.active_students} total (${afterInsert.section_a} A / ${afterInsert.section_b} B).`);

  const subject = await q<{ id: string }>(
    `SELECT id FROM subjects
      WHERE session_id=$1 AND code='BCS301' AND status='ACTIVE' LIMIT 1`,
    [template.sessionId]
  );
  if (!subject[0]) throw new Error('load fixture: BCS301 missing');

  const rowsA = await sectionStudents(template.sessionId, template.sectionAId);
  const rowsB = await sectionStudents(template.sessionId, template.sectionBId);
  if (rowsA.length !== 160 || rowsB.length !== 150) {
    throw new Error(`workbook rows ${rowsA.length}/${rowsB.length} (expected 160/150)`);
  }

  console.log('\nApplying real Excel workbooks…');
  const importA = await importSection({
    label: 'BCS301-A',
    token: fac001Token,
    subjectId: subject[0].id,
    subjectCode: 'BCS301',
    sectionId: template.sectionAId,
    sectionName: 'A',
    rows: rowsA,
  });
  report.imports.push(importA);
  console.log(
    `${importA.error ? '✗' : '✓'} BCS301-A: upload ${importA.upload_ms} ms (${importA.upload_status}), ` +
    `apply ${importA.apply_ms} ms (${importA.apply_status}), rows ${importA.stored?.rows_total ?? '?'}` +
    `${importA.error ? ` — ${importA.error}` : ''}`
  );
  if (importA.error) failures++;

  const importB = await importSection({
    label: 'BCS301-B',
    token: fac002Token,
    subjectId: subject[0].id,
    subjectCode: 'BCS301',
    sectionId: template.sectionBId,
    sectionName: 'B',
    rows: rowsB,
  });
  report.imports.push(importB);
  console.log(
    `${importB.error ? '✗' : '✓'} BCS301-B: upload ${importB.upload_ms} ms (${importB.upload_status}), ` +
    `apply ${importB.apply_ms} ms (${importB.apply_status}), rows ${importB.stored?.rows_total ?? '?'}` +
    `${importB.error ? ` — ${importB.error}` : ''}`
  );
  if (importB.error) failures++;

  if (failures > 0) throw new Error('Excel load imports did not complete cleanly');

  const workflow = await seedWorkflow(template, hodUserId);
  const expectedSubjectRows = SYNTHETIC_TOTAL * 8;
  if (workflow.subject_rows !== expectedSubjectRows) {
    throw new Error(`synthetic subject_clearances ${workflow.subject_rows}, expected ${expectedSubjectRows}`);
  }
  console.log(`\nSeeded workflow rows: ${workflow.subject_rows} subject clearances + ${SYNTHETIC_TOTAL} TG/HOD records.`);

  const load = await datasetCounts();
  report.dataset.load = load;
  if (load.active_students !== 310) throw new Error(`load dataset ${load.active_students} students`);
  console.log(`\nLoad: ${load.active_students} students (${load.section_a} A / ${load.section_b} B). Measuring at 310…`);
  report.measurements.at_310 = await measurePhase(hodToken);
  const failed310 = Object.entries(report.measurements.at_310)
    .filter(([, m]) => !m.all_ok)
    .map(([name, m]) => `${name}:${m.statuses.join('/')}`);
  if (failed310.length > 0) throw new Error(`load measurement failed: ${failed310.join(', ')}`);

  // Like-for-like comparison, same process and endpoint path.
  for (const scenario of SCENARIOS) {
    const a = report.measurements.at_151?.[scenario.name];
    const b = report.measurements.at_310?.[scenario.name];
    if (!a || !b) continue;
    report.comparisons.push({
      endpoint: scenario.name,
      p50_151_ms: a.latency_ms.p50,
      p95_151_ms: a.latency_ms.p95,
      p50_310_ms: b.latency_ms.p50,
      p95_310_ms: b.latency_ms.p95,
      p95_ratio: a.latency_ms.p95 === 0 ? 0 : Number((b.latency_ms.p95 / a.latency_ms.p95).toFixed(2)),
      phase11_p95_ms: null,
      vs_phase11_pct: null,
    });
  }

  // Cross-reference the Phase 11 artifact where endpoint names match.
  try {
    const p11Path = path.resolve(process.cwd(), 'docs', 'PHASE11_PERF_RESULTS.json');
    if (fs.existsSync(p11Path)) {
      const p11 = JSON.parse(fs.readFileSync(p11Path, 'utf8'));
      const map = new Map<string, number>(
        (p11.endpoints ?? []).map((e: any) => [e.name, Number(e.latency_ms?.p95 ?? 0)])
      );
      for (const row of report.comparisons) {
        const base = map.get(row.endpoint);
        if (base && base > 0) {
          row.phase11_p95_ms = base;
          row.vs_phase11_pct = Number((((row.p95_310_ms - base) / base) * 100).toFixed(1));
        }
      }
    }
  } catch (err: any) {
    report.notes.push(`Phase 11 artifact unavailable for comparison: ${err?.message ?? err}`);
  }
} catch (err: any) {
  failures++;
  report.error = err?.message ?? String(err);
  console.error(`\n✗ Load test failed: ${report.error}`);
} finally {
  try {
    report.cleanup = await cleanupSynthetic();
    console.log(
      `\nCleanup: removed ${report.cleanup.synthetic_students_found} students / ` +
      `${report.cleanup.synthetic_users_found} users; ${report.cleanup.remaining_active_students} students remain.`
    );
    if (report.cleanup.imports_retained.length > 0) {
      console.log(`Retained audited import history: ${report.cleanup.imports_retained.join(', ')}`);
    }
    if (report.cleanup.errors.length > 0) {
      failures++;
      console.error(`Cleanup errors: ${report.cleanup.errors.join(' | ')}`);
    }
    if (report.cleanup.remaining_active_students !== 151) {
      failures++;
      console.error(`Expected 151 active students after cleanup, found ${report.cleanup.remaining_active_students}`);
    }
  } catch (err: any) {
    failures++;
    console.error(`Cleanup failed: ${err?.message ?? err}`);
  }

  const outPath = path.resolve(process.cwd(), 'docs', 'PHASE12_LOAD_RESULTS.json');
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Results written to ${path.relative(process.cwd(), outPath)}.`);

  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
  process.exit(failures === 0 ? 0 : 1);
}
