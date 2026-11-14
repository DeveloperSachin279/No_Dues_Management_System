/**
 * Real-data end-to-end verification.
 *
 * Preconditions:
 *   - server is running against a freshly onboarded validation database
 *     (`db:reset` + `db:onboard --file backups/validation/master-data.xlsx`);
 *   - E2E_BASE_URL points at the running server (default 127.0.0.1:5055).
 *
 * The suite drives the real HTTP API: forced password rotation, every dashboard,
 * 12 faculty Excel uploads, 2 TG uploads, mapping confirmation, stale-marking,
 * subject → TG → HOD workflow, notifications, reports, audit and admin actions.
 */
import {
  VALIDATION_ASSIGNMENTS, VALIDATION_FACULTY, VALIDATION_HOD, VALIDATION_SETTINGS,
  VALIDATION_STUDENTS, VALIDATION_SUBJECTS, facultyWorkbookBuffer, mappingProbeWorkbook,
  singleStudentUpdateWorkbook, subjectMetrics, tgMetrics, tgWorkbookBuffer,
} from './fixtures/validationDataset.js';

const BASE = (process.env.E2E_BASE_URL || 'http://127.0.0.1:5055').replace(/\/$/, '');
const INITIAL_PASSWORD = process.env.E2E_INITIAL_PASSWORD || 'Onboard#2026!';
const FINAL_PASSWORD = process.env.E2E_FINAL_PASSWORD || 'NdmFinal#2026!';
const RUN = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);

interface ApiResponse<T = any> {
  status: number;
  body: T;
  text: string;
  headers: Headers;
}

interface Account {
  username: string;
  token: string;
  userId: string;
  roles: string[];
}

const results: Array<{ area: string; name: string; ok: boolean; detail?: string }> = [];
let passed = 0;
let failed = 0;

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function request<T = any>(path: string, options: {
  method?: string;
  token?: string;
  body?: unknown;
  form?: FormData;
  raw?: boolean;
} = {}): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${BASE}${path}`, { method: options.method || 'GET', headers, body });
  const text = await res.text();
  let parsed: any = text;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try { parsed = JSON.parse(text); } catch { /* keep text */ }
  }
  return { status: res.status, body: parsed as T, text, headers: res.headers };
}

async function check(area: string, name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    results.push({ area, name, ok: true });
    console.log(`✓ [${area}] ${name}`);
  } catch (err) {
    failed++;
    const detail = (err as Error).message;
    results.push({ area, name, ok: false, detail });
    console.log(`✗ [${area}] ${name} — ${detail}`);
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 68 - title.length))}`);
}

async function login(username: string, password: string): Promise<ApiResponse> {
  return request('/api/auth/login', {
    method: 'POST',
    body: { identifier: username, password },
  });
}

async function authenticate(username: string, password = INITIAL_PASSWORD): Promise<Account> {
  let res = await login(username, password);
  let usedPassword = password;
  if (res.status === 401 && password !== FINAL_PASSWORD) {
    usedPassword = FINAL_PASSWORD;
    res = await login(username, FINAL_PASSWORD);
  }
  expect(res.status === 200, `login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  expect(res.body?.token, `no token for ${username}`);

  if (res.body.user?.mustChangePassword) {
    const change = await request('/api/auth/change-password', {
      method: 'POST',
      token: res.body.token,
      body: { currentPassword: usedPassword, newPassword: FINAL_PASSWORD },
    });
    expect(change.status === 200, `password change failed for ${username}: ${change.status} ${JSON.stringify(change.body)}`);
  }
  return {
    username,
    token: res.body.token,
    userId: res.body.user.id,
    roles: res.body.user.roles,
  };
}

/** Copy a Node Buffer into a fresh ArrayBuffer-backed view so the DOM Blob typings accept it. */
function blobBytes(buffer: Buffer): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(buffer.length));
  bytes.set(buffer);
  return bytes;
}

async function uploadFaculty(account: Account, subjectId: string, sectionId: string, buffer: Buffer, filename: string): Promise<ApiResponse> {
  const form = new FormData();
  form.append('subjectId', subjectId);
  form.append('sectionId', sectionId);
  form.append('file', new Blob([blobBytes(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }), filename);
  return request('/api/excel/faculty/upload', { method: 'POST', token: account.token, form });
}

async function uploadTg(account: Account, buffer: Buffer, filename: string): Promise<ApiResponse> {
  const form = new FormData();
  form.append('file', new Blob([blobBytes(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }), filename);
  return request('/api/excel/tg/upload', { method: 'POST', token: account.token, form });
}

async function applyImport(account: Account, importId: string): Promise<ApiResponse> {
  return request(`/api/excel/imports/${importId}/apply`, { method: 'POST', token: account.token });
}

function expectedEligibility(subjectIndex: number, section: 'A' | 'B') {
  let eligible = 0;
  let notEligible = 0;
  for (const student of VALIDATION_STUDENTS.filter((s) => s.section === section)) {
    if (subjectMetrics(student.index, subjectIndex).eligible) eligible++;
    else notEligible++;
  }
  return { eligible, notEligible };
}

function tgTotals(section?: 'A' | 'B') {
  const students = section
    ? VALIDATION_STUDENTS.filter((s) => s.section === section)
    : VALIDATION_STUDENTS;
  let feesCleared = 0;
  let outstanding = 0;
  let totalDues = 0;
  for (const student of students) {
    const t = tgMetrics(student.index);
    if (t.feesCleared) feesCleared++;
    if (t.totalDues > 0) outstanding++;
    totalDues += t.totalDues;
  }
  return { feesCleared, outstanding, totalDues };
}

async function main(): Promise<void> {
  console.log(`NDMS real-data E2E — ${BASE} — run ${RUN}`);

  section('Health');
  const health = await request('/api/health');
  expect(health.status === 200 && health.body.db === true, `health failed: ${health.status}`);

  section('Authentication & forced rotation');
  const hodTempLogin = await login(VALIDATION_HOD.username, INITIAL_PASSWORD);
  expect(hodTempLogin.status === 200, `HOD login failed: ${hodTempLogin.status} ${JSON.stringify(hodTempLogin.body)}`);
  expect(hodTempLogin.body.user.mustChangePassword === true, 'HOD should be forced to change the temporary password');

  const blocked = await request('/api/hod/overview', { token: hodTempLogin.body.token });
  expect(blocked.status === 403, `pre-change access should be blocked, got ${blocked.status}`);
  expect(String(blocked.body?.error || '').toLowerCase().includes('password'), 'blocked response should mention password rotation');

  const change = await request('/api/auth/change-password', {
    method: 'POST',
    token: hodTempLogin.body.token,
    body: { currentPassword: INITIAL_PASSWORD, newPassword: FINAL_PASSWORD },
  });
  expect(change.status === 200, `HOD password change failed: ${change.status} ${JSON.stringify(change.body)}`);

  const hod: Account = {
    username: VALIDATION_HOD.username,
    token: hodTempLogin.body.token,
    userId: hodTempLogin.body.user.id,
    roles: hodTempLogin.body.user.roles,
  };
  const me = await request('/api/auth/me', { token: hod.token });
  expect(me.status === 200 && me.body.user.mustChangePassword === false, 'password change should clear the rotation flag');

  section('Master data & every pre-upload dashboard');
  let hodOverview: any;
  await check('master-data', 'HOD overview reflects the onboarded institution', async () => {
    const res = await request('/api/hod/overview', { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    hodOverview = res.body;
    expect(res.body.session.name === VALIDATION_SETTINGS.session, `session ${res.body.session?.name}`);
    expect(res.body.totals.students === 60, `students ${res.body.totals.students}`);
    expect(res.body.totals.faculty === 8, `faculty ${res.body.totals.faculty}`);
    expect(res.body.totals.subjects === 6, `subjects ${res.body.totals.subjects}`);
    expect(res.body.totals.sections === 2, `sections ${res.body.totals.sections}`);
    expect(res.body.totals.data_pending === 360, `data_pending ${res.body.totals.data_pending}`);
    expect(res.body.totals.evaluated === 360, `evaluated ${res.body.totals.evaluated}`);
    expect(res.body.totals.subject_clearance_rows === 360, `clearance rows ${res.body.totals.subject_clearance_rows}`);
    expect(res.body.sections.map((s: any) => s.name).join(',') === 'A,B', 'section names');
    expect(res.body.sections.every((s: any) => s.students === 30), 'each section should have 30 students');
  });

  await check('master-data', 'Faculty overview shows 12 real assignments with empty academic data', async () => {
    const res = await request('/api/faculty/overview', { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.assignments.length === 12, `assignments ${res.body.assignments.length}`);
    for (const assignment of res.body.assignments) {
      expect(assignment.student_count === 30, `${assignment.subject_code}/${assignment.section_name} students ${assignment.student_count}`);
      expect(assignment.data_pending_count === 30, `${assignment.subject_code}/${assignment.section_name} pending ${assignment.data_pending_count}`);
      expect(assignment.eligible_count === 0 && assignment.not_eligible_count === 0, 'no eligibility should be invented');
    }
    expect(res.body.totals.student_records === 360, `student_records ${res.body.totals.student_records}`);
  });

  await check('master-data', 'Faculty roster is honest before any workbook upload', async () => {
    const assignment = (await request('/api/faculty/my-assignments', { token: hod.token })).body.assignments
      .find((a: any) => a.subject_code === 'AIDS501' && a.section_name === 'A');
    expect(assignment, 'AIDS501/A assignment missing');
    const res = await request(`/api/faculty/subjects/${assignment.subject_id}/students?sectionId=${assignment.section_id}`, { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.students.length === 30, `students ${res.body.students.length}`);
    expect(res.body.students.every((s: any) => s.eligibility === 'DATA_PENDING'), 'eligibility must start DATA_PENDING');
    expect(res.body.students.every((s: any) => Object.keys(s.mst).length === 0), 'no MST marks should exist yet');
    expect(res.body.students.every((s: any) => s.attendance_pct === null), 'no attendance should exist yet');
  });

  await check('master-data', 'Admin overview and audit show the onboarding event', async () => {
    const res = await request('/api/admin/overview', { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.counts.users.total === 69, `users ${res.body.counts.users.total}`);
    expect(res.body.counts.students === 60, `students ${res.body.counts.students}`);
    expect(res.body.counts.faculty === 8, `faculty ${res.body.counts.faculty}`);
    expect(res.body.counts.subjects === 6, `subjects ${res.body.counts.subjects}`);
    expect(res.body.counts.sections === 2, `sections ${res.body.counts.sections}`);
    expect(res.body.imports.total === 0, `imports ${res.body.imports.total}`);

    const audit = await request('/api/audit/logs?action=ONBOARD_MASTER_DATA', { token: hod.token });
    expect(audit.status === 200, `audit status ${audit.status}`);
    expect(audit.body.pagination.total === 1, `onboarding audit entries ${audit.body.pagination.total}`);
  });

  section('Accounts');
  const facultyAccounts: Record<string, Account> = {};
  for (const member of VALIDATION_FACULTY) {
    try {
      facultyAccounts[member.employeeId] = await authenticate(member.employeeId);
    } catch (err) {
      expect(false, `faculty login failed (${member.employeeId}): ${(err as Error).message}`);
    }
  }
  expect(Object.keys(facultyAccounts).length === 8, 'all 8 faculty accounts must authenticate');

  const assignmentRows = (await request('/api/faculty/my-assignments', { token: hod.token })).body.assignments as any[];
  const assignmentByKey = new Map<string, any>();
  for (const row of assignmentRows) assignmentByKey.set(`${row.subject_code}:${row.section_name}`, row);

  const workflowStudent = VALIDATION_STUDENTS.find((s) => s.section === 'A'
    && tgMetrics(s.index).feesCleared && tgMetrics(s.index).totalDues === 0
    && VALIDATION_SUBJECTS.every((_, si) => subjectMetrics(s.index, si).eligible));
  expect(workflowStudent, 'no fully-clear eligible student fixture found');
  const workflowAccount = await authenticate(workflowStudent.enrollmentNumber);

  const staleStudent = VALIDATION_STUDENTS.find((s) => s.section === 'A' && s.index !== workflowStudent!.index
    && VALIDATION_SUBJECTS.every((_, si) => subjectMetrics(s.index, si).eligible));
  expect(staleStudent, 'no second eligible student for stale test');

  section('Real faculty Excel uploads (12 subject × section workbooks)');
  const facultyImportIds: string[] = [];
  for (const assignment of VALIDATION_ASSIGNMENTS) {
    await check('excel-faculty', `${assignment.subjectCode}/${assignment.section} upload → preview → apply`, async () => {
      const row = assignmentByKey.get(`${assignment.subjectCode}:${assignment.section}`);
      expect(row, `assignment row missing for ${assignment.subjectCode}/${assignment.section}`);
      const owner = facultyAccounts[assignment.employeeId];
      expect(owner, `owner token missing for ${assignment.employeeId}`);

      const buffer = facultyWorkbookBuffer(assignment.subjectCode, assignment.section as 'A' | 'B', RUN);
      const upload = await uploadFaculty(owner, row.subject_id, row.section_id, buffer, `${assignment.subjectCode}-${assignment.section}-${RUN}.xlsx`);
      expect(upload.status === 201, `upload status ${upload.status}: ${JSON.stringify(upload.body)}`);
      expect(upload.body.unresolved.length === 0, `unresolved: ${JSON.stringify(upload.body.unresolved)}`);

      const preview = await request(`/api/excel/imports/${upload.body.importId}/preview`, { token: owner.token });
      expect(preview.status === 200, `preview status ${preview.status}`);
      expect(preview.body.totalRows === 30, `preview rows ${preview.body.totalRows}`);
      expect(preview.body.counts.invalid === 0, `preview invalid ${preview.body.counts.invalid}`);
      expect(preview.body.counts.missingFromWorkbook === 0, `preview missing ${preview.body.counts.missingFromWorkbook}`);

      const apply = await applyImport(owner, upload.body.importId);
      expect(apply.status === 200, `apply status ${apply.status}: ${JSON.stringify(apply.body)}`);
      expect(apply.body.status === 'COMPLETED', `apply status ${apply.body.status}`);
      expect(apply.body.counts.changed > 0, 'no fields changed');
      expect(apply.body.counts.invalid === 0, `invalid rows ${apply.body.counts.invalid}`);
      facultyImportIds.push(upload.body.importId);
    });
  }
  expect(facultyImportIds.length === 12, `expected 12 faculty imports, got ${facultyImportIds.length}`);

  await check('excel-faculty', 'Exact duplicate workbook is idempotent (no second import)', async () => {
    const assignment = VALIDATION_ASSIGNMENTS[0];
    const row = assignmentByKey.get(`${assignment.subjectCode}:${assignment.section}`)!;
    const buffer = facultyWorkbookBuffer(assignment.subjectCode, assignment.section as 'A' | 'B', RUN);
    const upload = await uploadFaculty(facultyAccounts[assignment.employeeId], row.subject_id, row.section_id, buffer, 'duplicate.xlsx');
    expect(upload.status === 200, `expected duplicate response 200, got ${upload.status}: ${JSON.stringify(upload.body)}`);
    expect(upload.body.duplicate === true, 'duplicate flag missing');
  });

  section('Real TG Excel uploads');
  for (const [sectionName, employeeId] of [['A', 'AIDS-F02'], ['B', 'AIDS-F03']] as const) {
    await check('excel-tg', `Section ${sectionName} TG upload → apply`, async () => {
      const owner = facultyAccounts[employeeId];
      const buffer = tgWorkbookBuffer(sectionName, RUN);
      const upload = await uploadTg(owner, buffer, `TG-${sectionName}-${RUN}.xlsx`);
      expect(upload.status === 201, `upload status ${upload.status}: ${JSON.stringify(upload.body)}`);
      expect(upload.body.unresolved.length === 0, `unresolved: ${JSON.stringify(upload.body.unresolved)}`);
      const preview = await request(`/api/excel/imports/${upload.body.importId}/preview`, { token: owner.token });
      expect(preview.status === 200, `preview status ${preview.status}`);
      expect(preview.body.totalRows === 30, `preview rows ${preview.body.totalRows}`);
      expect(preview.body.counts.invalid === 0, `preview invalid ${preview.body.counts.invalid}`);
      const apply = await applyImport(owner, upload.body.importId);
      expect(apply.status === 200, `apply status ${apply.status}: ${JSON.stringify(apply.body)}`);
      expect(apply.body.status === 'COMPLETED', `apply status ${apply.body.status}`);
      expect(apply.body.counts.invalid === 0, `invalid rows ${apply.body.counts.invalid}`);
    });
  }

  section('Dashboard correctness against workbook values');
  await check('dashboard', 'HOD overview totals match uploaded & computed data', async () => {
    const res = await request('/api/hod/overview', { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.totals.data_pending === 0, `data_pending ${res.body.totals.data_pending}`);
    expect(res.body.totals.evaluated === 360, `evaluated ${res.body.totals.evaluated}`);
    expect(res.body.totals.eligible + res.body.totals.not_eligible === 360, 'eligible + not_eligible');
    expect(res.body.totals.tg_entered === 60, `tg_entered ${res.body.totals.tg_entered}`);
    expect(res.body.totals.tg_complete === 60, `tg_complete ${res.body.totals.tg_complete}`);
    expect(res.body.totals.tg_missing === 0, `tg_missing ${res.body.totals.tg_missing}`);
    expect(res.body.totals.outstanding === tgTotals().outstanding, `outstanding ${res.body.totals.outstanding}`);
    expect(Number(res.body.totals.total_dues) === tgTotals().totalDues, `dues ${res.body.totals.total_dues}`);
    expect(res.body.sections.every((s: any) => s.tg_complete === 30), 'section TG completeness');
  });

  await check('dashboard', 'Faculty overview per-assignment eligibility matches Excel values', async () => {
    const res = await request('/api/faculty/overview', { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.assignments.length === 12, `assignments ${res.body.assignments.length}`);
    for (const assignment of res.body.assignments) {
      const subjectIndex = VALIDATION_SUBJECTS.findIndex((s) => s.code === assignment.subject_code);
      const expected = expectedEligibility(subjectIndex, assignment.section_name);
      expect(assignment.student_count === 30, `${assignment.subject_code}/${assignment.section_name} students`);
      expect(assignment.evaluated_count === 30, `${assignment.subject_code}/${assignment.section_name} evaluated ${assignment.evaluated_count}`);
      expect(assignment.eligible_count === expected.eligible, `${assignment.subject_code}/${assignment.section_name} eligible ${assignment.eligible_count} != ${expected.eligible}`);
      expect(assignment.not_eligible_count === expected.notEligible, `${assignment.subject_code}/${assignment.section_name} not eligible ${assignment.not_eligible_count} != ${expected.notEligible}`);
      expect(assignment.data_pending_count === 0, `${assignment.subject_code}/${assignment.section_name} data pending ${assignment.data_pending_count}`);
    }
  });

  await check('dashboard', 'Faculty roster values match the uploaded workbook exactly', async () => {
    const row = assignmentByKey.get('AIDS501:A');
    const res = await request(`/api/faculty/subjects/${row.subject_id}/students?sectionId=${row.section_id}`, { token: facultyAccounts['AIDS-F01'].token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.students.length === 30, `students ${res.body.students.length}`);
    const subjectIndex = 0;
    for (const student of res.body.students) {
      const fixture = VALIDATION_STUDENTS.find((s) => s.enrollmentNumber === student.enrollment_number)!;
      const metrics = subjectMetrics(fixture.index, subjectIndex);
      expect(student.mst.MST1 === metrics.mst1, `${student.enrollment_number} MST1 ${student.mst.MST1} != ${metrics.mst1}`);
      expect(student.mst.MST2 === metrics.mst2, `${student.enrollment_number} MST2 ${student.mst.MST2} != ${metrics.mst2}`);
      expect(student.mst_final === metrics.bestMst, `${student.enrollment_number} best MST ${student.mst_final} != ${metrics.bestMst}`);
      expect(student.attendance_total === metrics.total, `${student.enrollment_number} attendance total`);
      expect(student.attendance_present === metrics.present, `${student.enrollment_number} attendance present`);
      expect(Number(student.attendance_pct) === metrics.attendancePct, `${student.enrollment_number} attendance pct`);
      expect(student.assignments_total === 8, `${student.enrollment_number} assignments total`);
      expect(student.assignments_completed === metrics.assignmentsCompleted, `${student.enrollment_number} assignments completed`);
      expect(student.eligibility === (metrics.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE'), `${student.enrollment_number} eligibility ${student.eligibility}`);
      expect(student.clearance_stage === 'DATA_PENDING', `${student.enrollment_number} stage ${student.clearance_stage}`);
    }
  });

  await check('dashboard', 'TG overview and roster match the TG workbook', async () => {
    const overview = await request('/api/tg/overview', { token: facultyAccounts['AIDS-F02'].token });
    expect(overview.status === 200, `overview status ${overview.status}`);
    const totalsA = tgTotals('A');
    expect(overview.body.totals.students === 30, `students ${overview.body.totals.students}`);
    expect(overview.body.totals.data_complete === 30, `complete ${overview.body.totals.data_complete}`);
    expect(overview.body.totals.outstanding === totalsA.outstanding, `outstanding ${overview.body.totals.outstanding} != ${totalsA.outstanding}`);
    expect(Number(overview.body.totals.total_dues) === totalsA.totalDues, `dues ${overview.body.totals.total_dues} != ${totalsA.totalDues}`);
    expect(overview.body.totals.fees_cleared === totalsA.feesCleared, `fees cleared ${overview.body.totals.fees_cleared} != ${totalsA.feesCleared}`);

    const roster = await request('/api/tg/students', { token: facultyAccounts['AIDS-F02'].token });
    expect(roster.status === 200, `roster status ${roster.status}`);
    expect(roster.body.students.length === 30, `roster students ${roster.body.students.length}`);
    for (const student of roster.body.students) {
      const fixture = VALIDATION_STUDENTS.find((s) => s.enrollmentNumber === student.enrollment_number)!;
      const t = tgMetrics(fixture.index);
      expect(student.fees_cleared === t.feesCleared, `${student.enrollment_number} fees`);
      expect(Number(student.erp_attendance_pct) === t.erpPct, `${student.enrollment_number} ERP pct ${student.erp_attendance_pct}`);
      expect(Number(student.total_dues) === t.totalDues, `${student.enrollment_number} dues ${student.total_dues}`);
    }
  });

  await check('dashboard', 'Student dashboard reflects uploaded data honestly', async () => {
    const res = await request('/api/student/overview', { token: workflowAccount.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.student.enrollment_number === workflowStudent!.enrollmentNumber, 'wrong student');
    expect(res.body.subjects.length === 6, `subjects ${res.body.subjects.length}`);
    expect(res.body.summary.overall_status === 'PENDING' || res.body.summary.overall_status === 'IN_PROGRESS', `overall ${res.body.summary.overall_status}`);
    expect(res.body.summary.tg_data_status === 'COMPLETE', `TG data ${res.body.summary.tg_data_status}`);
    expect(res.body.summary.total_dues === 0, `dues ${res.body.summary.total_dues}`);
    expect(res.body.summary.eligible === 6, `eligible subjects ${res.body.summary.eligible}`);
  });

  // Resolve student profile ids from the HOD roster (API identity, not guessed UUIDs).
  const roster = await request('/api/hod/students', { token: hod.token });
  expect(roster.status === 200, `HOD roster status ${roster.status}`);
  const profileByEnrollment = new Map<string, any>(
    roster.body.students.map((s: any) => [s.enrollment_number, s])
  );
  const workflowProfile = profileByEnrollment.get(workflowStudent!.enrollmentNumber);
  const staleProfile = profileByEnrollment.get(staleStudent!.enrollmentNumber);
  expect(workflowProfile, 'workflow student profile missing');
  expect(staleProfile, 'stale student profile missing');

  section('Detail views & recalculation');
  await check('detail', 'HOD student detail exposes the complete, honest record', async () => {
    const res = await request(`/api/hod/students/${workflowProfile.id}`, { token: hod.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.student.enrollment_number === workflowStudent!.enrollmentNumber, 'wrong student');
    expect(res.body.subjects.length === 6, `subjects ${res.body.subjects.length}`);
    expect(res.body.subjects.every((s: any) => s.faculty_stage === 'DATA_PENDING'), 'subject stages');
    expect(res.body.subjects.every((s: any) => s.eligibility_status === 'ELIGIBLE'), 'eligibility statuses');
    expect(res.body.summary.subjects_total === 6, `summary subjects ${res.body.summary.subjects_total}`);
    expect(res.body.summary.eligible === 6, `summary eligible ${res.body.summary.eligible}`);
    expect(res.body.summary.tg_data_status === 'COMPLETE', `TG data ${res.body.summary.tg_data_status}`);
    expect(res.body.summary.total_dues === 0, `dues ${res.body.summary.total_dues}`);
  });

  await check('detail', 'Faculty student detail matches the uploaded subject workbook', async () => {
    const row = assignmentByKey.get('AIDS501:A');
    const metrics = subjectMetrics(workflowStudent!.index, 0);
    const res = await request(`/api/faculty/students/${workflowProfile.id}?subjectId=${row.subject_id}`, {
      token: facultyAccounts['AIDS-F01'].token,
    });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.subject.subject_code === 'AIDS501', `subject ${res.body.subject.subject_code}`);
    expect(res.body.mst.length === 2, `MST rows ${res.body.mst.length}`);
    expect(Number(res.body.attendance.effective_pct) === metrics.attendancePct, `attendance ${res.body.attendance?.effective_pct}`);
    expect(res.body.eligibility.status === 'ELIGIBLE', `eligibility ${res.body.eligibility?.status}`);
    expect(res.body.clearance.faculty_stage === 'DATA_PENDING', `clearance ${res.body.clearance?.faculty_stage}`);
  });

  await check('detail', 'TG student detail matches the TG workbook', async () => {
    const t = tgMetrics(workflowStudent!.index);
    const res = await request(`/api/tg/students/${workflowProfile.id}`, { token: facultyAccounts['AIDS-F02'].token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.tg_record.data_status === 'COMPLETE', `data ${res.body.tg_record.data_status}`);
    expect(Number(res.body.tg_record.effective_pct) === t.erpPct, `pct ${res.body.tg_record.effective_pct}`);
    expect(Number(res.body.tg_record.total_dues) === t.totalDues, `dues ${res.body.tg_record.total_dues}`);
    expect(res.body.subjects.length === 6, `subjects ${res.body.subjects.length}`);
    expect(res.body.summary.eligible === 6, `eligible ${res.body.summary.eligible}`);
  });

  await check('detail', 'Manual eligibility recalculation keeps the same truthful statuses', async () => {
    const row = assignmentByKey.get('AIDS501:A');
    const res = await request(`/api/faculty/subjects/${row.subject_id}/recalculate`, {
      method: 'POST', token: facultyAccounts['AIDS-F01'].token, body: { sectionId: row.section_id },
    });
    expect(res.status === 200, `status ${res.status}: ${JSON.stringify(res.body)}`);
    expect(res.body.recalculated === 30, `recalculated ${res.body.recalculated}`);
    const sum = res.body.statuses.ELIGIBLE + res.body.statuses.NOT_ELIGIBLE + res.body.statuses.DATA_PENDING;
    expect(sum === 30, `status sum ${sum}`);
    expect(res.body.statuses.ELIGIBLE === expectedEligibility(0, 'A').eligible, `eligible ${res.body.statuses.ELIGIBLE}`);
  });

  section('Unknown-column mapping workflow');
  await check('excel-mapping', 'Unknown column requires explicit mapping and is remembered', async () => {
    const row = assignmentByKey.get('AIDS501:A');
    const owner = facultyAccounts['AIDS-F01'];
    const metrics = subjectMetrics(workflowStudent!.index, 0);
    const first = await uploadFaculty(owner, row.subject_id, row.section_id,
      mappingProbeWorkbook('AIDS501', workflowStudent!.enrollmentNumber, metrics.mst1, `${RUN}-map1`), 'mapping-probe.xlsx');
    expect(first.status === 201, `upload status ${first.status}: ${JSON.stringify(first.body)}`);
    expect(first.body.status === 'AWAITING_MAPPING', `status ${first.body.status}`);
    const proposed = first.body.sheets[0].proposed as any[];
    const column = proposed.find((p) => p.rawHeader === 'Quiz Score');
    expect(column, 'Quiz Score column missing from inspection');
    const mapping = { [String(column.columnIndex)]: 'IGNORE' };
    const mapped = await request(`/api/excel/imports/${first.body.importId}/mapping`, {
      method: 'POST', token: owner.token, body: { mapping },
    });
    expect(mapped.status === 200, `mapping status ${mapped.status}: ${JSON.stringify(mapped.body)}`);
    const preview = await request(`/api/excel/imports/${first.body.importId}/preview`, { token: owner.token });
    expect(preview.status === 200, `preview status ${preview.status}: ${JSON.stringify(preview.body)}`);
    expect(preview.body.counts.invalid === 0, `preview invalid ${preview.body.counts.invalid}`);
    const applied = await applyImport(owner, first.body.importId);
    expect(applied.status === 200, `apply status ${applied.status}: ${JSON.stringify(applied.body)}`);

    const second = await uploadFaculty(owner, row.subject_id, row.section_id,
      mappingProbeWorkbook('AIDS501', workflowStudent!.enrollmentNumber, metrics.mst1, `${RUN}-map2`), 'mapping-probe-2.xlsx');
    expect(second.status === 201, `second upload status ${second.status}: ${JSON.stringify(second.body)}`);
    expect(second.body.mappingReused === true, 'saved mapping was not reused');
    expect(second.body.status === 'AWAITING_CONFIRM', `second status ${second.body.status}`);
    const appliedSecond = await applyImport(owner, second.body.importId);
    expect(appliedSecond.status === 200, `second apply ${appliedSecond.status}: ${JSON.stringify(appliedSecond.body)}`);
  });

  section('Stale-clearance protection');
  await check('workflow', 'Data change after faculty verification marks the clearance stale', async () => {
    const row = assignmentByKey.get('AIDS501:A');
    const owner = facultyAccounts['AIDS-F01'];
    const verify = await request(`/api/clearance/subjects/${row.subject_id}/students/${staleProfile.id}/action`, {
      method: 'POST', token: owner.token,
      body: { sectionId: row.section_id, action: 'VERIFY', remarks: 'Pre-change verification' },
    });
    expect(verify.status === 200, `verify status ${verify.status}: ${JSON.stringify(verify.body)}`);
    expect(verify.body.exit_stage === 'VERIFIED', `exit ${verify.body.exit_stage}`);

    const original = subjectMetrics(staleStudent!.index, 0);
    const changed = original.mst1 === 25 ? 20 : original.mst1 + 1;
    const update = await uploadFaculty(owner, row.subject_id, row.section_id,
      singleStudentUpdateWorkbook('AIDS501', staleStudent!.enrollmentNumber, changed, `${RUN}-stale`), 'stale-update.xlsx');
    expect(update.status === 201, `update upload ${update.status}: ${JSON.stringify(update.body)}`);
    const applied = await applyImport(owner, update.body.importId);
    expect(applied.status === 200, `update apply ${applied.status}: ${JSON.stringify(applied.body)}`);

    const subjectList = await request(`/api/faculty/subjects/${row.subject_id}/students?sectionId=${row.section_id}`, { token: owner.token });
    const staleRow = subjectList.body.students.find((s: any) => s.enrollment_number === staleStudent!.enrollmentNumber);
    expect(staleRow?.clearance_stale_reason, 'stale reason was not set');
    expect(staleRow.clearance_stage === 'VERIFIED', `stage ${staleRow.clearance_stage}`);

    const hodAfter = await request('/api/hod/overview', { token: hod.token });
    expect(Number(hodAfter.body.totals.stale_clearances) >= 1, `stale count ${hodAfter.body.totals.stale_clearances}`);

    const reverify = await request(`/api/clearance/subjects/${row.subject_id}/students/${staleProfile.id}/action`, {
      method: 'POST', token: owner.token,
      body: { sectionId: row.section_id, action: 'VERIFY', remarks: 'Re-verified after corrected upload' },
    });
    expect(reverify.status === 200, `re-verify status ${reverify.status}: ${JSON.stringify(reverify.body)}`);
    const cleared = await request(`/api/hod/students?q=${staleStudent!.enrollmentNumber}`, { token: hod.token });
    const clearedRow = cleared.body.students.find((s: any) => s.enrollment_number === staleStudent!.enrollmentNumber);
    expect(Number(clearedRow?.stale_subjects ?? -1) === 0, `stale subjects ${clearedRow?.stale_subjects}`);
  });

  section('Full subject → TG → HOD workflow');
  await check('workflow', 'Faculty verify every subject for one student', async () => {
    for (const subject of VALIDATION_SUBJECTS) {
      const assignment = VALIDATION_ASSIGNMENTS.find((a) => a.subjectCode === subject.code && a.section === 'A')!;
      const row = assignmentByKey.get(`${subject.code}:A`);
      const owner = facultyAccounts[assignment.employeeId];
      const res = await request(`/api/clearance/subjects/${row.subject_id}/students/${workflowProfile.id}/action`, {
        method: 'POST', token: owner.token,
        body: { sectionId: row.section_id, action: 'VERIFY', remarks: `Verified against ${subject.code} workbook` },
      });
      expect(res.status === 200, `${subject.code} verify ${res.status}: ${JSON.stringify(res.body)}`);
      expect(res.body.exit_stage === 'VERIFIED', `${subject.code} exit ${res.body.exit_stage}`);
    }
  });

  await check('workflow', 'TG verifies and forwards the complete case', async () => {
    const tg = facultyAccounts['AIDS-F02'];
    const verify = await request(`/api/clearance/tg/students/${workflowProfile.id}/action`, {
      method: 'POST', token: tg.token, body: { action: 'VERIFY', remarks: 'TG data checked against ERP extract' },
    });
    expect(verify.status === 200, `TG verify ${verify.status}: ${JSON.stringify(verify.body)}`);
    expect(verify.body.exit_stage === 'VERIFIED', `TG verify exit ${verify.body.exit_stage}`);
    const forward = await request(`/api/clearance/tg/students/${workflowProfile.id}/action`, {
      method: 'POST', token: tg.token, body: { action: 'FORWARD', remarks: 'All six subjects cleared' },
    });
    expect(forward.status === 200, `TG forward ${forward.status}: ${JSON.stringify(forward.body)}`);
    expect(forward.body.exit_stage === 'FORWARDED', `TG forward exit ${forward.body.exit_stage}`);
    expect(forward.body.subject_rows === 6, `forwarded subjects ${forward.body.subject_rows}`);
  });

  await check('workflow', 'HOD approves the forwarded case', async () => {
    const res = await request(`/api/clearance/hod/students/${workflowProfile.id}/action`, {
      method: 'POST', token: hod.token, body: { action: 'APPROVE', remarks: 'Approved after complete verification' },
    });
    expect(res.status === 200, `HOD approve ${res.status}: ${JSON.stringify(res.body)}`);
    expect(res.body.exit_stage === 'APPROVED', `HOD exit ${res.body.exit_stage}`);
  });

  await check('workflow', 'Student dashboard shows CLEARED after final approval', async () => {
    const res = await request('/api/student/overview', { token: workflowAccount.token });
    expect(res.status === 200, `status ${res.status}`);
    expect(res.body.summary.overall_status === 'CLEARED', `overall ${res.body.summary.overall_status}`);
    expect(res.body.summary.hod_stage === 'APPROVED', `HOD stage ${res.body.summary.hod_stage}`);
    expect(res.body.summary.subjects_cleared === 6, `cleared subjects ${res.body.summary.subjects_cleared}`);
    expect(res.body.summary.forwarded === 6, `forwarded ${res.body.summary.forwarded}`);
    expect(res.body.summary.total_dues === 0, `dues ${res.body.summary.total_dues}`);
    expect(res.body.summary.next_action.toLowerCase().includes('no action required'), `next action: ${res.body.summary.next_action}`);
    expect(res.body.approval_actions.length >= 8, `approval actions ${res.body.approval_actions.length}`);
  });

  section('Notifications, audit, reports and CSV');
  await check('notifications', 'Workflow notifications reach the student and can be read', async () => {
    const count = await request('/api/notifications/unread-count', { token: workflowAccount.token });
    expect(count.status === 200, `unread status ${count.status}`);
    expect(count.body.unread_count > 0, `unread ${count.body.unread_count}`);
    const list = await request('/api/notifications?limit=50', { token: workflowAccount.token });
    expect(list.status === 200, `list status ${list.status}`);
    expect(list.body.notifications.length > 0, 'no notifications');
    const first = list.body.notifications[0];
    const read = await request(`/api/notifications/${first.id}/read`, { method: 'POST', token: workflowAccount.token });
    expect(read.status === 200, `read status ${read.status}`);
    const all = await request('/api/notifications/read-all', { method: 'POST', token: workflowAccount.token });
    expect(all.status === 200, `read-all status ${all.status}`);
    const after = await request('/api/notifications/unread-count', { token: workflowAccount.token });
    expect(after.body.unread_count === 0, `unread after read-all ${after.body.unread_count}`);
  });

  await check('audit', 'Approval ledger and audit log contain the real actions', async () => {
    const ledger = await request(`/api/audit/approval-actions?q=${workflowStudent!.enrollmentNumber}`, { token: hod.token });
    expect(ledger.status === 200, `ledger status ${ledger.status}`);
    expect(ledger.body.actions.length >= 8, `ledger actions ${ledger.body.actions.length}`);
    const actions = ledger.body.actions.map((a: any) => a.action);
    expect(actions.includes('VERIFY') && actions.includes('FORWARD') && actions.includes('APPROVE'), `actions ${actions.join(',')}`);

    const audit = await request('/api/audit/logs?action=HOD_APPROVAL_APPROVE', { token: hod.token });
    expect(audit.status === 200, `audit status ${audit.status}`);
    expect(audit.body.pagination.total >= 1, 'HOD approval audit entry missing');
    const uploads = await request('/api/audit/logs?action=EXCEL_IMPORT_APPLIED', { token: hod.token });
    expect(uploads.body.pagination.total >= 14, `import audit entries ${uploads.body.pagination.total}`);
  });

  await check('reports', 'Reports overview, sections, subjects and student filter are consistent', async () => {
    const overview = await request('/api/reports/overview', { token: hod.token });
    expect(overview.status === 200, `overview ${overview.status}`);
    expect(overview.body.summary.total === 60, `total ${overview.body.summary.total}`);
    expect(overview.body.summary.cleared === 1, `cleared ${overview.body.summary.cleared}`);
    expect(overview.body.sections.length === 2, `sections ${overview.body.sections.length}`);
    expect(overview.body.sections.every((s: any) => s.students === 30), 'section student counts');

    const sections = await request('/api/reports/sections', { token: hod.token });
    expect(sections.status === 200 && sections.body.sections.length === 2, 'sections report');

    const subjects = await request('/api/reports/subjects', { token: hod.token });
    expect(subjects.status === 200 && subjects.body.subjects.length === 12, `subjects report ${subjects.body.subjects?.length}`);

    const students = await request(`/api/reports/students?q=${workflowStudent!.enrollmentNumber}`, { token: hod.token });
    expect(students.status === 200, `students report ${students.status}`);
    expect(students.body.pagination.total === 1, `filtered total ${students.body.pagination.total}`);
    expect(students.body.students[0].derived_status === 'CLEARED', `derived ${students.body.students[0]?.derived_status}`);

    const csv = await request('/api/reports/export/students.csv', { token: hod.token });
    expect(csv.status === 200, `csv status ${csv.status}`);
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines.length === 61, `csv lines ${lines.length}`);
    expect(lines[0].startsWith('Enrollment,Student'), 'csv header');
  });

  section('Admin surfaces');
  await check('admin', 'Import history, user directory and settings are usable', async () => {
    const imports = await request('/api/admin/imports?limit=50', { token: hod.token });
    expect(imports.status === 200, `imports ${imports.status}`);
    expect(imports.body.pagination.total >= 15, `imports total ${imports.body.pagination.total}`);
    expect(imports.body.imports.every((i: any) => i.status === 'COMPLETED'), 'all imports completed');

    const users = await request('/api/admin/users?q=24AIDS050', { token: hod.token });
    expect(users.status === 200, `users ${users.status}`);
    expect(users.body.pagination.total === 1, `user search total ${users.body.pagination.total}`);

    const settings = await request('/api/admin/settings', { token: hod.token });
    expect(settings.status === 200, `settings ${settings.status}`);
    expect(settings.body.settings.length >= 4, `settings ${settings.body.settings.length}`);
  });

  await check('admin', 'HOD broadcast reaches all active students', async () => {
    const res = await request('/api/admin/broadcast', {
      method: 'POST', token: hod.token,
      body: { title: `Validation notice ${RUN}`, message: 'This is a validation broadcast from the real-data E2E suite.', roles: ['STUDENT'] },
    });
    expect(res.status === 200, `broadcast ${res.status}: ${JSON.stringify(res.body)}`);
    expect(res.body.recipients === 60, `recipients ${res.body.recipients}`);
  });

  await check('admin', 'Status toggle and password reset obey forced-rotation rules', async () => {
    const targetUser = (await request('/api/admin/users?q=24AIDS050', { token: hod.token })).body.users[0];
    expect(targetUser, 'target user missing');
    const reset = await request(`/api/admin/users/${targetUser.id}/reset-password`, { method: 'POST', token: hod.token });
    expect(reset.status === 200, `reset ${reset.status}: ${JSON.stringify(reset.body)}`);
    const temp = reset.body.temporary_password;
    expect(typeof temp === 'string' && temp.length >= 12, 'temporary password missing');

    const loginTemp = await login('24AIDS050', temp);
    expect(loginTemp.status === 200 && loginTemp.body.user.mustChangePassword === true, 'temporary password should force rotation');
    const changeBack = await request('/api/auth/change-password', {
      method: 'POST', token: loginTemp.body.token,
      body: { currentPassword: temp, newPassword: FINAL_PASSWORD },
    });
    expect(changeBack.status === 200, `temp change ${changeBack.status}`);

    const deactivate = await request(`/api/admin/users/${targetUser.id}/status`, {
      method: 'POST', token: hod.token, body: { status: 'INACTIVE', reason: 'E2E validation toggle' },
    });
    expect(deactivate.status === 200 && deactivate.body.user.status === 'INACTIVE', 'deactivate failed');
    const blockedLogin = await login('24AIDS050', FINAL_PASSWORD);
    expect(blockedLogin.status === 401, `inactive login ${blockedLogin.status}`);
    const reactivate = await request(`/api/admin/users/${targetUser.id}/status`, {
      method: 'POST', token: hod.token, body: { status: 'ACTIVE', reason: 'E2E validation restore' },
    });
    expect(reactivate.status === 200 && reactivate.body.user.status === 'ACTIVE', 'reactivate failed');
    const restored = await login('24AIDS050', FINAL_PASSWORD);
    expect(restored.status === 200, `restored login ${restored.status}`);
  });

  section('Authorization matrix');
  await check('security', 'Role boundaries reject cross-role access', async () => {
    const studentHod = await request('/api/hod/overview', { token: workflowAccount.token });
    expect(studentHod.status === 403, `student → HOD ${studentHod.status}`);
    const facultyAdmin = await request('/api/admin/overview', { token: facultyAccounts['AIDS-F01'].token });
    expect(facultyAdmin.status === 403, `faculty → admin ${facultyAdmin.status}`);
    const anonymous = await request('/api/hod/overview');
    expect(anonymous.status === 401, `anonymous ${anonymous.status}`);
    const row = assignmentByKey.get('AIDS501:A');
    const tgAsFaculty = await uploadTg(facultyAccounts['AIDS-F01'], tgWorkbookBuffer('A', `${RUN}-deny`), 'denied-tg.xlsx');
    expect(tgAsFaculty.status === 403, `faculty → TG upload ${tgAsFaculty.status}`);
    const facultyAsTg = await uploadFaculty(facultyAccounts['AIDS-F02'], row.subject_id, row.section_id,
      facultyWorkbookBuffer('AIDS501', 'A', `${RUN}-deny2`), 'denied-faculty.xlsx');
    expect(facultyAsTg.status === 403, `TG-only route missing FACULTY role? got ${facultyAsTg.status}`);
    const wrongSubject = await uploadFaculty(facultyAccounts['AIDS-F01'], assignmentByKey.get('AIDS502:A').subject_id,
      assignmentByKey.get('AIDS502:A').section_id, facultyWorkbookBuffer('AIDS502', 'A', `${RUN}-deny3`), 'denied-subject.xlsx');
    expect(wrongSubject.status === 403, `unassigned subject ${wrongSubject.status}`);
  });

  section('Excel history');
  await check('excel-history', 'Faculty and TG import history is scoped to the uploader', async () => {
    const facultyHistory = await request('/api/excel/imports?scope=FACULTY_SUBJECT&limit=50', { token: facultyAccounts['AIDS-F01'].token });
    expect(facultyHistory.status === 200, `faculty history ${facultyHistory.status}`);
    // F01 owns two subjects + two mapping probes + one stale update workbook.
    expect(facultyHistory.body.imports.length === 5, `F01 imports ${facultyHistory.body.imports.length} (expected 5)`);
    expect(facultyHistory.body.imports.every((i: any) => i.status === 'COMPLETED'), 'faculty imports all completed');
    const tgHistory = await request('/api/excel/imports?scope=TG_OVERALL&limit=50', { token: facultyAccounts['AIDS-F02'].token });
    expect(tgHistory.status === 200, `tg history ${tgHistory.status}`);
    expect(tgHistory.body.imports.length === 1, `F02 TG imports ${tgHistory.body.imports.length}`);
    expect(tgHistory.body.imports[0].status === 'COMPLETED', 'TG import status');
  });

  section('Result');
  const total = passed + failed;
  console.log(`\n${passed}/${total} checks passed, ${failed} failed.`);
  if (failed > 0) {
    console.log('\nFailures:');
    for (const failure of results.filter((r) => !r.ok)) {
      console.log(`  ✗ [${failure.area}] ${failure.name}: ${failure.detail}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\n✗ E2E aborted:', err);
  process.exit(1);
});
