import { Router } from 'express';
import * as XLSX from 'xlsx';
import db from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getStudentOverallNoDues } from '../services/eligibilityEngine.js';

const router = Router();
router.use(requireAuth, requireRole('HOD', 'PROFESSOR'));

// GET /api/reports/overall
router.get('/overall', (req, res) => {
  const format = (req.query.format as string) || 'json';

  const students = db.prepare('SELECT id FROM student_profiles WHERE status = "ACTIVE" ORDER BY roll_number ASC').all() as Array<{ id: number }>;
  const reportData = students.map(s => {
    const summary = getStudentOverallNoDues(s.id);
    return {
      rollNumber: summary.rollNumber,
      fullName: summary.fullName,
      totalSubjects: summary.totalSubjects,
      cleared: summary.clearedSubjects,
      pending: summary.pendingSubjects,
      extraAssignment: summary.extraAssignmentSubjects,
      overallStatus: summary.overallStatus,
      clearancePct: summary.clearancePct,
      hasCertificate: summary.hasCertificate ? 'Yes' : 'No'
    };
  });

  if (format === 'xlsx') {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(reportData);
    XLSX.utils.book_append_sheet(wb, ws, 'No_Dues_Overall');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=No_Dues_Overall_Report.xlsx');
    res.send(buffer);
    return;
  }

  res.json({
    generatedAt: new Date().toISOString(),
    totalStudents: reportData.length,
    clearedCount: reportData.filter(r => r.overallStatus === 'NO DUES CLEARED').length,
    pendingCount: reportData.filter(r => r.overallStatus === 'PENDING').length,
    extraAssignmentCount: reportData.filter(r => r.overallStatus === 'EXTRA ASSIGNMENT REQUIRED').length,
    records: reportData
  });
});

// GET /api/reports/subject/:id
router.get('/subject/:id', (req, res) => {
  const subjectId = Number(req.params.id);
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId) as any;
  if (!subject) {
    res.status(404).json({ error: 'Subject not found' });
    return;
  }

  const enrollments = db.prepare(`
    SELECT se.student_id, sp.roll_number, sp.full_name, sec.name as section_name
    FROM student_enrollments se
    JOIN student_profiles sp ON se.student_id = sp.id
    JOIN sections sec ON se.section_id = sec.id
    WHERE se.subject_id = ?
    ORDER BY sp.roll_number ASC
  `).all(subjectId) as any[];

  const rows = enrollments.map(e => {
    const elig = db.prepare(`
      SELECT * FROM eligibility_results WHERE student_id = ? AND subject_id = ?
    `).get(e.student_id, subjectId) as any;

    return {
      rollNumber: e.roll_number,
      fullName: e.full_name,
      section: e.section_name,
      attendancePct: elig?.attendance_pct || 0,
      mstMarks: elig?.mst_final_marks || 0,
      assignmentsCompleted: elig?.assignments_completed || 0,
      status: elig?.status || 'PENDING'
    };
  });

  res.json({
    subject,
    totalEnrolled: rows.length,
    clearedCount: rows.filter(r => r.status === 'CLEARED').length,
    extraAssignmentCount: rows.filter(r => r.status === 'EXTRA_ASSIGNMENT_REQUIRED').length,
    rows
  });
});

export default router;
