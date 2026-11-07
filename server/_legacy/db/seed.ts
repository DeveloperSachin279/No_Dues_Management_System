import bcrypt from 'bcryptjs';
import db from './connection.js';
import initializeSchema from './schema.js';
import { calculateStudentSubjectEligibility } from '../services/eligibilityEngine.js';

export async function seedDatabase() {
  console.log('--- Initializing Database & Schema ---');
  await db.init();
  initializeSchema();

  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as any;
  if (userCount && userCount.count > 0) {
    console.log('Database already has data. Skipping full seed.');
    return;
  }

  console.log('--- Seeding Fresh ERP Dataset ---');

  const salt = bcrypt.genSaltSync(10);
  const hodPasswordHash = bcrypt.hashSync('hod123', salt);
  const profPasswordHash = bcrypt.hashSync('prof123', salt);
  const studentPasswordHash = bcrypt.hashSync('student123', salt);

  const seedTransaction = db.transaction(() => {
    // 1. Roles
    db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run('HOD', 'Head of Department - Full Administrative Access');
    db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run('PROFESSOR', 'Faculty Member - Academic Management for Assigned Subjects');
    db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run('STUDENT', 'Enrolled Student - Read-Only Academic Portal');

    // 2. Departments
    const deptAi = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)').run('AI&DS', 'Artificial Intelligence & Data Science');
    const deptAiId = Number(deptAi.lastInsertRowid);

    const deptCse = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)').run('CSE', 'Computer Science & Engineering');
    const deptCseId = Number(deptCse.lastInsertRowid);

    const deptEce = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)').run('ECE', 'Electronics & Communication Engineering');
    const deptEceId = Number(deptEce.lastInsertRowid);

    // 3. Academic Sessions
    const sess26 = db.prepare('INSERT INTO academic_sessions (session_name, is_active) VALUES (?, ?)').run('2026-27', 1);
    const sess26Id = Number(sess26.lastInsertRowid);
    db.prepare('INSERT INTO academic_sessions (session_name, is_active) VALUES (?, ?)').run('2025-26', 0);

    // 4. Semesters
    const sem3 = db.prepare('INSERT INTO semesters (semester_number, name) VALUES (?, ?)').run(3, 'Semester 3');
    const sem3Id = Number(sem3.lastInsertRowid);
    for (let s = 1; s <= 8; s++) {
      if (s !== 3) {
        db.prepare('INSERT INTO semesters (semester_number, name) VALUES (?, ?)').run(s, `Semester ${s}`);
      }
    }

    // 5. Sections
    const secA = db.prepare('INSERT INTO sections (department_id, semester_id, name) VALUES (?, ?, ?)').run(deptAiId, sem3Id, 'A');
    const secAId = Number(secA.lastInsertRowid);
    const secB = db.prepare('INSERT INTO sections (department_id, semester_id, name) VALUES (?, ?, ?)').run(deptAiId, sem3Id, 'B');
    const secBId = Number(secB.lastInsertRowid);

    // 6. HOD Account
    const hodUser = db.prepare(`
      INSERT INTO users (username, email, password_hash, role, status)
      VALUES (?, ?, ?, 'HOD', 'ACTIVE')
    `).run('hod_sharma', 'hod@college.edu', hodPasswordHash);
    const hodUserId = Number(hodUser.lastInsertRowid);

    db.prepare(`
      INSERT INTO hod_profiles (user_id, full_name, employee_id, department_id, phone)
      VALUES (?, ?, ?, ?, ?)
    `).run(hodUserId, 'Dr. Amit Sharma', 'EMP-HOD-01', deptAiId, '+91 98765 00001');

    // 7. Professors
    const professorsData = [
      {
        username: 'prof_neha',
        email: 'neha@college.edu',
        fullName: 'Prof. Neha Jain',
        employeeId: 'T002',
        designation: 'Associate Professor',
        departmentId: deptAiId,
        phone: '+91 98765 11002'
      },
      {
        username: 'prof_rajesh',
        email: 'rajesh@college.edu',
        fullName: 'Prof. Rajesh Kumar',
        employeeId: 'T003',
        designation: 'Professor',
        departmentId: deptAiId,
        phone: '+91 98765 11003'
      },
      {
        username: 'prof_priya',
        email: 'priya@college.edu',
        fullName: 'Prof. Priya Singh',
        employeeId: 'T004',
        designation: 'Assistant Professor',
        departmentId: deptAiId,
        phone: '+91 98765 11004'
      },
      {
        username: 'prof_vikram',
        email: 'vikram@college.edu',
        fullName: 'Prof. Vikram Kulkarni',
        employeeId: 'T005',
        designation: 'Assistant Professor',
        departmentId: deptAiId,
        phone: '+91 98765 11005'
      },
      {
        username: 'prof_ananya',
        email: 'ananya@college.edu',
        fullName: 'Prof. Ananya Mehta',
        employeeId: 'T006',
        designation: 'Assistant Professor',
        departmentId: deptCseId,
        phone: '+91 98765 11006'
      }
    ];

    const profMap: Record<string, number> = {};

    for (const p of professorsData) {
      const uRes = db.prepare(`
        INSERT INTO users (username, email, password_hash, role, status)
        VALUES (?, ?, ?, 'PROFESSOR', 'ACTIVE')
      `).run(p.username, p.email, profPasswordHash);
      const uId = Number(uRes.lastInsertRowid);

      const pRes = db.prepare(`
        INSERT INTO professor_profiles (user_id, full_name, employee_id, designation, department_id, phone, status)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
      `).run(uId, p.fullName, p.employeeId, p.designation, p.departmentId, p.phone);
      profMap[p.employeeId] = Number(pRes.lastInsertRowid);
    }

    // 8. Subjects
    const subjectsData = [
      { code: 'BCS301', name: 'Database Management Systems', credits: 4 },
      { code: 'BCS302', name: 'Operating Systems', credits: 4 },
      { code: 'BCS303', name: 'Data Structures & Algorithms', credits: 4 },
      { code: 'BAS301', name: 'Mathematics-III', credits: 3 },
      { code: 'BCS304', name: 'Object Oriented Programming', credits: 3 },
      { code: 'BCS305', name: 'Computer Networks', credits: 3 },
      { code: 'BCS306', name: 'Artificial Intelligence', credits: 3 },
      { code: 'BCS307', name: 'Software Engineering', credits: 3 }
    ];

    const subjectMap: Record<string, number> = {};

    for (const sub of subjectsData) {
      const res = db.prepare(`
        INSERT INTO subjects (code, name, department_id, semester_id, academic_session_id, credits, status)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
      `).run(sub.code, sub.name, deptAiId, sem3Id, sess26Id, sub.credits);
      const subId = Number(res.lastInsertRowid);
      subjectMap[sub.code] = subId;

      // Subject criteria (Configurable thresholds)
      db.prepare(`
        INSERT INTO subject_criteria (
          subject_id, min_attendance_pct, min_mst_marks, max_mst_marks,
          required_assignments, mst_calc_method, assignment_completion_pct, created_by
        ) VALUES (?, 75.0, 15.0, 25.0, 8, ?, 100.0, ?)
      `).run(subId, sub.code === 'BAS301' ? 'AVERAGE' : 'BEST', hodUserId);
    }

    // 9. Subject Assignments (Professors -> Subjects & Sections)
    const assignmentsList = [
      { subCode: 'BCS301', profEmpId: 'T002', secId: secAId }, // Neha: DBMS Sec A
      { subCode: 'BCS302', profEmpId: 'T002', secId: secAId }, // Neha: OS Sec A
      { subCode: 'BAS301', profEmpId: 'T003', secId: secAId }, // Rajesh: Maths-3 Sec A
      { subCode: 'BAS301', profEmpId: 'T003', secId: secBId }, // Rajesh: Maths-3 Sec B
      { subCode: 'BCS304', profEmpId: 'T004', secId: secBId }, // Priya: OOP Sec B
      { subCode: 'BCS305', profEmpId: 'T004', secId: secBId }, // Priya: CN Sec B
      { subCode: 'BCS306', profEmpId: 'T005', secId: secAId }, // Vikram: AI Sec A
      { subCode: 'BCS307', profEmpId: 'T006', secId: secBId }, // Ananya: SE Sec B
      { subCode: 'BCS303', profEmpId: 'T002', secId: secAId }, // Neha: DSA Sec A
    ];

    for (const a of assignmentsList) {
      db.prepare(`
        INSERT INTO subject_assignments (subject_id, professor_id, section_id)
        VALUES (?, ?, ?)
      `).run(subjectMap[a.subCode], profMap[a.profEmpId], a.secId);
    }

    // 10. Students: 105 realistic engineering students
    const namedStudents = [
      { roll: '23AID001', name: 'Aarav Sharma', email: 'aarav.sharma@college.edu', secId: secAId },
      { roll: '23AID002', name: 'Riya Singh', email: 'riya.singh@college.edu', secId: secAId },
      { roll: '23AID003', name: 'Karan Patel', email: 'karan.patel@college.edu', secId: secAId },
      { roll: '23AID004', name: 'Sneha Gupta', email: 'sneha.gupta@college.edu', secId: secAId },
      { roll: '23AID005', name: 'Aditya Jain', email: 'aditya.jain@college.edu', secId: secAId },
      { roll: '23AID006', name: 'Muskan Verma', email: 'muskan.verma@college.edu', secId: secAId },
      { roll: '23AID007', name: 'Rahul Yadav', email: 'rahul.yadav@college.edu', secId: secAId },
      { roll: '23AID008', name: 'Ishita Singh', email: 'ishita.singh@college.edu', secId: secAId },
      { roll: '23AID009', name: 'Rohan Mehra', email: 'rohan.mehra@college.edu', secId: secAId },
      { roll: '23AID010', name: 'Ananya Roy', email: 'ananya.roy@college.edu', secId: secAId },
      { roll: '23AID011', name: 'Devansh Tiwari', email: 'devansh.t@college.edu', secId: secAId },
      { roll: '23AID012', name: 'Kavya Pillai', email: 'kavya.p@college.edu', secId: secAId },
      { roll: '23AID013', name: 'Aryan Choudhary', email: 'aryan.c@college.edu', secId: secAId },
      { roll: '23AID014', name: 'Tanvi Joshi', email: 'tanvi.j@college.edu', secId: secAId },
      { roll: '23AID015', name: 'Yash Vardhan', email: 'yash.v@college.edu', secId: secAId }
    ];

    // Generate up to 60 for Section A
    for (let i = 16; i <= 60; i++) {
      const numStr = i < 10 ? `00${i}` : `0${i}`;
      namedStudents.push({
        roll: `23AID${numStr}`,
        name: `Student A-${i}`,
        email: `student.a${i}@college.edu`,
        secId: secAId
      });
    }

    // Generate 45 for Section B (total = 105 students)
    for (let i = 1; i <= 45; i++) {
      const numStr = i < 10 ? `00${i}` : `0${i}`;
      namedStudents.push({
        roll: `23AID${60 + i}`,
        name: `Student B-${i}`,
        email: `student.b${i}@college.edu`,
        secId: secBId
      });
    }

    const studentMap: Record<string, number> = {};

    for (const s of namedStudents) {
      const uRes = db.prepare(`
        INSERT INTO users (username, email, password_hash, role, status)
        VALUES (?, ?, ?, 'STUDENT', 'ACTIVE')
      `).run(s.roll.toLowerCase(), s.email, studentPasswordHash);
      const uId = Number(uRes.lastInsertRowid);

      const pRes = db.prepare(`
        INSERT INTO student_profiles (
          user_id, roll_number, full_name, email, phone,
          department_id, section_id, semester_id, academic_session_id, status
        ) VALUES (?, ?, ?, ?, '+91 99000 12345', ?, ?, ?, ?, 'ACTIVE')
      `).run(uId, s.roll, s.name, s.email, deptAiId, s.secId, sem3Id, sess26Id);
      const sId = Number(pRes.lastInsertRowid);
      studentMap[s.roll] = sId;

      // Enroll in all 8 subjects
      for (const subCode of Object.keys(subjectMap)) {
        db.prepare(`
          INSERT INTO student_enrollments (student_id, subject_id, section_id, semester_id, academic_session_id)
          VALUES (?, ?, ?, ?, ?)
        `).run(sId, subjectMap[subCode], s.secId, sem3Id, sess26Id);
      }
    }

    // 11. Seed Attendance Sessions for DBMS (Section A)
    // Matches the reference UI image: 60 students, 52 Present, 6 Absent, 2 Leave on 04 Oct 2026
    const nehaUserId = db.prepare('SELECT user_id FROM professor_profiles WHERE employee_id = ?').get('T002') as any;
    const dbmsSubId = subjectMap['BCS301'];

    const dates = [
      { date: '2026-09-20', type: 'Theory', presentCount: 50, absentCount: 8, leaveCount: 2 },
      { date: '2026-09-22', type: 'Theory', presentCount: 53, absentCount: 5, leaveCount: 2 },
      { date: '2026-09-24', type: 'Theory', presentCount: 49, absentCount: 9, leaveCount: 2 },
      { date: '2026-09-26', type: 'Lab',    presentCount: 52, absentCount: 6, leaveCount: 2 },
      { date: '2026-09-28', type: 'Theory', presentCount: 48, absentCount: 10, leaveCount: 2 },
      { date: '2026-09-30', type: 'Lab',    presentCount: 50, absentCount: 8, leaveCount: 2 },
      { date: '2026-10-02', type: 'Theory', presentCount: 54, absentCount: 4, leaveCount: 2 },
      { date: '2026-10-04', type: 'Theory', presentCount: 52, absentCount: 6, leaveCount: 2 },
    ];

    // Collect all Section A students
    const secAStudents = namedStudents.filter(s => s.secId === secAId).map(s => ({
      roll: s.roll,
      id: studentMap[s.roll]
    }));

    for (const d of dates) {
      const sessRes = db.prepare(`
        INSERT INTO attendance_sessions (
          subject_id, section_id, date, lecture_type, taken_by,
          total_students, present_count, absent_count, leave_count
        ) VALUES (?, ?, ?, ?, ?, 60, ?, ?, ?)
      `).run(dbmsSubId, secAId, d.date, d.type, nehaUserId.user_id, d.presentCount, d.absentCount, d.leaveCount);
      const sessId = Number(sessRes.lastInsertRowid);

      for (const st of secAStudents) {
        let status = 'PRESENT';
        if (st.roll === '23AID002') {
          // Riya Singh: 68%
          status = (d.date === '2026-10-04' || d.date === '2026-09-28' || d.date === '2026-09-24') ? 'ABSENT' : 'PRESENT';
        } else if (st.roll === '23AID003') {
          // Karan Patel: 74%
          status = (d.date === '2026-10-04' || d.date === '2026-09-28') ? 'ABSENT' : 'PRESENT';
        } else if (st.roll === '23AID005') {
          // Aditya Jain: 55%
          status = (d.date === '2026-10-04' || d.date === '2026-10-02' || d.date === '2026-09-30' || d.date === '2026-09-28') ? 'ABSENT' : 'PRESENT';
        } else if (st.roll === '23AID008') {
          // Ishita Singh: Leave
          status = d.date === '2026-10-04' ? 'LEAVE' : 'PRESENT';
        } else {
          const hashVal = (st.id + d.date.charCodeAt(9)) % 10;
          if (hashVal === 0 && d.absentCount > 0) status = 'ABSENT';
          else if (hashVal === 1 && d.leaveCount > 0) status = 'LEAVE';
          else status = 'PRESENT';
        }

        db.prepare(`
          INSERT INTO attendance_records (session_id, student_id, status)
          VALUES (?, ?, ?)
        `).run(sessId, st.id, status);
      }
    }

    // 12. Seed Assignments for DBMS (8 assignments)
    for (let a = 1; a <= 8; a++) {
      const assRes = db.prepare(`
        INSERT INTO assignments (subject_id, section_id, title, description, max_marks, due_date, status, created_by)
        VALUES (?, ?, ?, ?, 10.0, ?, 'ACTIVE', ?)
      `).run(
        dbmsSubId,
        secAId,
        `DBMS Assignment ${a}: ${['Relational Algebra', 'ER Modeling', 'SQL Queries', 'Normal Forms', 'Transactions', 'Indexing', 'NoSQL', 'Security'][a - 1]}`,
        `Mandatory technical assignment #${a} covering module concepts.`,
        `2026-10-${10 + a}`,
        nehaUserId.user_id
      );
      const assId = Number(assRes.lastInsertRowid);

      for (const st of secAStudents) {
        let isSubmitted = true;
        if (st.roll === '23AID004' && a > 5) isSubmitted = false;
        if (st.roll === '23AID005' && a > 4) isSubmitted = false;

        db.prepare(`
          INSERT INTO assignment_submissions (assignment_id, student_id, status, marks, submitted_at, evaluated_by)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
        `).run(
          assId,
          st.id,
          isSubmitted ? 'EVALUATED' : 'NOT_SUBMITTED',
          isSubmitted ? 8.5 : 0,
          nehaUserId.user_id
        );
      }
    }

    // 13. Seed MST Records for Section A
    for (const st of secAStudents) {
      let marks1 = 20.0;
      let marks2 = 21.0;

      if (st.roll === '23AID001') { marks1 = 20.0; marks2 = 22.0; }
      else if (st.roll === '23AID002') { marks1 = 18.0; marks2 = 19.0; }
      else if (st.roll === '23AID003') { marks1 = 13.0; marks2 = 14.0; }
      else if (st.roll === '23AID004') { marks1 = 18.0; marks2 = 20.0; }
      else if (st.roll === '23AID005') { marks1 = 11.0; marks2 = 12.0; }
      else if (st.roll === '23AID007') { marks1 = 24.0; marks2 = 25.0; }

      db.prepare(`
        INSERT INTO mst_records (student_id, subject_id, mst_name, marks_obtained, max_marks, date, entered_by)
        VALUES (?, ?, 'MST 1', ?, 25.0, '2026-09-15', ?)
      `).run(st.id, dbmsSubId, marks1, nehaUserId.user_id);

      db.prepare(`
        INSERT INTO mst_records (student_id, subject_id, mst_name, marks_obtained, max_marks, date, entered_by)
        VALUES (?, ?, 'MST 2', ?, 25.0, '2026-10-01', ?)
      `).run(st.id, dbmsSubId, marks2, nehaUserId.user_id);
    }

    // 14. Populate other subjects for Rahul Yadav (23AID007) so ALL 8 subjects are cleared
    const rahulId = studentMap['23AID007'];
    for (const subCode of Object.keys(subjectMap)) {
      if (subCode !== 'BCS301') {
        const sId = subjectMap[subCode];
        const sess = db.prepare(`
          INSERT INTO attendance_sessions (subject_id, section_id, date, lecture_type, taken_by, total_students, present_count)
          VALUES (?, ?, '2026-10-01', 'Theory', ?, 1, 1)
        `).run(sId, secAId, hodUserId);
        const sSessId = Number(sess.lastInsertRowid);
        if (sSessId) {
          db.prepare(`INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, 'PRESENT')`).run(sSessId, rahulId);
        }
        db.prepare(`
          INSERT INTO mst_records (student_id, subject_id, mst_name, marks_obtained, max_marks, date, entered_by)
          VALUES (?, ?, 'MST 1', 22.0, 25.0, '2026-09-15', ?)
        `).run(rahulId, sId, hodUserId);
      }
    }

    // Create Certificate for Rahul Yadav
    db.prepare(`
      INSERT INTO no_dues_certificates (certificate_number, student_id, academic_session_id, semester_id, status, verification_code)
      VALUES ('CERT-2026-AID007', ?, ?, ?, 'ISSUED', 'VERIF-99824')
    `).run(rahulId, sess26Id, sem3Id);

    // 15. Initial Audit Logs
    db.prepare(`
      INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
      VALUES ('SYSTEM_INIT', ?, 'Dr. Amit Sharma', 'HOD', 'system', '1', 'Initial ERP Seed Loaded', 'Institution semester rollout')
    `).run(hodUserId);

    // 16. Initial Notifications
    for (const st of [secAStudents[0], secAStudents[1], secAStudents[2]]) {
      const uId = db.prepare('SELECT user_id FROM student_profiles WHERE id = ?').get(st.id) as any;
      db.prepare(`
        INSERT INTO notifications (user_id, title, message, module, is_read)
        VALUES (?, 'Attendance Record Updated', 'Attendance for DBMS on 04 Oct 2026 has been marked.', 'ATTENDANCE', 0)
      `).run(uId.user_id);
    }
  });

  seedTransaction();

  // Run initial eligibility calculation across all students
  console.log('--- Computing Initial Eligibility Results across all students ---');
  const allEnrollments = db.prepare('SELECT student_id, subject_id FROM student_enrollments').all() as any[];
  for (const enr of allEnrollments) {
    calculateStudentSubjectEligibility(enr.student_id, enr.subject_id);
  }

  console.log(`--- Seed Completed Successfully! (${allEnrollments.length} enrollments processed) ---`);
}

// Allow direct CLI execution: node --import tsx server/db/seed.ts
if (process.argv[1]?.includes('seed.ts')) {
  seedDatabase().catch(console.error);
}

export default seedDatabase;
