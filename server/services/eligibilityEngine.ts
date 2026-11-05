import db from '../db/connection.js';

export interface EligibilityResult {
  studentId: number;
  subjectId: number;
  attendancePct: number;
  mstFinalMarks: number;
  mstMaxMarks: number;
  assignmentsCompleted: number;
  assignmentsRequired: number;
  status: 'CLEARED' | 'PENDING' | 'EXTRA_ASSIGNMENT_REQUIRED';
  extraAssignmentRequired: boolean;
  failedCriteria: Array<{
    type: 'ATTENDANCE' | 'MST' | 'ASSIGNMENT';
    required: string;
    actual: string;
    reason: string;
  }>;
}

export interface StudentOverallNoDues {
  studentId: number;
  rollNumber: string;
  fullName: string;
  totalSubjects: number;
  clearedSubjects: number;
  pendingSubjects: number;
  extraAssignmentSubjects: number;
  overallStatus: 'NO DUES CLEARED' | 'PENDING' | 'EXTRA ASSIGNMENT REQUIRED';
  clearancePct: number;
  hasCertificate: boolean;
  certificateNumber?: string;
  subjects: Array<{
    subjectId: number;
    code: string;
    name: string;
    teacherName: string;
    attendancePct: number;
    minAttendancePct: number;
    mstFinalMarks: number;
    minMstMarks: number;
    mstMaxMarks: number;
    assignmentsCompleted: number;
    assignmentsRequired: number;
    status: 'CLEARED' | 'PENDING' | 'EXTRA_ASSIGNMENT_REQUIRED';
    failedReasons: string[];
    extraAssignmentStatus?: string;
  }>;
}

/**
 * Calculates eligibility for a single student in a single subject.
 */
export function calculateStudentSubjectEligibility(studentId: number, subjectId: number): EligibilityResult {
  // 1. Fetch criteria
  let criteria = db.prepare(`
    SELECT * FROM subject_criteria WHERE subject_id = ?
  `).get(subjectId) as any;

  if (!criteria) {
    // Default criteria if not yet explicitly saved
    criteria = {
      min_attendance_pct: 75.0,
      min_mst_marks: 15.0,
      max_mst_marks: 25.0,
      required_assignments: 8,
      mst_calc_method: 'BEST',
      assignment_completion_pct: 100.0,
    };
  }

  // 2. Fetch student enrollment & section
  const student = db.prepare(`
    SELECT sp.*, se.section_id as enrolled_section_id
    FROM student_profiles sp
    LEFT JOIN student_enrollments se ON se.student_id = sp.id AND se.subject_id = ?
    WHERE sp.id = ?
  `).get(subjectId, studentId) as any;

  const sectionId = student?.enrolled_section_id || student?.section_id;

  // 3. Attendance calculation
  // Total classes conducted for this subject and student's section
  const totalSessionsRow = db.prepare(`
    SELECT COUNT(*) as count 
    FROM attendance_sessions 
    WHERE subject_id = ? AND section_id = ?
  `).get(subjectId, sectionId) as any;
  const totalClasses = totalSessionsRow?.count || 0;

  // Present records for this student
  const presentRow = db.prepare(`
    SELECT COUNT(*) as count 
    FROM attendance_records ar
    JOIN attendance_sessions asess ON ar.session_id = asess.id
    WHERE asess.subject_id = ? AND ar.student_id = ? AND ar.status = 'PRESENT'
  `).get(subjectId, studentId) as any;
  const presentCount = presentRow?.count || 0;

  const attendancePct = totalClasses > 0 ? (presentCount / totalClasses) * 100 : 100.0;

  // 4. MST Marks calculation
  const mstRecords = db.prepare(`
    SELECT * FROM mst_records 
    WHERE student_id = ? AND subject_id = ?
    ORDER BY date DESC, id DESC
  `).all(studentId, subjectId) as any[];

  let mstFinalMarks = 0.0;
  const mstMaxMarks = criteria.max_mst_marks || 25.0;

  if (mstRecords.length > 0) {
    if (criteria.mst_calc_method === 'BEST') {
      mstFinalMarks = Math.max(...mstRecords.map(r => Number(r.marks_obtained)));
    } else if (criteria.mst_calc_method === 'AVERAGE') {
      const sum = mstRecords.reduce((acc, r) => acc + Number(r.marks_obtained), 0);
      mstFinalMarks = sum / mstRecords.length;
    } else if (criteria.mst_calc_method === 'TOTAL') {
      mstFinalMarks = mstRecords.reduce((acc, r) => acc + Number(r.marks_obtained), 0);
    } else {
      // LATEST
      mstFinalMarks = Number(mstRecords[0].marks_obtained);
    }
  }

  // 5. Assignment completion
  const totalSubjectAssignmentsRow = db.prepare(`
    SELECT COUNT(*) as count FROM assignments WHERE subject_id = ?
  `).get(subjectId) as any;
  const totalSubjectAssignments = totalSubjectAssignmentsRow?.count || 0;

  const assignmentCompletedRow = db.prepare(`
    SELECT COUNT(DISTINCT a.id) as count
    FROM assignments a
    JOIN assignment_submissions asub ON a.id = asub.assignment_id
    WHERE a.subject_id = ? AND asub.student_id = ? AND asub.status IN ('SUBMITTED', 'EVALUATED')
  `).get(subjectId, studentId) as any;
  const assignmentsCompleted = assignmentCompletedRow?.count || 0;
  
  // Required assignments is whichever is smaller: criteria or actual assignments posted
  // If no assignments have been created by professor yet, this criteria passes.
  const assignmentsRequired = totalSubjectAssignments > 0 
    ? Math.min(criteria.required_assignments || 8, totalSubjectAssignments)
    : 0;

  // 6. Evaluate Criteria Thresholds
  const failedCriteria: EligibilityResult['failedCriteria'] = [];

  if (attendancePct < criteria.min_attendance_pct) {
    failedCriteria.push({
      type: 'ATTENDANCE',
      required: `${criteria.min_attendance_pct}%`,
      actual: `${attendancePct.toFixed(1)}%`,
      reason: `Attendance ${attendancePct.toFixed(1)}% is below required ${criteria.min_attendance_pct}%`
    });
  }

  if (mstFinalMarks < criteria.min_mst_marks) {
    failedCriteria.push({
      type: 'MST',
      required: `${criteria.min_mst_marks}/${mstMaxMarks}`,
      actual: `${mstFinalMarks.toFixed(1)}/${mstMaxMarks}`,
      reason: `MST score ${mstFinalMarks.toFixed(1)} is below required ${criteria.min_mst_marks} (${criteria.mst_calc_method})`
    });
  }

  if (assignmentsRequired > 0 && assignmentsCompleted < assignmentsRequired) {
    failedCriteria.push({
      type: 'ASSIGNMENT',
      required: `${assignmentsRequired} assignments`,
      actual: `${assignmentsCompleted} completed`,
      reason: `Completed ${assignmentsCompleted}/${assignmentsRequired} required assignments`
    });
  }

  // Check if student completed an assigned extra assignment for this subject
  const extraAssignment = db.prepare(`
    SELECT * FROM extra_assignments 
    WHERE student_id = ? AND subject_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(studentId, subjectId) as any;

  let status: 'CLEARED' | 'PENDING' | 'EXTRA_ASSIGNMENT_REQUIRED' = 'CLEARED';
  let extraAssignmentRequired = false;

  if (failedCriteria.length > 0) {
    // If criteria failed, but extra assignment was COMPLETED by professor, clearance is granted
    if (extraAssignment && extraAssignment.status === 'COMPLETED') {
      status = 'CLEARED';
      extraAssignmentRequired = false;
    } else {
      status = 'EXTRA_ASSIGNMENT_REQUIRED';
      extraAssignmentRequired = true;
    }
  } else {
    status = 'CLEARED';
    extraAssignmentRequired = false;
  }

  // 7. Persist to eligibility_results
  const existingResult = db.prepare(`
    SELECT id FROM eligibility_results WHERE student_id = ? AND subject_id = ?
  `).get(studentId, subjectId) as any;

  let resultId: number;
  if (existingResult) {
    db.prepare(`
      UPDATE eligibility_results 
      SET attendance_pct = ?, mst_final_marks = ?, mst_max_marks = ?,
          assignments_completed = ?, assignments_required = ?,
          status = ?, extra_assignment_required = ?, last_calculated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      attendancePct,
      mstFinalMarks,
      mstMaxMarks,
      assignmentsCompleted,
      assignmentsRequired,
      status,
      extraAssignmentRequired ? 1 : 0,
      existingResult.id
    );
    resultId = existingResult.id;
  } else {
    const insertRes = db.prepare(`
      INSERT INTO eligibility_results (
        student_id, subject_id, attendance_pct, mst_final_marks, mst_max_marks,
        assignments_completed, assignments_required, status, extra_assignment_required
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      studentId,
      subjectId,
      attendancePct,
      mstFinalMarks,
      mstMaxMarks,
      assignmentsCompleted,
      assignmentsRequired,
      status,
      extraAssignmentRequired ? 1 : 0
    );
    resultId = Number(insertRes.lastInsertRowid);
  }

  // 8. Update eligibility_failures table
  db.prepare(`DELETE FROM eligibility_failures WHERE eligibility_result_id = ?`).run(resultId);

  for (const failure of failedCriteria) {
    db.prepare(`
      INSERT INTO eligibility_failures (
        eligibility_result_id, student_id, subject_id, criteria_type,
        required_value, actual_value, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      resultId,
      studentId,
      subjectId,
      failure.type,
      failure.required,
      failure.actual,
      failure.reason
    );
  }

  // 9. Update / Create Extra Assignment Requirement if needed
  if (extraAssignmentRequired) {
    const combinedReason = failedCriteria.map(f => f.reason).join(' | ');
    const combinedTypes = failedCriteria.map(f => f.type).join(', ');

    if (!extraAssignment || extraAssignment.status === 'CANCELLED') {
      db.prepare(`
        INSERT INTO extra_assignments (
          student_id, subject_id, failed_criteria, reason, status
        ) VALUES (?, ?, ?, ?, 'REQUIRED')
      `).run(studentId, subjectId, combinedTypes, combinedReason);
    } else if (extraAssignment.status === 'REQUIRED') {
      db.prepare(`
        UPDATE extra_assignments 
        SET failed_criteria = ?, reason = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(combinedTypes, combinedReason, extraAssignment.id);
    }
  } else {
    // If criteria met and there was a REQUIRED task that hadn't been formally assigned, cancel it
    if (extraAssignment && extraAssignment.status === 'REQUIRED') {
      db.prepare(`
        UPDATE extra_assignments 
        SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP 
        WHERE id = ?
      `).run(extraAssignment.id);
    }
  }

  return {
    studentId,
    subjectId,
    attendancePct,
    mstFinalMarks,
    mstMaxMarks,
    assignmentsCompleted,
    assignmentsRequired,
    status,
    extraAssignmentRequired,
    failedCriteria
  };
}

/**
 * Recalculates eligibility for all students enrolled in a subject.
 */
export function recalculateSubjectEligibility(subjectId: number): void {
  const students = db.prepare(`
    SELECT DISTINCT student_id FROM student_enrollments WHERE subject_id = ?
  `).all(subjectId) as Array<{ student_id: number }>;

  const recalculateAll = db.transaction((list: Array<{ student_id: number }>) => {
    for (const item of list) {
      calculateStudentSubjectEligibility(item.student_id, subjectId);
    }
  });

  recalculateAll(students);
}

/**
 * Recalculates all subjects for a single student.
 */
export function recalculateStudentEligibility(studentId: number): void {
  const enrollments = db.prepare(`
    SELECT subject_id FROM student_enrollments WHERE student_id = ?
  `).all(studentId) as Array<{ subject_id: number }>;

  for (const item of enrollments) {
    calculateStudentSubjectEligibility(studentId, item.subject_id);
  }
}

/**
 * Computes overall institutional or student-specific No Dues status.
 */
export function getStudentOverallNoDues(studentId: number): StudentOverallNoDues {
  const student = db.prepare(`
    SELECT sp.*, d.name as department_name, s.name as section_name, sem.name as semester_name,
           u.email as user_email
    FROM student_profiles sp
    LEFT JOIN departments d ON sp.department_id = d.id
    LEFT JOIN sections s ON sp.section_id = s.id
    LEFT JOIN semesters sem ON sp.semester_id = sem.id
    LEFT JOIN users u ON sp.user_id = u.id
    WHERE sp.id = ?
  `).get(studentId) as any;

  if (!student) {
    throw new Error(`Student with ID ${studentId} not found`);
  }

  // Get all enrolled subjects
  const enrollments = db.prepare(`
    SELECT sub.id as subject_id, sub.code, sub.name,
           pp.full_name as teacher_name,
           sc.min_attendance_pct, sc.min_mst_marks, sc.max_mst_marks, sc.required_assignments
    FROM student_enrollments se
    JOIN subjects sub ON se.subject_id = sub.id
    LEFT JOIN subject_assignments sa ON sa.subject_id = sub.id AND sa.section_id = se.section_id
    LEFT JOIN professor_profiles pp ON sa.professor_id = pp.id
    LEFT JOIN subject_criteria sc ON sc.subject_id = sub.id
    WHERE se.student_id = ?
    ORDER BY sub.code ASC
  `).all(studentId) as any[];

  const subjectDetails: StudentOverallNoDues['subjects'] = [];
  let clearedCount = 0;
  let extraAssignmentCount = 0;

  for (const enr of enrollments) {
    // Ensure calculated
    const elig = calculateStudentSubjectEligibility(studentId, enr.subject_id);

    const extraAss = db.prepare(`
      SELECT status FROM extra_assignments 
      WHERE student_id = ? AND subject_id = ? 
      ORDER BY id DESC LIMIT 1
    `).get(studentId, enr.subject_id) as any;

    if (elig.status === 'CLEARED') {
      clearedCount++;
    } else if (elig.status === 'EXTRA_ASSIGNMENT_REQUIRED') {
      extraAssignmentCount++;
    }

    subjectDetails.push({
      subjectId: enr.subject_id,
      code: enr.code,
      name: enr.name,
      teacherName: enr.teacher_name || 'Prof. Faculty',
      attendancePct: Number(elig.attendancePct.toFixed(1)),
      minAttendancePct: enr.min_attendance_pct || 75.0,
      mstFinalMarks: Number(elig.mstFinalMarks.toFixed(1)),
      minMstMarks: enr.min_mst_marks || 15.0,
      mstMaxMarks: enr.max_mst_marks || 25.0,
      assignmentsCompleted: elig.assignmentsCompleted,
      assignmentsRequired: elig.assignmentsRequired,
      status: elig.status,
      failedReasons: elig.failedCriteria.map(f => f.reason),
      extraAssignmentStatus: extraAss?.status
    });
  }

  const total = subjectDetails.length;
  const pendingCount = total - clearedCount;
  let overallStatus: StudentOverallNoDues['overallStatus'] = 'PENDING';

  if (total > 0 && clearedCount === total) {
    overallStatus = 'NO DUES CLEARED';
  } else if (extraAssignmentCount > 0) {
    overallStatus = 'EXTRA ASSIGNMENT REQUIRED';
  } else {
    overallStatus = 'PENDING';
  }

  const clearancePct = total > 0 ? (clearedCount / total) * 100 : 0;

  // Check if certificate exists
  const cert = db.prepare(`
    SELECT certificate_number, verification_code 
    FROM no_dues_certificates 
    WHERE student_id = ? AND status = 'ISSUED'
  `).get(studentId) as any;

  return {
    studentId,
    rollNumber: student.roll_number,
    fullName: student.full_name,
    totalSubjects: total,
    clearedSubjects: clearedCount,
    pendingSubjects: pendingCount,
    extraAssignmentSubjects: extraAssignmentCount,
    overallStatus,
    clearancePct: Number(clearancePct.toFixed(1)),
    hasCertificate: !!cert,
    certificateNumber: cert?.certificate_number,
    subjects: subjectDetails
  };
}
