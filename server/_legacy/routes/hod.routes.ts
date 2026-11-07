import { Router } from 'express';
import bcrypt from 'bcryptjs';
import db from '../db/connection.js';
import { requireAuth, requireRole, AuthenticatedRequest } from '../middleware/auth.js';
import { getStudentOverallNoDues, recalculateSubjectEligibility } from '../services/eligibilityEngine.js';

const router = Router();

// Apply HOD role guard to all routes in this file
router.use(requireAuth, requireRole('HOD'));

// GET /api/hod/stats
router.get('/stats', (req, res) => {
  const totalStudents = (db.prepare('SELECT COUNT(*) as count FROM student_profiles WHERE status = "ACTIVE"').get() as any)?.count || 0;
  const totalProfessors = (db.prepare('SELECT COUNT(*) as count FROM professor_profiles WHERE status = "ACTIVE"').get() as any)?.count || 0;
  const totalSubjects = (db.prepare('SELECT COUNT(*) as count FROM subjects WHERE status = "ACTIVE"').get() as any)?.count || 0;
  const totalSections = (db.prepare('SELECT COUNT(*) as count FROM sections').get() as any)?.count || 0;

  // Compute institutional clearance from student profiles
  const allStudents = db.prepare('SELECT id FROM student_profiles WHERE status = "ACTIVE"').all() as Array<{ id: number }>;

  let clearedCount = 0;
  let pendingCount = 0;
  let extraAssignmentCount = 0;

  for (const s of allStudents) {
    const summary = getStudentOverallNoDues(s.id);
    if (summary.overallStatus === 'NO DUES CLEARED') {
      clearedCount++;
    } else if (summary.overallStatus === 'EXTRA ASSIGNMENT REQUIRED') {
      extraAssignmentCount++;
    } else {
      pendingCount++;
    }
  }

  const clearancePct = totalStudents > 0 ? (clearedCount / totalStudents) * 100 : 0;

  res.json({
    totalStudents,
    totalProfessors,
    totalSubjects,
    totalSections,
    clearedStudents: clearedCount,
    pendingStudents: pendingCount,
    extraAssignmentStudents: extraAssignmentCount,
    overallClearancePct: Number(clearancePct.toFixed(1)),
  });
});

// GET /api/hod/teachers
router.get('/teachers', (req, res) => {
  const professors = db.prepare(`
    SELECT pp.*, u.email, u.username, d.name as department_name, d.code as department_code
    FROM professor_profiles pp
    JOIN users u ON pp.user_id = u.id
    LEFT JOIN departments d ON pp.department_id = d.id
    ORDER BY pp.id ASC
  `).all() as any[];

  const results = professors.map(prof => {
    // Assigned subjects and sections
    const assignments = db.prepare(`
      SELECT sa.id as assignment_id, sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
             sec.id as section_id, sec.name as section_name
      FROM subject_assignments sa
      JOIN subjects sub ON sa.subject_id = sub.id
      JOIN sections sec ON sa.section_id = sec.id
      WHERE sa.professor_id = ?
    `).all(prof.id) as any[];

    // Count distinct students under this professor
    const studentCountRow = db.prepare(`
      SELECT COUNT(DISTINCT se.student_id) as count
      FROM subject_assignments sa
      JOIN student_enrollments se ON se.subject_id = sa.subject_id AND se.section_id = sa.section_id
      WHERE sa.professor_id = ?
    `).get(prof.id) as any;

    // Last activity
    const lastLog = db.prepare(`
      SELECT created_at, action FROM audit_logs 
      WHERE user_id = ? 
      ORDER BY id DESC LIMIT 1
    `).get(prof.user_id) as any;

    return {
      id: prof.id,
      userId: prof.user_id,
      fullName: prof.full_name,
      employeeId: prof.employee_id,
      email: prof.email,
      username: prof.username,
      designation: prof.designation,
      departmentId: prof.department_id,
      departmentName: prof.department_name,
      departmentCode: prof.department_code,
      phone: prof.phone,
      status: prof.status,
      assignedSubjects: assignments,
      totalStudents: studentCountRow?.count || 0,
      lastActivity: lastLog ? `${lastLog.action} (${new Date(lastLog.created_at).toLocaleDateString()})` : 'Active recently'
    };
  });

  res.json(results);
});

// POST /api/hod/teachers - Create Professor
router.post('/teachers', (req: AuthenticatedRequest, res) => {
  const {
    fullName,
    employeeId,
    email,
    phone,
    departmentId,
    designation,
    username,
    password,
    assignedSubjectIds,
    assignedSectionId
  } = req.body;

  if (!fullName || !employeeId || !email || !username || !password) {
    res.status(400).json({ error: 'Please provide all required fields.' });
    return;
  }

  // Check unique constraints
  const existingUser = db.prepare('SELECT id FROM users WHERE email = ? OR username = ?').get(email, username);
  if (existingUser) {
    res.status(400).json({ error: 'Email or Username is already registered.' });
    return;
  }

  const existingEmp = db.prepare('SELECT id FROM professor_profiles WHERE employee_id = ?').get(employeeId);
  if (existingEmp) {
    res.status(400).json({ error: 'Employee ID already exists.' });
    return;
  }

  const salt = bcrypt.genSaltSync(10);
  const passwordHash = bcrypt.hashSync(password, salt);

  const createTx = db.transaction(() => {
    const userRes = db.prepare(`
      INSERT INTO users (username, email, password_hash, role, status)
      VALUES (?, ?, ?, 'PROFESSOR', 'ACTIVE')
    `).run(username, email, passwordHash);
    const userId = Number(userRes.lastInsertRowid);

    const profRes = db.prepare(`
      INSERT INTO professor_profiles (
        user_id, full_name, employee_id, designation, department_id, phone, status
      ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
    `).run(userId, fullName, employeeId, designation || 'Assistant Professor', departmentId || 1, phone || '');
    const profId = Number(profRes.lastInsertRowid);

    // Assign subjects if specified
    if (Array.isArray(assignedSubjectIds) && assignedSectionId) {
      for (const subId of assignedSubjectIds) {
        db.prepare(`
          INSERT OR IGNORE INTO subject_assignments (subject_id, professor_id, section_id)
          VALUES (?, ?, ?)
        `).run(subId, profId, assignedSectionId);
      }
    }

    // Audit log
    db.prepare(`
      INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
      VALUES ('CREATE_TEACHER', ?, ?, 'HOD', 'professor_profiles', ?, ?, 'Created new faculty profile')
    `).run(
      req.user!.id,
      req.user!.fullName || req.user!.username,
      String(profId),
      JSON.stringify({ fullName, employeeId, email })
    );

    return profId;
  });

  const newProfId = createTx();
  res.status(201).json({ message: 'Professor created successfully.', professorId: newProfId });
});

// PUT /api/hod/teachers/:id - Update or activate/deactivate
router.put('/teachers/:id', (req: AuthenticatedRequest, res) => {
  const profId = Number(req.params.id);
  const { fullName, designation, phone, status, password } = req.body;

  const prof = db.prepare('SELECT * FROM professor_profiles WHERE id = ?').get(profId) as any;
  if (!prof) {
    res.status(404).json({ error: 'Professor not found.' });
    return;
  }

  if (fullName !== undefined) {
    db.prepare('UPDATE professor_profiles SET full_name = ?, designation = ?, phone = ?, status = ? WHERE id = ?')
      .run(fullName, designation || prof.designation, phone || prof.phone, status || prof.status, profId);
  }

  if (status !== undefined) {
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, prof.user_id);
    db.prepare('UPDATE professor_profiles SET status = ? WHERE id = ?').run(status, profId);
  }

  if (password) {
    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync(password, salt);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, prof.user_id);
  }

  db.prepare(`
    INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
    VALUES ('UPDATE_TEACHER', ?, ?, 'HOD', 'professor_profiles', ?, ?, 'Updated faculty profile')
  `).run(req.user!.id, req.user!.fullName || 'HOD', String(profId), JSON.stringify(req.body));

  res.json({ message: 'Professor updated successfully.' });
});

// GET /api/hod/subjects
router.get('/subjects', (req, res) => {
  const subjects = db.prepare(`
    SELECT sub.*, d.name as department_name, d.code as department_code,
           sem.name as semester_name, ses.session_name
    FROM subjects sub
    LEFT JOIN departments d ON sub.department_id = d.id
    LEFT JOIN semesters sem ON sub.semester_id = sem.id
    LEFT JOIN academic_sessions ses ON sub.academic_session_id = ses.id
    ORDER BY sub.code ASC
  `).all() as any[];

  const results = subjects.map(sub => {
    const profs = db.prepare(`
      SELECT sa.id as assignment_id, pp.id as professor_id, pp.full_name, pp.employee_id,
             sec.id as section_id, sec.name as section_name
      FROM subject_assignments sa
      JOIN professor_profiles pp ON sa.professor_id = pp.id
      JOIN sections sec ON sa.section_id = sec.id
      WHERE sa.subject_id = ?
    `).all(sub.id) as any[];

    const criteria = db.prepare('SELECT * FROM subject_criteria WHERE subject_id = ?').get(sub.id);

    return {
      ...sub,
      assignedProfessors: profs,
      criteria
    };
  });

  res.json(results);
});

// POST /api/hod/subjects
router.post('/subjects', (req: AuthenticatedRequest, res) => {
  const { code, name, departmentId, semesterId, credits, minAttendance, minMst, reqAssignments } = req.body;

  if (!code || !name) {
    res.status(400).json({ error: 'Subject code and name are required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM subjects WHERE code = ?').get(code);
  if (existing) {
    res.status(400).json({ error: `Subject code "${code}" already exists.` });
    return;
  }

  const createTx = db.transaction(() => {
    const subRes = db.prepare(`
      INSERT INTO subjects (code, name, department_id, semester_id, academic_session_id, credits, status)
      VALUES (?, ?, ?, ?, 1, ?, 'ACTIVE')
    `).run(code.trim().toUpperCase(), name.trim(), departmentId || 1, semesterId || 3, credits || 3);
    const subId = Number(subRes.lastInsertRowid);

    db.prepare(`
      INSERT INTO subject_criteria (
        subject_id, min_attendance_pct, min_mst_marks, max_mst_marks,
        required_assignments, mst_calc_method, assignment_completion_pct, created_by
      ) VALUES (?, ?, ?, 25.0, ?, 'BEST', 100.0, ?)
    `).run(subId, minAttendance || 75.0, minMst || 15.0, reqAssignments || 8, req.user!.id);

    db.prepare(`
      INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
      VALUES ('CREATE_SUBJECT', ?, ?, 'HOD', 'subjects', ?, ?, 'Created new academic subject')
    `).run(req.user!.id, req.user!.fullName || 'HOD', String(subId), JSON.stringify({ code, name }));

    return subId;
  });

  const newId = createTx();
  res.status(201).json({ message: 'Subject created successfully.', subjectId: newId });
});

// POST /api/hod/subjects/assign
router.post('/subjects/assign', (req: AuthenticatedRequest, res) => {
  const { subjectId, professorId, sectionId } = req.body;

  if (!subjectId || !professorId || !sectionId) {
    res.status(400).json({ error: 'Subject, Professor, and Section are required.' });
    return;
  }

  db.prepare(`
    INSERT OR REPLACE INTO subject_assignments (subject_id, professor_id, section_id)
    VALUES (?, ?, ?)
  `).run(subjectId, professorId, sectionId);

  db.prepare(`
    INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
    VALUES ('ASSIGN_PROFESSOR', ?, ?, 'HOD', 'subject_assignments', ?, ?, 'Assigned professor to subject and section')
  `).run(req.user!.id, req.user!.fullName || 'HOD', `${subjectId}_${sectionId}`, JSON.stringify(req.body));

  res.json({ message: 'Professor assigned successfully.' });
});

// GET /api/hod/sections
router.get('/sections', (req, res) => {
  const sections = db.prepare(`
    SELECT sec.*, d.name as department_name, d.code as department_code, sem.name as semester_name
    FROM sections sec
    LEFT JOIN departments d ON sec.department_id = d.id
    LEFT JOIN semesters sem ON sec.semester_id = sem.id
    ORDER BY sec.name ASC
  `).all();
  res.json(sections);
});

// GET /api/hod/students
router.get('/students', (req, res) => {
  const { sectionId, search, status } = req.query;

  let query = `
    SELECT sp.*, d.name as department_name, d.code as department_code,
           sec.name as section_name, sem.name as semester_name
    FROM student_profiles sp
    LEFT JOIN departments d ON sp.department_id = d.id
    LEFT JOIN sections sec ON sp.section_id = sec.id
    LEFT JOIN semesters sem ON sp.semester_id = sem.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (sectionId) {
    query += ' AND sp.section_id = ?';
    params.push(sectionId);
  }

  if (search) {
    query += ' AND (sp.roll_number LIKE ? OR sp.full_name LIKE ? OR sp.email LIKE ?)';
    const term = `%${search}%`;
    params.push(term, term, term);
  }

  query += ' ORDER BY sp.roll_number ASC LIMIT 200';

  const students = db.prepare(query).all(...params) as any[];

  // Augment with computed No Dues status
  const results = students.map(s => {
    const overall = getStudentOverallNoDues(s.id);
    return {
      ...s,
      overallStatus: overall.overallStatus,
      clearancePct: overall.clearancePct,
      clearedCount: overall.clearedSubjects,
      totalSubjects: overall.totalSubjects,
      hasCertificate: overall.hasCertificate,
      certificateNumber: overall.certificateNumber
    };
  });

  if (status) {
    res.json(results.filter(r => r.overallStatus === status));
  } else {
    res.json(results);
  }
});

// GET /api/hod/no-dues-roster
router.get('/no-dues-roster', (req, res) => {
  const { sectionId, status } = req.query;

  let query = 'SELECT id FROM student_profiles WHERE status = "ACTIVE"';
  const params: any[] = [];

  if (sectionId) {
    query += ' AND section_id = ?';
    params.push(sectionId);
  }

  query += ' ORDER BY roll_number ASC';
  const students = db.prepare(query).all(...params) as Array<{ id: number }>;

  const roster = students.map(s => getStudentOverallNoDues(s.id));

  if (status) {
    res.json(roster.filter(r => r.overallStatus === status));
  } else {
    res.json(roster);
  }
});

// ============================================================
// HOD FORWARD NODUES ROUTES
// ============================================================

// GET /api/hod/forward-nodues/subjects
// Returns subject-wise forwarding status for all assigned subjects in a section
router.get('/forward-nodues/subjects', (req, res) => {
  const { sectionId, semesterId, sessionId } = req.query;

  let subjectQuery = `
    SELECT sa.subject_id, sa.section_id, sa.professor_id,
           sub.code, sub.name as subject_name, sub.semester_id, sub.academic_session_id,
           sec.name as section_name,
           pp.full_name as professor_name, pp.employee_id as professor_emp_id,
           sem.name as semester_name, ses.session_name,
           pp.user_id as professor_user_id
    FROM subject_assignments sa
    JOIN subjects sub ON sa.subject_id = sub.id
    JOIN sections sec ON sa.section_id = sec.id
    JOIN professor_profiles pp ON sa.professor_id = pp.id
    LEFT JOIN semesters sem ON sub.semester_id = sem.id
    LEFT JOIN academic_sessions ses ON sub.academic_session_id = ses.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (sectionId) {
    subjectQuery += ' AND sa.section_id = ?';
    params.push(sectionId);
  }
  if (semesterId) {
    subjectQuery += ' AND sub.semester_id = ?';
    params.push(semesterId);
  }
  subjectQuery += ' ORDER BY sub.code ASC, sec.name ASC';

  const assignments = db.prepare(subjectQuery).all(...params) as any[];

  const results = assignments.map(a => {
    const totalEnrolled = (db.prepare(`
      SELECT COUNT(*) as count FROM student_enrollments 
      WHERE subject_id = ? AND section_id = ?
    `).get(a.subject_id, a.section_id) as any)?.count || 0;

    const forwardedCount = (db.prepare(`
      SELECT COUNT(*) as count FROM professor_forward_nodues
      WHERE subject_id = ? AND section_id = ? AND forward_status = 'FORWARDED'
    `).get(a.subject_id, a.section_id) as any)?.count || 0;

    const pendingCount = totalEnrolled - forwardedCount;

    let subjectStatus = 'NOT_FORWARDED';
    if (forwardedCount > 0 && forwardedCount >= totalEnrolled) {
      subjectStatus = 'FORWARDED';
    } else if (forwardedCount > 0) {
      subjectStatus = 'PARTIALLY_FORWARDED';
    }

    // Log entry
    const log = db.prepare(`
      SELECT * FROM professor_subject_forward_log 
      WHERE subject_id = ? AND section_id = ?
      ORDER BY forwarded_at DESC LIMIT 1
    `).get(a.subject_id, a.section_id) as any;

    return {
      subjectId: a.subject_id,
      sectionId: a.section_id,
      professorId: a.professor_id,
      professorUserId: a.professor_user_id,
      subjectCode: a.code,
      subjectName: a.subject_name,
      sectionName: a.section_name,
      professorName: a.professor_name,
      professorEmpId: a.professor_emp_id,
      semesterName: a.semester_name,
      academicSession: a.session_name,
      totalStudents: totalEnrolled,
      forwardedCount,
      pendingCount,
      subjectStatus,
      lastForwardedAt: log?.forwarded_at || null
    };
  });

  // Section-wise summary
  const sectionMap = new Map<number, any>();
  for (const r of results) {
    if (!sectionMap.has(r.sectionId)) {
      sectionMap.set(r.sectionId, {
        sectionId: r.sectionId,
        sectionName: r.sectionName,
        totalSubjects: 0,
        fullyForwarded: 0,
        partiallyForwarded: 0,
        notForwarded: 0,
        subjects: []
      });
    }
    const sec = sectionMap.get(r.sectionId);
    sec.totalSubjects++;
    if (r.subjectStatus === 'FORWARDED') sec.fullyForwarded++;
    else if (r.subjectStatus === 'PARTIALLY_FORWARDED') sec.partiallyForwarded++;
    else sec.notForwarded++;
    sec.subjects.push(r);
  }

  const totalSubjects = results.length;
  const fullyForwarded = results.filter(r => r.subjectStatus === 'FORWARDED').length;
  const partiallyForwarded = results.filter(r => r.subjectStatus === 'PARTIALLY_FORWARDED').length;
  const notForwarded = results.filter(r => r.subjectStatus === 'NOT_FORWARDED').length;

  res.json({
    totalSubjects,
    fullyForwarded,
    partiallyForwarded,
    notForwarded,
    overallStatus: fullyForwarded === totalSubjects && totalSubjects > 0 ? 'COMPLETE' : 'PENDING',
    subjects: results,
    sections: Array.from(sectionMap.values())
  });
});

// GET /api/hod/forward-nodues/subject-detail
// Detailed view for one subject - all students with their forward status
router.get('/forward-nodues/subject-detail', (req, res) => {
  const subjectId = Number(req.query.subjectId);
  const sectionId = Number(req.query.sectionId);

  if (!subjectId || !sectionId) {
    res.status(400).json({ error: 'subjectId and sectionId are required' });
    return;
  }

  const subject = db.prepare(`
    SELECT sub.*, d.name as department_name, sem.name as semester_name, ses.session_name
    FROM subjects sub
    LEFT JOIN departments d ON sub.department_id = d.id
    LEFT JOIN semesters sem ON sub.semester_id = sem.id
    LEFT JOIN academic_sessions ses ON sub.academic_session_id = ses.id
    WHERE sub.id = ?
  `).get(subjectId) as any;

  const section = db.prepare('SELECT * FROM sections WHERE id = ?').get(sectionId) as any;
  const criteria = db.prepare('SELECT * FROM subject_criteria WHERE subject_id = ?').get(subjectId) as any;

  const assignment = db.prepare(`
    SELECT sa.*, pp.full_name as professor_name, pp.employee_id
    FROM subject_assignments sa
    JOIN professor_profiles pp ON sa.professor_id = pp.id
    WHERE sa.subject_id = ? AND sa.section_id = ?
  `).get(subjectId, sectionId) as any;

  const students = db.prepare(`
    SELECT sp.id, sp.roll_number, sp.full_name,
           fwd.eligibility_status, fwd.forward_status, fwd.failed_criteria,
           fwd.remarks, fwd.forwarded_at, fwd.hod_final_status,
           er.attendance_pct, er.mst_final_marks, er.mst_max_marks,
           er.assignments_completed, er.assignments_required, er.status as elig_status
    FROM student_enrollments se
    JOIN student_profiles sp ON se.student_id = sp.id
    LEFT JOIN professor_forward_nodues fwd ON fwd.student_id = sp.id AND fwd.subject_id = ?
    LEFT JOIN eligibility_results er ON er.student_id = sp.id AND er.subject_id = ?
    WHERE se.subject_id = ? AND se.section_id = ?
    ORDER BY sp.roll_number ASC
  `).all(subjectId, subjectId, subjectId, sectionId) as any[];

  const studentData = students.map(st => {
    let failedCriteria: any[] = [];
    try { failedCriteria = JSON.parse(st.failed_criteria || '[]'); } catch {}

    const eligStatus = st.eligibility_status || (st.elig_status === 'CLEARED' ? 'ELIGIBLE' : 'NOT_ELIGIBLE');
    const fwdStatus = st.forward_status || 'PENDING';

    return {
      studentId: st.id,
      rollNumber: st.roll_number,
      studentName: st.full_name,
      attendancePct: Number((st.attendance_pct || 0).toFixed(1)),
      mstMarks: Number((st.mst_final_marks || 0).toFixed(1)),
      mstMaxMarks: st.mst_max_marks || 25,
      assignmentsCompleted: st.assignments_completed || 0,
      assignmentsRequired: st.assignments_required || 0,
      eligibilityStatus: eligStatus,
      forwardStatus: eligStatus === 'NOT_ELIGIBLE' ? 'PENDING' : fwdStatus,
      remarks: st.remarks || '',
      failedCriteria,
      forwardedAt: st.forwarded_at,
      hodFinalStatus: st.hod_final_status || 'PENDING'
    };
  });

  const forwardedCount = studentData.filter(s => s.forwardStatus === 'FORWARDED').length;
  const pendingCount = studentData.length - forwardedCount;
  const eligibleCount = studentData.filter(s => s.eligibilityStatus === 'ELIGIBLE').length;

  let subjectStatus = 'NOT_FORWARDED';
  if (forwardedCount > 0 && forwardedCount >= studentData.length) subjectStatus = 'FORWARDED';
  else if (forwardedCount > 0) subjectStatus = 'PARTIALLY_FORWARDED';

  res.json({
    subject,
    section,
    criteria,
    professor: assignment,
    totalStudents: studentData.length,
    forwardedCount,
    pendingCount,
    eligibleCount,
    subjectStatus,
    students: studentData
  });
});

// GET /api/hod/forward-nodues/student-matrix
// Per-student, show all subjects and forward status
router.get('/forward-nodues/student-matrix', (req, res) => {
  const { sectionId, semesterId, search } = req.query;

  let studentQuery = `
    SELECT sp.id, sp.roll_number, sp.full_name, sp.section_id
    FROM student_profiles sp
    WHERE sp.status = 'ACTIVE'
  `;
  const params: any[] = [];

  if (sectionId) {
    studentQuery += ' AND sp.section_id = ?';
    params.push(sectionId);
  }
  if (search) {
    studentQuery += ' AND (sp.roll_number LIKE ? OR sp.full_name LIKE ?)';
    const term = `%${search}%`;
    params.push(term, term);
  }
  studentQuery += ' ORDER BY sp.roll_number ASC LIMIT 200';

  const students = db.prepare(studentQuery).all(...params) as any[];

  const subjectListQuery = `
    SELECT DISTINCT sub.id, sub.code, sub.name
    FROM student_enrollments se
    JOIN subjects sub ON se.subject_id = sub.id
    ${semesterId ? 'WHERE sub.semester_id = ?' : ''}
    ORDER BY sub.code ASC
  `;
  const subjects = db.prepare(subjectListQuery).all(...(semesterId ? [semesterId] : [])) as any[];

  const matrix = students.map(st => {
    const subjectStatuses: any = {};
    let allForwarded = true;
    let anyForwarded = false;
    let readyCount = 0;
    let forwardedCount = 0;

    for (const sub of subjects) {
      const fwd = db.prepare(`
        SELECT forward_status, eligibility_status, hod_final_status
        FROM professor_forward_nodues WHERE student_id = ? AND subject_id = ?
      `).get(st.id, sub.id) as any;

      const eligResult = db.prepare(`
        SELECT status FROM eligibility_results WHERE student_id = ? AND subject_id = ?
      `).get(st.id, sub.id) as any;

      const isEnrolled = db.prepare(`
        SELECT id FROM student_enrollments WHERE student_id = ? AND subject_id = ?
      `).get(st.id, sub.id) as any;

      if (!isEnrolled) {
        subjectStatuses[sub.code] = 'N/A';
        continue;
      }

      if (fwd?.forward_status === 'FORWARDED') {
        subjectStatuses[sub.code] = 'FORWARDED';
        anyForwarded = true;
        forwardedCount++;
      } else if (eligResult?.status === 'CLEARED') {
        subjectStatuses[sub.code] = 'READY';
        allForwarded = false;
        readyCount++;
      } else {
        subjectStatuses[sub.code] = 'PENDING';
        allForwarded = false;
      }
    }

    const enrolledCount = subjects.filter(s => subjectStatuses[s.code] !== 'N/A').length;
    const isReadyForFinal = enrolledCount > 0 && allForwarded && forwardedCount === enrolledCount;

    return {
      studentId: st.id,
      rollNumber: st.roll_number,
      studentName: st.full_name,
      sectionId: st.section_id,
      subjectStatuses,
      forwardedCount,
      totalEnrolled: enrolledCount,
      overallStatus: isReadyForFinal ? 'READY_FOR_FINAL' : 'PENDING',
      hodFinalStatus: db.prepare(`
        SELECT hod_final_status FROM professor_forward_nodues 
        WHERE student_id = ? AND hod_final_status = 'FINALIZED' LIMIT 1
      `).get(st.id) ? 'FINALIZED' : 'PENDING'
    };
  });

  res.json({ subjects, students: matrix });
});

// POST /api/hod/forward-nodues/finalize
// HOD finalizes NoDues for eligible students
router.post('/forward-nodues/finalize', (req: AuthenticatedRequest, res) => {
  const { studentIds, remarks } = req.body;

  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    res.status(400).json({ error: 'studentIds array is required.' });
    return;
  }

  const blocked: string[] = [];
  const finalized: number[] = [];

  const tx = db.transaction(() => {
    for (const studentId of studentIds) {
      // Verify all subjects are forwarded
      const enrollments = db.prepare(`
        SELECT sub.id as subject_id, sub.code FROM student_enrollments se
        JOIN subjects sub ON se.subject_id = sub.id
        WHERE se.student_id = ?
      `).all(studentId) as any[];

      const pendingSubjects: string[] = [];
      for (const enr of enrollments) {
        const fwd = db.prepare(`
          SELECT forward_status FROM professor_forward_nodues 
          WHERE student_id = ? AND subject_id = ?
        `).get(studentId, enr.subject_id) as any;

        if (!fwd || fwd.forward_status !== 'FORWARDED') {
          pendingSubjects.push(enr.code);
        }
      }

      if (pendingSubjects.length > 0) {
        const st = db.prepare('SELECT roll_number, full_name FROM student_profiles WHERE id = ?').get(studentId) as any;
        blocked.push(`${st?.roll_number} - ${pendingSubjects.join(', ')} pending`);
        continue;
      }

      // Finalize all subject records for this student
      db.prepare(`
        UPDATE professor_forward_nodues
        SET hod_final_status = 'FINALIZED', hod_finalized_at = CURRENT_TIMESTAMP, hod_finalized_by = ?
        WHERE student_id = ?
      `).run(req.user!.id, studentId);

      // Audit log
      const st = db.prepare('SELECT roll_number, full_name FROM student_profiles WHERE id = ?').get(studentId) as any;
      db.prepare(`
        INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, old_value, new_value, reason)
        VALUES ('HOD_FINAL_NODUES', ?, ?, 'HOD', 'professor_forward_nodues', ?, 'PENDING', 'FINALIZED', ?)
      `).run(
        req.user!.id,
        req.user!.fullName || 'HOD',
        String(studentId),
        remarks || `HOD finalized NoDues for ${st?.full_name}`
      );

      // Notify student
      const studentUser = db.prepare('SELECT user_id FROM student_profiles WHERE id = ?').get(studentId) as any;
      if (studentUser) {
        db.prepare(`
          INSERT INTO notifications (user_id, title, message, module)
          VALUES (?, 'NoDues Finalized', 'Your No Dues has been finalized by the HOD. All subjects cleared.', 'hod_final_nodues')
        `).run(studentUser.user_id);
      }

      finalized.push(studentId);
    }
  });

  tx();
  res.json({
    message: `${finalized.length} student(s) finalized successfully.`,
    finalizedCount: finalized.length,
    blockedCount: blocked.length,
    blockedStudents: blocked
  });
});

// POST /api/hod/forward-nodues/send-reminder
// HOD sends reminder to a professor to forward their subject
router.post('/forward-nodues/send-reminder', (req: AuthenticatedRequest, res) => {
  const { professorUserId, subjectName, subjectCode, sectionName, message } = req.body;

  if (!professorUserId || !subjectName) {
    res.status(400).json({ error: 'professorUserId and subjectName are required.' });
    return;
  }

  const notifMsg = message || `HOD Reminder: Please complete NoDues forwarding for ${subjectCode} - ${subjectName}, Section ${sectionName}. Pending action required.`;

  db.prepare(`
    INSERT INTO notifications (user_id, title, message, module)
    VALUES (?, 'NoDues Forwarding Reminder', ?, 'forward_nodues')
  `).run(professorUserId, notifMsg);

  db.prepare(`
    INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
    VALUES ('HOD_REMINDER_SENT', ?, ?, 'HOD', 'notifications', ?, ?, 'HOD sent forwarding reminder to professor')
  `).run(
    req.user!.id,
    req.user!.fullName || 'HOD',
    String(professorUserId),
    notifMsg
  );

  res.json({ message: 'Reminder sent to professor successfully.' });
});

export default router;

