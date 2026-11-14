/**
 * Master-data onboarding CLI (real institutional data).
 *
 *   npm run db:onboard -- --file docs/templates/master-data-template.xlsx \
 *     --password "ChangeMe#2026" --dry-run
 *
 * The workbook format is documented by `npm run db:onboard:template`.
 * The target database must be empty: run `npm run db:backup` and
 * `npm run db:reset -- --confirm=RESET-DEMO-DATA` first.
 *
 * Every account receives the supplied temporary password and MUST change it on
 * first login. No academic marks are created; those come from real faculty/TG
 * Excel uploads.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { resolveSupabaseConnectionString } from './resolveConnection.js';
import {
  MasterData, MasterWorkbookError, parseMasterWorkbook, summarizeMasterData,
} from './onboardCore.js';
import '../config/env.js';

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) {
    const value = process.argv[index + 1];
    if (value && !value.startsWith('--')) return value;
  }
  return undefined;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function assertStrongEnough(password: string): void {
  if (password.length < 12) fail('Temporary password must be at least 12 characters.');
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    fail('Temporary password must include lower-case, upper-case and numeric characters.');
  }
}

async function assertTargetEmpty(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ users: number; students: number; faculty: number; subjects: number }>(
    `SELECT
       (SELECT count(*)::int FROM users) AS users,
       (SELECT count(*)::int FROM students) AS students,
       (SELECT count(*)::int FROM faculty_profiles) AS faculty,
       (SELECT count(*)::int FROM subjects) AS subjects`
  );
  const counts = rows[0];
  if (counts.users > 0 || counts.students > 0 || counts.faculty > 0 || counts.subjects > 0) {
    fail(
      `DATABASE_NOT_EMPTY (users=${counts.users}, students=${counts.students}, ` +
      `faculty=${counts.faculty}, subjects=${counts.subjects}). ` +
      'Run db:reset first or use a fresh database.'
    );
  }
}

interface ApplyResult {
  departmentId: string;
  sessionId: string;
  sectionIds: Record<string, string>;
  subjectIds: Record<string, string>;
  facultyProfileIds: Record<string, string>;
  studentIds: Record<string, string>;
  hodUserId: string;
}

function emailDomain(hodEmail: string): string {
  const at = hodEmail.lastIndexOf('@');
  return at >= 0 ? hodEmail.slice(at + 1).toLowerCase() : 'college.local';
}

async function applyMasterData(
  client: pg.PoolClient,
  data: MasterData,
  password: string
): Promise<ApplyResult> {
  const q = (sql: string, params: any[] = []) => client.query(sql, params);
  const one = async (sql: string, params: any[] = []) => (await q(sql, params)).rows[0];
  const passwordHash = bcrypt.hashSync(password, 12);
  const domain = emailDomain(data.hod.email);

  await q('BEGIN');
  await q(`SET LOCAL timezone = 'UTC'`);

  // ---- roles
  for (const roleName of ['HOD', 'FACULTY', 'TG', 'STUDENT']) {
    await q(`INSERT INTO roles (id, name) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING`, [crypto.randomUUID(), roleName]);
  }
  const roleRows = await q(`SELECT name, id FROM roles`);
  const roleIds = Object.fromEntries(roleRows.rows.map((r: any) => [r.name, r.id])) as Record<string, string>;

  // ---- institution
  const dept = await one(
    `INSERT INTO departments (id, code, name) VALUES ($1,$2,$3) RETURNING id`,
    [crypto.randomUUID(), data.settings.departmentCode.toUpperCase(), data.settings.departmentName]
  );

  const session = await one(
    `INSERT INTO academic_sessions (id, session_name, is_active) VALUES ($1,$2,TRUE) RETURNING id`,
    [crypto.randomUUID(), data.settings.session]
  );

  const semesterIds: Record<number, string> = {};
  for (let n = 1; n <= 10; n++) {
    const row = await one(
      `INSERT INTO semesters (id, semester_number, name) VALUES ($1,$2,$3)
       ON CONFLICT (semester_number) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [crypto.randomUUID(), n, `Semester ${n}`]
    );
    semesterIds[n] = row.id;
  }

  // ---- HOD
  const hodUser = await one(
    `INSERT INTO users (id, username, email, password_hash, full_name, status, must_change_password)
     VALUES ($1,$2,$3,$4,$5,'ACTIVE',TRUE) RETURNING id`,
    [crypto.randomUUID(), data.hod.username, data.hod.email, passwordHash, data.hod.fullName]
  );
  await q(
    `INSERT INTO user_roles (id, user_id, role_id, is_primary) VALUES ($1,$2,$3,TRUE)`,
    [crypto.randomUUID(), hodUser.id, roleIds.HOD]
  );

  // ---- default policy
  const policy = await one(
    `INSERT INTO eligibility_policies (id, name, description, created_by)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [
      crypto.randomUUID(),
      'Institution Default Subject Clearance Policy',
      `Attendance ≥ ${data.settings.minAttendancePct}%, best-MST ≥ ${data.settings.minMstMarks}/${data.settings.maxMstMarks}, ` +
      `${data.settings.requiredAssignments} assignments required. Created during master onboarding.`,
      hodUser.id,
    ]
  );
  const policyVersion = await one(
    `INSERT INTO eligibility_policy_versions
       (id, policy_id, version, min_attendance_pct, min_mst_marks, max_mst_marks, mst_calc_method,
        required_assignments, assignment_completion_pct, effective_from, is_active)
     VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,CURRENT_DATE,TRUE) RETURNING id`,
    [
      crypto.randomUUID(), policy.id, data.settings.minAttendancePct, data.settings.minMstMarks,
      data.settings.maxMstMarks, data.settings.mstCalcMethod, data.settings.requiredAssignments,
      data.settings.assignmentCompletionPct,
    ]
  );

  // ---- sections
  const sectionIds: Record<string, string> = {};
  for (const section of data.sections) {
    const row = await one(
      `INSERT INTO sections (id, department_id, session_id, semester_id, name, is_active)
       VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING id`,
      [crypto.randomUUID(), dept.id, session.id, semesterIds[section.semester], section.name]
    );
    sectionIds[section.name] = row.id;
  }

  // ---- faculty
  const facultyProfileIds: Record<string, string> = {};
  for (const member of data.faculty) {
    const username = member.employeeId.toLowerCase();
    const user = await one(
      `INSERT INTO users (id, username, email, password_hash, full_name, status, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id`,
      [
        crypto.randomUUID(), username, member.email, passwordHash, member.fullName,
        member.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      ]
    );
    const orderedRoles = member.roles.includes('FACULTY')
      ? ['FACULTY', ...member.roles.filter((r) => r !== 'FACULTY')]
      : member.roles;
    for (let i = 0; i < orderedRoles.length; i++) {
      await q(
        `INSERT INTO user_roles (id, user_id, role_id, is_primary) VALUES ($1,$2,$3,$4)`,
        [crypto.randomUUID(), user.id, roleIds[orderedRoles[i]], i === 0]
      );
    }
    const profile = await one(
      `INSERT INTO faculty_profiles (id, user_id, employee_id, designation, department_id, status)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [crypto.randomUUID(), user.id, member.employeeId, member.designation, dept.id, member.status]
    );
    facultyProfileIds[member.employeeId] = profile.id;
  }

  // ---- subjects
  const subjectIds: Record<string, string> = {};
  for (const subject of data.subjects) {
    const row = await one(
      `INSERT INTO subjects
         (id, code, name, department_id, session_id, semester_id, credits, current_policy_version_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') RETURNING id`,
      [
        crypto.randomUUID(), subject.code, subject.name, dept.id, session.id,
        semesterIds[subject.semester], subject.credits, policyVersion.id,
      ]
    );
    subjectIds[subject.code] = row.id;
  }

  // ---- teaching assignments
  for (const assignment of data.assignments) {
    await q(
      `INSERT INTO faculty_subject_assignments (id, faculty_id, subject_id, section_id)
       VALUES ($1,$2,$3,$4)`,
      [
        crypto.randomUUID(), facultyProfileIds[assignment.employeeId],
        subjectIds[assignment.subjectCode], sectionIds[assignment.section],
      ]
    );
  }

  // ---- TG section responsibilities
  for (const member of data.faculty) {
    if (!member.roles.includes('TG')) continue;
    for (const section of member.tgSections) {
      await q(
        `INSERT INTO tg_section_assignments (id, tg_id, section_id, session_id)
         VALUES ($1,$2,$3,$4) ON CONFLICT (tg_id, section_id, session_id) DO NOTHING`,
        [crypto.randomUUID(), facultyProfileIds[member.employeeId], sectionIds[section], session.id]
      );
    }
  }

  // ---- students + accounts
  const studentIds: Record<string, string> = {};
  for (const student of data.students) {
    const username = student.enrollmentNumber.toLowerCase();
    const email = student.email || `${username}@${domain}`;
    const user = await one(
      `INSERT INTO users (id, username, email, password_hash, full_name, status, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE) RETURNING id`,
      [
        crypto.randomUUID(), username, email, passwordHash, student.fullName,
        student.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      ]
    );
    await q(
      `INSERT INTO user_roles (id, user_id, role_id, is_primary) VALUES ($1,$2,$3,TRUE)`,
      [crypto.randomUUID(), user.id, roleIds.STUDENT]
    );
    const row = await one(
      `INSERT INTO students
         (id, user_id, enrollment_number, full_name, email, phone, department_id, session_id, semester_id, section_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [
        crypto.randomUUID(), user.id, student.enrollmentNumber, student.fullName, email, student.phone,
        dept.id, session.id, semesterIds[data.settings.semester], sectionIds[student.section], student.status,
      ]
    );
    studentIds[student.enrollmentNumber] = row.id;
  }

  // ---- workflow skeleton (true initial states; no fabricated academic data)
  await q(
    `INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
     SELECT gen_random_uuid(), st.id, sub.id, st.section_id, 'DATA_PENDING', now()
       FROM students st CROSS JOIN subjects sub
      WHERE st.status = 'ACTIVE'
     ON CONFLICT (student_id, subject_id) DO NOTHING`
  );
  await q(
    `INSERT INTO eligibility_results (id, student_id, subject_id, policy_version_id, status)
     SELECT gen_random_uuid(), st.id, sub.id, $1, 'DATA_PENDING'
       FROM students st CROSS JOIN subjects sub
      WHERE st.status = 'ACTIVE'
     ON CONFLICT (student_id, subject_id) DO NOTHING`,
    [policyVersion.id]
  );
  await q(
    `INSERT INTO tg_clearances (id, student_id, session_id, tg_stage)
     SELECT gen_random_uuid(), st.id, $1, 'NOT_STARTED'
       FROM students st WHERE st.status = 'ACTIVE'
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [session.id]
  );
  await q(
    `INSERT INTO hod_approvals (id, student_id, session_id, hod_stage)
     SELECT gen_random_uuid(), st.id, $1, 'PENDING'
       FROM students st WHERE st.status = 'ACTIVE'
     ON CONFLICT (student_id, session_id) DO NOTHING`,
    [session.id]
  );

  // ---- system settings
  const tgMap: Record<string, string> = {};
  for (const section of data.sections) {
    const owner = data.faculty.find((f) => f.roles.includes('TG') && f.tgSections.includes(section.name));
    if (owner) tgMap[section.name] = owner.employeeId;
  }

  const settings: Array<[string, unknown]> = [
    ['active_session_id', session.id],
    ['session', { current: data.settings.session, previous: null }],
    ['cohorts_active', [{
      session: session.id,
      semester: semesterIds[data.settings.semester],
      sections: data.sections.map((s) => sectionIds[s.name]),
      label: `Semester ${data.settings.semester}`,
    }]],
    ['tg_section_map', tgMap],
  ];
  for (const [key, value] of settings) {
    await q(
      `INSERT INTO system_settings (key, value, updated_by) VALUES ($1,$2,$3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), hodUser.id]
    );
  }

  // ---- audit entry
  await q(
    `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, new_value, reason)
     VALUES ($1,$2,'HOD','ONBOARD_MASTER_DATA','system','onboarding',$3,$4)`,
    [
      crypto.randomUUID(), hodUser.id,
      JSON.stringify({
        department: data.settings.departmentCode,
        session: data.settings.session,
        semester: data.settings.semester,
        students: data.students.length,
        faculty: data.faculty.length,
        subjects: data.subjects.length,
        assignments: data.assignments.length,
        warnings: data.warnings.length,
      }),
      'Real institutional master data loaded via onboarding workbook',
    ]
  );

  await q('COMMIT');

  return {
    departmentId: dept.id,
    sessionId: session.id,
    sectionIds,
    subjectIds,
    facultyProfileIds,
    studentIds,
    hodUserId: hodUser.id,
  };
}

async function main(): Promise<void> {
  const file = arg('file');
  const password = arg('password');
  const dryRun = flag('dry-run');
  const json = flag('json');

  if (!file) fail('Missing --file=<master-data.xlsx>.');
  if (!fs.existsSync(file)) fail(`File not found: ${file}`);
  if (!file.toLowerCase().endsWith('.xlsx')) fail('Only .xlsx workbooks are accepted.');
  if (!dryRun && !password) fail('Missing --password=<temporary password> (required unless --dry-run).');
  if (password) assertStrongEnough(password);

  let data: MasterData;
  try {
    data = parseMasterWorkbook(fs.readFileSync(file));
  } catch (err) {
    if (err instanceof MasterWorkbookError) {
      console.error('✗ Workbook validation failed:');
      for (const issue of err.issues) console.error(`  - ${issue}`);
      process.exit(1);
    }
    throw err;
  }

  const conn = await resolveSupabaseConnectionString();
  if (!conn) fail('No DATABASE_URL / SUPABASE_DB_PASSWORD found in environment.');

  const pool = new pg.Pool({ connectionString: conn, ssl: { rejectUnauthorized: false }, application_name: 'ndms-onboard' });
  try {
    await assertTargetEmpty(pool);

    if (dryRun) {
      const summary = summarizeMasterData(data);
      if (json) console.log(JSON.stringify({ dryRun: true, ...summary }, null, 2));
      else {
        console.log('✓ Workbook valid. Dry run — no data written.');
        printSummary(data);
      }
      return;
    }

    const client = await pool.connect();
    let result: ApplyResult;
    try {
      result = await applyMasterData(client, data, password!);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    if (json) {
      console.log(JSON.stringify({
        applied: true,
        ...summarizeMasterData(data),
        sessionId: result.sessionId,
        departmentId: result.departmentId,
      }, null, 2));
    } else {
      console.log('✓ Master data onboarded successfully.');
      printSummary(data);
      console.log(`  HOD login: ${data.hod.username} (must change password on first login)`);
      console.log('  Next: distribute temporary credentials, then upload faculty/TG workbooks.');
    }
  } finally {
    await pool.end();
  }
}

function printSummary(data: MasterData): void {
  console.log(`  Department : ${data.settings.departmentCode} — ${data.settings.departmentName}`);
  console.log(`  Session    : ${data.settings.session} / Semester ${data.settings.semester}`);
  console.log(`  Sections   : ${data.sections.map((s) => s.name).join(', ')}`);
  console.log(`  Students   : ${data.students.length}`);
  console.log(`  Faculty    : ${data.faculty.length}`);
  console.log(`  Subjects   : ${data.subjects.length}`);
  console.log(`  Assignments: ${data.assignments.length}`);
  console.log(`  TGs        : ${data.faculty.filter((f) => f.roles.includes('TG')).length}`);
  if (data.warnings.length > 0) {
    console.log(`  ⚠ Warnings (${data.warnings.length}):`);
    for (const warning of data.warnings) console.log(`    - ${warning}`);
  }
}

main().catch((err) => {
  console.error('✗ Onboarding failed:', err);
  process.exit(1);
});
