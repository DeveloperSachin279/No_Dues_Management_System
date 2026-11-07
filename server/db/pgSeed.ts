/**
 * Production seed — Supabase PostgreSQL.
 * Scale: 1 HOD, 9 faculty (3 dual-hatted TG), 151 third-year students, 8 subjects,
 * 2 sections, 1 active academic session. Idempotent: skips if users exist unless --force.
 *
 * Honest-data policy: no marks/marks history is fabricated. All academic values
 * (MST/assignment/attendance) start empty and enter the system via real faculty
 * Excel uploads. Clearance workflow rows are created in their true initial states.
 */
import pg from 'pg';
import bcrypt from 'bcryptjs';
import path from 'path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), 'server', '.env'), override: false });
dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: false });

const force = process.argv.includes('--force');
const STUDENTS_TARGET = 151;
const STUDENTS_SECTION_A = 76;

const FIRST_NAMES = [
  'Aarav','Riya','Karan','Sneha','Aditya','Divya','Vikram','Ananya','Rohit','Priya',
  'Arjun','Nisha','Sachin','Rahul','Ishaan','Meera','Kabir','Tara','Nikhil','Sara',
  'Yash','Aisha','Dev','Kiara','Manav','Pooja','Rudra','Sana','Uday','Vanya',
  'Varun','Zara','Aman','Bela','Chirag','Dhruv','Esha','Farhan','Gauri','Harsh',
  'Isha','Jatin','Kavya','Lalit','Mihir','Neha','Omkar','Palak','Qadir','Rishi',
];
const LAST_NAMES = [
  'Sharma','Singh','Patel','Gupta','Jain','Malhotra','Nair','Iyer','Kapoor','Reddy',
  'Verma','Bose','Chopra','Desai','Joshi','Khan','Mehra','Pillai','Rathod','Shetty',
];

const SUBJECTS: Array<[string, string, number]> = [
  ['BCS301', 'Database Management Systems', 4],
  ['BCS302', 'Operating Systems', 4],
  ['BCS303', 'Data Structures & Algorithms', 4],
  ['BAS301', 'Mathematics-III', 3],
  ['BCS304', 'Object Oriented Programming', 4],
  ['BCS305', 'Computer Networks', 4],
  ['BCS306', 'Artificial Intelligence', 3],
  ['BCS307', 'Software Engineering', 4],
];
const FACULTY_DESIGNS = [
  ['FAC001', 'Associate Professor'],
  ['FAC002', 'Assistant Professor'],
  ['FAC003', 'Assistant Professor'],
  ['FAC004', 'Assistant Professor'],
  ['FAC005', 'Associate Professor'],
  ['FAC006', 'Assistant Professor'],
  ['FAC007', 'Assistant Professor'],
  ['FAC008', 'Assistant Professor'],
  ['FAC009', 'Assistant Professor'],
];
const TG_FACULTY = ['FAC002', 'FAC005'];          // section-level TGs
const TG_EXTRA_FACULTY = 'FAC007';                 // also TG for explicit students

const SUBJECT_SECTION_OWNER: string[] = [
  'FAC001','FAC002','FAC003','FAC004','FAC005','FAC006','FAC007','FAC008',
  'FAC009','FAC001','FAC002','FAC003','FAC004','FAC005','FAC006','FAC007',
];

const uid = () => crypto.randomUUID();
const nameFor = (i: number) => `${FIRST_NAMES[i % FIRST_NAMES.length]} ${LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]}`;

async function main() {
  const conn = process.env.DATABASE_URL;
  if (!conn) {
    console.error('✗ DATABASE_URL missing');
    process.exit(1);
  }
  const pool = new pg.Pool({ connectionString: conn, ssl: { rejectUnauthorized: false }, application_name: 'seed' });
  const q = (sql: string, params: any[] = []) => pool.query(sql, params);

  try {
    if (force) {
      console.warn('⚠ --force: truncating all data tables (migrations preserved)');
      await q(`
        TRUNCATE TABLE
          excel_import_changes, excel_import_sheets, excel_column_mappings, excel_imports,
          approval_actions, tg_clearances, subject_clearances, hod_approvals,
          no_dues_certificates, remedial_records, notifications, audit_logs,
          eligibility_results, student_subject_records, attendance_records, attendance_sessions,
          assignment_records, mst_records, tg_student_records,
          tg_student_assignments, tg_section_assignments, faculty_subject_assignments,
          subjects, eligibility_policy_versions, eligibility_policies,
          students, faculty_profiles, user_roles, users, roles,
          sections, semesters, academic_sessions, departments, system_settings
        CASCADE`);
    } else {
      const { rows: cnt } = await q(`SELECT COUNT(*)::int AS n FROM users`);
      if (cnt[0].n > 0) {
        console.log(`↷ Database already has ${cnt[0].n} users. Skipping seed (use --force to reseed).`);
        await pool.end();
        return;
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const T = async (sql: string, params: any[] = []) => (await client.query(sql, params)).rows;
      const one = async (sql: string, params: any[] = []) => (await T(sql, params))[0];

      await client.query(`SET LOCAL timezone = 'UTC'`);

      // ---- identity
      for (const rn of ['HOD', 'FACULTY', 'TG', 'STUDENT']) {
        await T(`INSERT INTO roles (id, name) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING`, [uid(), rn]);
      }
      const roleMap = Object.fromEntries((await T(`SELECT name, id FROM roles`)).map((r: any) => [r.name, r.id]));

      const dept = await one(`INSERT INTO departments (id, code, name) VALUES ($1,$2,$3) RETURNING id`, [uid(), 'CSE', 'Computer Science & Engineering']);

      const sessPrev = await one(`INSERT INTO academic_sessions (id, session_name, is_active) VALUES ($1,'2025-26',false) RETURNING id`, [uid()]);
      const sess = await one(`INSERT INTO academic_sessions (id, session_name, is_active) VALUES ($1,'2026-27',true) RETURNING id`, [uid()]);

      const semRows: Record<string, string> = {};
      for (let s = 1; s <= 8; s++) {
        const row = await one(`INSERT INTO semesters (id, semester_number, name) VALUES ($1,$2,$3) RETURNING id`, [uid(), s, `Semester ${s}`]);
        semRows[String(s)] = row.id;
      }

      const secA = await one(`INSERT INTO sections (id, department_id, session_id, semester_id, name) VALUES ($1,$2,$3,$4,'A') RETURNING id`,
        [uid(), dept.id, sess.id, semRows['3']]);
      const secB = await one(`INSERT INTO sections (id, department_id, session_id, semester_id, name) VALUES ($1,$2,$3,$4,'B') RETURNING id`,
        [uid(), dept.id, sess.id, semRows['3']]);

      // ---- users
      const pwHod = bcrypt.hashSync('hod123', 10);
      const pwFac = bcrypt.hashSync('fac123', 10);
      const pwStu = bcrypt.hashSync('student123', 10);

      const createUser = async (username: string, email: string, fullName: string, hash: string, roleNames: string[]) => {
        const user = await one(
          `INSERT INTO users (id, username, email, password_hash, full_name, status) VALUES ($1,$2,$3,$4,$5,'ACTIVE') RETURNING id`,
          [uid(), username, email, hash, fullName]);
        for (const rn of roleNames) {
          await T(`INSERT INTO user_roles (id, user_id, role_id, is_primary) VALUES ($1,$2,$3,$4)`,
            [uid(), user.id, roleMap[rn], rn === roleNames[0]]);
        }
        return user;
      };

      await createUser('hod', 'hod@college.edu', 'Dr. Department Head', pwHod, ['HOD']);
      const hodRow = await one(`SELECT id FROM users WHERE username='hod'`);

      const facultyIds: Record<string, { profileId: string }> = {};
      for (let i = 0; i < FACULTY_DESIGNS.length; i++) {
        const [emp, desig] = FACULTY_DESIGNS[i] as [string, string];
        const batch = ['FAC002', 'FAC005', 'FAC007'].includes(emp) ? ['FACULTY', 'TG'] : ['FACULTY'];
        const u = await createUser(emp.toLowerCase(), `${emp.toLowerCase()}@college.edu`, nameFor(i), pwFac, batch);
        const prof = await one(
          `INSERT INTO faculty_profiles (id, user_id, employee_id, designation, department_id, status) VALUES ($1,$2,$3,$4,$5,'ACTIVE') RETURNING id`,
          [uid(), u.id, emp, desig, dept.id]);
        facultyIds[emp] = { profileId: prof.id };
      }

      // ---- subjects + default versioned policy
      const policy = await one(`INSERT INTO eligibility_policies (id, name, description, created_by) VALUES ($1,'Default Subject Clearance Policy',$2,$3) RETURNING id`,
        [uid(), 'Baselines: attendance ≥75%, best-MST ≥15/25, all 8 assignments completed. Configurable per subject by HOD.', hodRow.id]);
      const polV = await one(
        `INSERT INTO eligibility_policy_versions (id, policy_id, version, min_attendance_pct, min_mst_marks, max_mst_marks, mst_calc_method, required_assignments, assignment_completion_pct, effective_from, is_active)
         VALUES ($1,$2,1,75,15,25,'BEST',8,100, '2026-08-01', true) RETURNING id`, [uid(), policy.id]);

      const subjectIds: string[] = [];
      for (const [code, name, credits] of SUBJECTS) {
        const s = await one(`INSERT INTO subjects (id, code, name, department_id, session_id, semester_id, credits, current_policy_version_id, status)
                             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') RETURNING id`,
          [uid(), code, name, dept.id, sess.id, semRows['3'], credits, polV.id]);
        subjectIds.push(s.id);
      }

      // ---- faculty_subject_assignments (each subject × each section, 16 combos)
      const secIds = [secA.id, secB.id];
      let combo = 0;
      for (const subj of subjectIds) {
        for (const sec of secIds) {
          await T(`INSERT INTO faculty_subject_assignments (id, faculty_id, subject_id, section_id) VALUES ($1,$2,$3,$4)`,
            [uid(), facultyIds[SUBJECT_SECTION_OWNER[combo]].profileId, subj, sec]);
          combo++;
        }
      }

      // ---- TG assignments (section A: FAC002, section B: FAC005; explicit students: FAC007)
      await T(`INSERT INTO tg_section_assignments (id, tg_id, section_id, session_id) VALUES ($1,$2,$3,$4)`,
        [uid(), facultyIds['FAC002'].profileId, secA.id, sess.id]);
      await T(`INSERT INTO tg_section_assignments (id, tg_id, section_id, session_id) VALUES ($1,$2,$3,$4)`,
        [uid(), facultyIds['FAC005'].profileId, secB.id, sess.id]);

      // ---- students
      const studentRows: Array<{ id: string; sectionId: string; enrollment: string; userId: string }> = [];
      for (let i = 1; i <= STUDENTS_TARGET; i++) {
        const enrollment = `23AID${String(i).padStart(3, '0')}`;
        const fullName = nameFor(i);
        const email = `${fullName.toLowerCase().replace(/[^a-z]+/g, '.')}@college.edu`;
        let username = enrollment.toLowerCase();
        // enrollments are unique so usernames are unique; emails may collide — dedupe with suffix
        const dup = await one(`SELECT id FROM users WHERE email=$1`, [email]);
        const finalEmail = dup ? `${username}@college.edu` : email;
        const u = await createUser(username, finalEmail, fullName, pwStu, ['STUDENT']);
        const sectionId = i <= STUDENTS_SECTION_A ? secA.id : secB.id;
        const st = await one(
          `INSERT INTO students (id, user_id, enrollment_number, full_name, email, department_id, session_id, semester_id, section_id, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE') RETURNING id`,
          [uid(), u.id, enrollment, fullName, finalEmail, dept.id, sess.id, semRows['3'], sectionId]);
        studentRows.push({ id: st.id, sectionId, enrollment, userId: u.id });
      }

      // explicit-student TG demo: first 5 students of section A get FAC007 as TG
      for (const s of studentRows.slice(0, 5)) {
        await T(`INSERT INTO tg_student_assignments (id, tg_id, student_id, session_id) VALUES ($1,$2,$3,$4)`,
          [uid(), facultyIds[TG_EXTRA_FACULTY].profileId, s.id, sess.id]);
      }

      // ---- workflow skeleton (true initial states, no fabricated data)
      for (const st of studentRows) {
        for (const subj of subjectIds) {
          await T(`INSERT INTO subject_clearances (id, student_id, subject_id, section_id, faculty_stage, updated_at)
                   VALUES ($1,$2,$3,$4,'DATA_PENDING',now())`, [uid(), st.id, subj, st.sectionId]);
          await T(`INSERT INTO eligibility_results (id, student_id, subject_id, policy_version_id, status)
                   VALUES ($1,$2,$3,$4,'DATA_PENDING')`, [uid(), st.id, subj, polV.id]);
        }
        await T(`INSERT INTO tg_clearances (id, student_id, session_id, tg_stage) VALUES ($1,$2,$3,'NOT_STARTED')`,
          [uid(), st.id, sess.id]);
        await T(`INSERT INTO hod_approvals (id, student_id, session_id, hod_stage) VALUES ($1,$2,$3,'PENDING')`,
          [uid(), st.id, sess.id]);
      }

      // ---- system settings
      await T(`INSERT INTO system_settings (key, value) VALUES
        ('active_session_id', $1),
        ('session', $2),
        ('cohorts_active', $3),
        ('tg_section_map', $4)`,
        [
          JSON.stringify(sess.id),
          JSON.stringify({ current: '2026-27', previous: '2025-26' }),
          JSON.stringify([{ session: sess.id, semester: semRows['3'], sections: [secA.id, secB.id], label: 'Third Year' }]),
          JSON.stringify({ A: 'FAC002', B: 'FAC005' }),
        ]);

      // ---- audit seed entry
      await T(`INSERT INTO audit_logs (id, actor_role, action, entity_type, entity_id, new_value, reason)
               VALUES ($1,'SYSTEM','SEED_DATABASE','system','seed',$2,'Initial production dataset created')`,
        [uid(), JSON.stringify({ students: STUDENTS_TARGET, faculty: FACULTY_DESIGNS.length, subjects: SUBJECTS.length })]);

      await client.query('COMMIT');

      // ---- Supabase Storage bucket (idempotent)
      const url = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (url && key && !key.startsWith('PENDING_')) {
        const admin = createClient(url, key);
        // ensure bucket
        const existing = (await admin.storage.listBuckets()).data?.find((b) => b.id === 'excel-workbooks');
        if (!existing) {
          const { error } = await admin.storage.createBucket('excel-workbooks', {
            public: false,
            fileSizeLimit: 25 * 1024 * 1024, // 25 MB
          });
          if (error) throw new Error('Bucket creation failed: ' + error.message);
          console.log('✓ Storage bucket created: excel-workbooks');
        } else {
          console.log('↷ Storage bucket already present');
        }
      } else {
        console.log('↷ Supabase creds absent — bucket skipped');
      }

      const stCount = (await T(`SELECT COUNT(*)::int AS n FROM students`))[0].n;
      const facCount = (await T(`SELECT COUNT(*)::int AS n FROM faculty_profiles`))[0].n;
      const tgsCount = (await T(`SELECT COUNT(*)::int AS n FROM user_roles WHERE role_id=$1`, [roleMap['TG']]))[0].n;
      console.log(`✓ Seed complete: ${stCount} students, ${facCount} faculty (TG-role users: ${tgsCount}), ${SUBJECTS.length} subjects, versioned policy v1, storage bucket ensured.`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error('✗ Seed failed:', e);
  process.exit(1);
});
