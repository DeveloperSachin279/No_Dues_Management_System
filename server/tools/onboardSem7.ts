/**
 * Incremental Sem-7 onboarding script (NON-DESTRUCTIVE to existing Sem 5 data).
 * - Creates Sem 7 Section A, 4 Sem 7 subjects, Ms. Ruchi Jain (TG + Faculty),
 *   and imports all 56 Sem 7 students from the live 7th Sem Google Sheet.
 * - Executes initial 7th Sem Google Sheet + Sheet15 TG sync.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import XLSX from 'xlsx';
import db, { initDb } from '../db/db.js';
import {
  DEFAULT_SEM7_GOOGLE_SHEET_URL,
  fetchGoogleSheetBuffer,
  syncFromGoogleSheet,
} from '../services/googleSheetsSync.js';

async function main() {
  await initDb();

  // 1. Lookup active session, department, Sem 7, and active policy version
  const { rows: sesRows } = await db.query(`SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`);
  if (!sesRows[0]) throw new Error('No active session found.');
  const sessionId: string = sesRows[0].id;

  const { rows: deptRows } = await db.query(`SELECT id, code FROM departments LIMIT 1`);
  if (!deptRows[0]) throw new Error('No department found.');
  const deptId: string = deptRows[0].id;

  const { rows: semRows } = await db.query(`SELECT id FROM semesters WHERE semester_number = 7 LIMIT 1`);
  if (!semRows[0]) throw new Error('Semester 7 row missing.');
  const sem7Id: string = semRows[0].id;

  const { rows: polRows } = await db.query(`SELECT id FROM eligibility_policy_versions WHERE is_active = TRUE ORDER BY version DESC LIMIT 1`);
  const policyVersionId: string | null = polRows[0]?.id ?? null;

  const roleRows = await db.query(`SELECT id, name FROM roles`);
  const roleIds = Object.fromEntries(roleRows.rows.map((r: any) => [r.name, r.id])) as Record<string, string>;

  // 2. Ensure Sem 7 Section A exists
  const { rows: secRows } = await db.query(
    `INSERT INTO sections (id, department_id, session_id, semester_id, name, is_active)
     VALUES ($1, $2, $3, $4, 'A', TRUE)
     ON CONFLICT (department_id, session_id, semester_id, name) DO UPDATE SET is_active = TRUE
     RETURNING id`,
    [crypto.randomUUID(), deptId, sessionId, sem7Id]
  );
  const sem7SecAId: string = secRows[0].id;

  // 3. Ensure 4 Sem 7 Subjects exist
  const sem7Subjects = [
    { code: 'AD701', name: 'AI for Computer Vision', credits: 4 },
    { code: 'AD702', name: 'Cloud Computing (Dept Elective)', credits: 4 },
    { code: 'AD703', name: 'Data Visualization (Open Elective)', credits: 4 },
    { code: 'AD706', name: 'Major Project', credits: 4 },
  ];
  const subjectIds: Record<string, string> = {};
  for (const sub of sem7Subjects) {
    const { rows } = await db.query(
      `INSERT INTO subjects (id, code, name, department_id, session_id, semester_id, credits, current_policy_version_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ACTIVE')
       ON CONFLICT (code, session_id) DO UPDATE SET
         name = EXCLUDED.name,
         semester_id = EXCLUDED.semester_id,
         current_policy_version_id = COALESCE(subjects.current_policy_version_id, EXCLUDED.current_policy_version_id),
         status = 'ACTIVE'
       RETURNING id`,
      [crypto.randomUUID(), sub.code, sub.name, deptId, sessionId, sem7Id, sub.credits, policyVersionId]
    );
    subjectIds[sub.code] = rows[0].id;
  }

  // 4. Create Ms. Ruchi Jain (TG for Sem 7 Sec A + Faculty for Sem 7 subjects)
  const facHash = bcrypt.hashSync('Fac@2026!', 10);
  let ruchiUserId: string;
  const existingRuchi = await db.query(`SELECT id FROM users WHERE username = 'sistec-f07' OR lower(email) = 'ruchi.jain@sistec.edu.in' LIMIT 1`);
  if (existingRuchi.rows[0]) {
    ruchiUserId = existingRuchi.rows[0].id;
  } else {
    ruchiUserId = crypto.randomUUID();
    await db.query(
      `INSERT INTO users (id, username, email, password_hash, full_name, status, must_change_password)
       VALUES ($1, 'sistec-f07', 'ruchi.jain@sistec.edu.in', $2, 'Ms. Ruchi Jain', 'ACTIVE', FALSE)`,
      [ruchiUserId, facHash]
    );
  }
  for (const [roleName, isPrimary] of [['TG', true]] as const) {
    await db.query(
      `INSERT INTO user_roles (id, user_id, role_id, is_primary)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [crypto.randomUUID(), ruchiUserId, roleIds[roleName], isPrimary]
    );
  }
  await db.query(
    `DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2`,
    [ruchiUserId, roleIds.FACULTY]
  );

  const existingFp = await db.query(`SELECT id FROM faculty_profiles WHERE user_id = $1 LIMIT 1`, [ruchiUserId]);
  let ruchiFpId: string;
  if (existingFp.rows[0]) {
    ruchiFpId = existingFp.rows[0].id;
  } else {
    ruchiFpId = crypto.randomUUID();
    await db.query(
      `INSERT INTO faculty_profiles (id, user_id, employee_id, designation, department_id, status)
       VALUES ($1, $2, 'SISTEC-F07', 'Assistant Professor', $3, 'ACTIVE')`,
      [ruchiFpId, ruchiUserId, deptId]
    );
  }

  await db.query(
    `INSERT INTO tg_section_assignments (id, tg_id, section_id, session_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tg_id, section_id, session_id) DO NOTHING`,
    [crypto.randomUUID(), ruchiFpId, sem7SecAId, sessionId]
  );

  for (const subId of Object.values(subjectIds)) {
    await db.query(
      `INSERT INTO faculty_subject_assignments (id, faculty_id, subject_id, section_id, is_tg_of_section)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (faculty_id, subject_id, section_id) DO NOTHING`,
      [crypto.randomUUID(), ruchiFpId, subId, sem7SecAId]
    );
  }

  // 5. Extract exact 56 unique Sem 7 students from Google Sheet AD_701
  const buf = await fetchGoogleSheetBuffer(DEFAULT_SEM7_GOOGLE_SHEET_URL);
  const wb = XLSX.read(buf, { type: 'buffer' });
  const ad701Rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets['AD_701'], { header: 1, defval: '' });

  const sem7Students = new Map<string, string>();
  for (const r of ad701Rows) {
    const cells = r.map((c: any) => String(c ?? '').trim());
    const enrIdx = cells.findIndex((c: string) => /^0187[a-z]{2}\d{6}$/i.test(c));
    if (enrIdx >= 0) {
      const enr = cells[enrIdx].toUpperCase();
      const name = (cells[enrIdx + 1] || enr).replace(/\s+/g, ' ').trim();
      if (!sem7Students.has(enr)) sem7Students.set(enr, name);
    }
  }

  const studentHash = bcrypt.hashSync('Student@2026!', 10);
  let insertedStudents = 0;
  for (const [enr, fullName] of sem7Students.entries()) {
    const existingSt = await db.query(`SELECT id FROM students WHERE enrollment_number = $1 LIMIT 1`, [enr]);
    if (existingSt.rows[0]) continue;

    const uId = crypto.randomUUID();
    const uname = enr.toLowerCase();
    const email = `${uname}@sistec.edu.in`;
    await db.query(
      `INSERT INTO users (id, username, email, password_hash, full_name, status, must_change_password)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE', FALSE)
       ON CONFLICT (username) DO NOTHING`,
      [uId, uname, email, studentHash, fullName]
    );
    const { rows: uLookup } = await db.query(`SELECT id FROM users WHERE username = $1 LIMIT 1`, [uname]);
    const finalUid = uLookup[0].id;

    await db.query(
      `INSERT INTO user_roles (id, user_id, role_id, is_primary)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [crypto.randomUUID(), finalUid, roleIds.STUDENT]
    );

    await db.query(
      `INSERT INTO students (id, user_id, enrollment_number, full_name, email, department_id, session_id, semester_id, section_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ACTIVE')
       ON CONFLICT (enrollment_number) DO NOTHING`,
      [crypto.randomUUID(), finalUid, enr, fullName, email, deptId, sessionId, sem7Id, sem7SecAId]
    );
    insertedStudents++;
  }

  console.log(`✓ Sem 7 setup: Section A (${sem7SecAId.slice(0, 8)}), TG Ms. Ruchi Jain (sistec-f07), ${sem7Subjects.length} subjects, ${insertedStudents} newly inserted students (sheet total: ${sem7Students.size}).`);

  // 6. Execute live 7th Sem sync (subjects + Sheet15 TG + Attendance + RGPV Assessment)
  const syncRes = await syncFromGoogleSheet(DEFAULT_SEM7_GOOGLE_SHEET_URL, ruchiUserId, 'TG');
  console.log('✓ Initial Sem 7 Sync Outcome:', JSON.stringify(syncRes));

  // Verify Sem 5 untouched
  const { rows: counts } = await db.query(
    `SELECT sem.semester_number, count(*)::int AS students
       FROM students st JOIN semesters sem ON sem.id = st.semester_id
      WHERE st.status = 'ACTIVE'
      GROUP BY sem.semester_number ORDER BY sem.semester_number`
  );
  console.log('✓ Active student counts by semester:', JSON.stringify(counts));
  process.exit(0);
}

main().catch((err) => {
  console.error('✗ onboardSem7 failed:', err);
  process.exit(1);
});

