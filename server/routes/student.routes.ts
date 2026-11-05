import { Router } from 'express';
import db from '../db/connection.js';
import { requireAuth, requireRole, AuthenticatedRequest } from '../middleware/auth.js';
import { getStudentOverallNoDues, calculateStudentSubjectEligibility } from '../services/eligibilityEngine.js';

const router = Router();

// Apply Student role guard (HOD can also view student previews)
router.use(requireAuth, requireRole('STUDENT', 'HOD'));

// Helper to get active student ID
function getStudentId(req: AuthenticatedRequest): number {
  if (req.user!.role === 'STUDENT') {
    return req.user!.profileId!;
  }
  // If HOD inspects, allow studentId from query
  return Number(req.query.studentId || 1);
}

// GET /api/student/dashboard
router.get('/dashboard', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);
  if (!studentId) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const overall = getStudentOverallNoDues(studentId);

  // Recent academic activity updates
  const recentUpdates: Array<{ title: string; subtitle: string; time: string; type: string }> = [];

  // Latest attendance
  const latestAtt = db.prepare(`
    SELECT asess.date, asess.lecture_type, sub.name as subject_name, ar.status
    FROM attendance_records ar
    JOIN attendance_sessions asess ON ar.session_id = asess.id
    JOIN subjects sub ON asess.subject_id = sub.id
    WHERE ar.student_id = ?
    ORDER BY asess.date DESC LIMIT 3
  `).all(studentId) as any[];

  for (const a of latestAtt) {
    recentUpdates.push({
      title: `Attendance Marked: ${a.subject_name}`,
      subtitle: `Status: ${a.status} (${a.lecture_type})`,
      time: new Date(a.date).toLocaleDateString(),
      type: 'attendance'
    });
  }

  // Latest MST
  const latestMst = db.prepare(`
    SELECT mr.mst_name, mr.marks_obtained, mr.max_marks, sub.name as subject_name, mr.date
    FROM mst_records mr
    JOIN subjects sub ON mr.subject_id = sub.id
    WHERE mr.student_id = ?
    ORDER BY mr.date DESC LIMIT 2
  `).all(studentId) as any[];

  for (const m of latestMst) {
    recentUpdates.push({
      title: `MST Marks Updated: ${m.subject_name}`,
      subtitle: `${m.mst_name}: ${m.marks_obtained}/${m.max_marks}`,
      time: new Date(m.date).toLocaleDateString(),
      type: 'mst'
    });
  }

  // Collect pending requirements
  const pendingRequirements: Array<{ subjectCode: string; subjectName: string; reason: string }> = [];
  for (const s of overall.subjects) {
    if (s.failedReasons && s.failedReasons.length > 0) {
      for (const r of s.failedReasons) {
        pendingRequirements.push({
          subjectCode: s.code,
          subjectName: s.name,
          reason: `${s.code}: ${r}`
        });
      }
    }
  }

  res.json({
    summary: {
      totalSubjects: overall.totalSubjects,
      cleared: overall.clearedSubjects,
      pending: overall.pendingSubjects,
      extraAssignment: overall.extraAssignmentSubjects,
      overallEligibilityPct: overall.clearancePct,
      overallStatus: overall.overallStatus,
      hasCertificate: overall.hasCertificate,
      certificateNumber: overall.certificateNumber
    },
    subjects: overall.subjects,
    recentUpdates,
    pendingRequirements
  });
});

// GET /api/student/subjects/:id
router.get('/subjects/:id', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);
  const subjectId = Number(req.params.id);

  const subject = db.prepare(`
    SELECT sub.*, d.name as department_name, pp.full_name as teacher_name
    FROM subjects sub
    LEFT JOIN departments d ON sub.department_id = d.id
    LEFT JOIN subject_assignments sa ON sa.subject_id = sub.id
    LEFT JOIN professor_profiles pp ON sa.professor_id = pp.id
    WHERE sub.id = ?
  `).get(subjectId) as any;

  if (!subject) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }

  const elig = calculateStudentSubjectEligibility(studentId, subjectId);

  // Extra assignment for this student and subject
  const extraAssignment = db.prepare(`
    SELECT * FROM extra_assignments 
    WHERE student_id = ? AND subject_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(studentId, subjectId);

  // Criteria
  const criteria = db.prepare('SELECT * FROM subject_criteria WHERE subject_id = ?').get(subjectId);

  res.json({
    subject,
    eligibility: elig,
    criteria,
    extraAssignment
  });
});

// GET /api/student/attendance
router.get('/attendance', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);

  const history = db.prepare(`
    SELECT asess.date, asess.lecture_type, sub.code as subject_code, sub.name as subject_name,
           ar.status, pp.full_name as taken_by_name
    FROM attendance_records ar
    JOIN attendance_sessions asess ON ar.session_id = asess.id
    JOIN subjects sub ON asess.subject_id = sub.id
    LEFT JOIN users u ON asess.taken_by = u.id
    LEFT JOIN professor_profiles pp ON pp.user_id = u.id
    WHERE ar.student_id = ?
    ORDER BY asess.date DESC
  `).all(studentId);

  // Summary counts
  const total = history.length;
  const present = history.filter((h: any) => h.status === 'PRESENT').length;
  const absent = history.filter((h: any) => h.status === 'ABSENT').length;
  const leave = history.filter((h: any) => h.status === 'LEAVE').length;
  const attendancePct = total > 0 ? (present / total) * 100 : 100.0;

  res.json({
    summary: {
      totalClasses: total,
      present,
      absent,
      leave,
      attendancePct: Number(attendancePct.toFixed(1)),
      requiredPct: 75.0
    },
    history
  });
});

// GET /api/student/mst
router.get('/mst', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);

  const records = db.prepare(`
    SELECT mr.*, sub.code as subject_code, sub.name as subject_name
    FROM mst_records mr
    JOIN subjects sub ON mr.subject_id = sub.id
    WHERE mr.student_id = ?
    ORDER BY sub.code ASC, mr.date DESC
  `).all(studentId);

  res.json(records);
});

// GET /api/student/assignments
router.get('/assignments', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);

  const assignments = db.prepare(`
    SELECT a.*, sub.code as subject_code, sub.name as subject_name,
           subm.status as submission_status, subm.marks as marks_obtained,
           subm.submitted_at, subm.remarks
    FROM assignments a
    JOIN subjects sub ON a.subject_id = sub.id
    JOIN student_enrollments se ON se.subject_id = a.subject_id AND (a.section_id = se.section_id OR a.section_id IS NULL)
    LEFT JOIN assignment_submissions subm ON subm.assignment_id = a.id AND subm.student_id = ?
    WHERE se.student_id = ?
    ORDER BY a.due_date DESC
  `).all(studentId, studentId);

  res.json(assignments);
});

// GET /api/student/certificate
router.get('/certificate', (req: AuthenticatedRequest, res) => {
  const studentId = getStudentId(req);
  const overall = getStudentOverallNoDues(studentId);

  if (overall.overallStatus !== 'NO DUES CLEARED') {
    res.status(403).json({
      error: 'Cannot generate certificate. You have pending requirements in one or more subjects.',
      cleared: overall.clearedSubjects,
      total: overall.totalSubjects
    });
    return;
  }

  // Check or create certificate
  let cert = db.prepare(`
    SELECT * FROM no_dues_certificates WHERE student_id = ? AND status = 'ISSUED'
  `).get(studentId) as any;

  if (!cert) {
    const student = db.prepare('SELECT semester_id, academic_session_id, roll_number FROM student_profiles WHERE id = ?').get(studentId) as any;
    const certNum = `CERT-${new Date().getFullYear()}-${student.roll_number.replace(/[^a-zA-Z0-9]/g, '')}`;
    const verifCode = `VERIF-${Math.floor(10000 + Math.random() * 90000)}`;

    db.prepare(`
      INSERT INTO no_dues_certificates (
        certificate_number, student_id, academic_session_id, semester_id, status, verification_code
      ) VALUES (?, ?, ?, ?, 'ISSUED', ?)
    `).run(certNum, studentId, student.academic_session_id || 1, student.semester_id || 3, verifCode);

    cert = db.prepare('SELECT * FROM no_dues_certificates WHERE student_id = ?').get(studentId) as any;
  }

  const student = db.prepare(`
    SELECT sp.*, d.name as department_name, sem.name as semester_name, ses.session_name
    FROM student_profiles sp
    LEFT JOIN departments d ON sp.department_id = d.id
    LEFT JOIN semesters sem ON sp.semester_id = sem.id
    LEFT JOIN academic_sessions ses ON sp.academic_session_id = ses.id
    WHERE sp.id = ?
  `).get(studentId) as any;

  res.json({
    certificateNumber: cert.certificate_number,
    studentName: student.full_name,
    rollNumber: student.roll_number,
    departmentName: student.department_name,
    semesterName: student.semester_name,
    sessionName: student.session_name,
    generatedDate: new Date(cert.generated_at).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }),
    verificationCode: cert.verification_code,
    clearedSubjectsCount: overall.clearedSubjects,
    totalSubjectsCount: overall.totalSubjects,
    subjects: overall.subjects
  });
});

export default router;
