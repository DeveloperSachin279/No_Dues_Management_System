import { Router } from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import db from '../db/connection.js';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.js';
import ExcelService from '../services/excelService.js';
import { calculateStudentSubjectEligibility } from '../services/eligibilityEngine.js';

const upload = multer({ storage: multer.memoryStorage() });
const router = Router();

// GET /api/excel/template
router.get('/template', (req, res) => {
  const type = (req.query.type as 'attendance' | 'students' | 'mst') || 'attendance';
  try {
    const buffer = ExcelService.generateTemplate(type);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=${type}_template.xlsx`);
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to generate template', details: err.message });
  }
});

// POST /api/excel/validate-attendance
router.post('/validate-attendance', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel file.' });
    return;
  }

  try {
    const validation = ExcelService.validateAttendanceExcel(req.file.buffer, {
      id: req.user!.id,
      role: req.user!.role,
      profileId: req.user!.profileId
    });
    res.json(validation);
  } catch (err: any) {
    res.status(400).json({ error: 'Failed to parse Excel file', details: err.message });
  }
});

// POST /api/excel/commit-attendance
router.post('/commit-attendance', requireAuth, (req: AuthenticatedRequest, res) => {
  const { rows } = req.body;
  if (!rows || !Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'No valid rows provided for import.' });
    return;
  }

  try {
    const validRows = rows.filter(r => r.isValid);
    const result = ExcelService.commitAttendance(validRows, {
      id: req.user!.id,
      name: req.user!.fullName || req.user!.username,
      role: req.user!.role
    });
    res.json({
      message: `Successfully imported ${result.committedRecords} records across ${result.committedSessions} session(s).`,
      ...result
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to commit attendance records', details: err.message });
  }
});

// POST /api/excel/validate-students (HOD only)
router.post('/validate-students', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'HOD') {
    res.status(403).json({ error: 'Only HOD is authorized to upload student records.' });
    return;
  }

  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel file.' });
    return;
  }

  try {
    const validation = ExcelService.validateStudentsExcel(req.file.buffer);
    res.json(validation);
  } catch (err: any) {
    res.status(400).json({ error: 'Failed to parse students Excel file', details: err.message });
  }
});

// POST /api/excel/commit-students (HOD only)
router.post('/commit-students', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'HOD') {
    res.status(403).json({ error: 'Only HOD is authorized to import student records.' });
    return;
  }

  const { rows } = req.body;
  if (!rows || !Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'No valid rows to commit.' });
    return;
  }

  const validRows = rows.filter(r => r.isValid);
  const salt = bcrypt.genSaltSync(10);
  const defaultPasswordHash = bcrypt.hashSync('student123', salt);

  const allSubjects = db.prepare('SELECT id FROM subjects WHERE status = "ACTIVE"').all() as Array<{ id: number }>;

  const commitTx = db.transaction(() => {
    let createdCount = 0;
    for (const r of validRows) {
      // Create user
      const userRes = db.prepare(`
        INSERT INTO users (username, email, password_hash, role, status)
        VALUES (?, ?, ?, 'STUDENT', 'ACTIVE')
      `).run(r.rollNumber.toLowerCase(), r.email, defaultPasswordHash);
      const userId = Number(userRes.lastInsertRowid);

      // Create student profile
      const profRes = db.prepare(`
        INSERT INTO student_profiles (
          user_id, roll_number, full_name, email, phone,
          department_id, section_id, semester_id, academic_session_id, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'ACTIVE')
      `).run(userId, r.rollNumber, r.fullName, r.email, r.phone || '', r.departmentId || 1, r.sectionId || 1, r.semesterId || 3);
      const studentId = Number(profRes.lastInsertRowid);

      // Enroll student into subjects
      for (const sub of allSubjects) {
        db.prepare(`
          INSERT INTO student_enrollments (student_id, subject_id, section_id, semester_id, academic_session_id)
          VALUES (?, ?, ?, ?, 1)
        `).run(studentId, sub.id, r.sectionId || 1, r.semesterId || 3);

        calculateStudentSubjectEligibility(studentId, sub.id);
      }

      createdCount++;
    }

    db.prepare(`
      INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, new_value, reason)
      VALUES ('EXCEL_STUDENT_IMPORT', ?, ?, 'HOD', 'student_profiles', 'BULK', ?, 'Bulk Excel upload of student profiles')
    `).run(req.user!.id, req.user!.fullName || req.user!.username, JSON.stringify({ count: createdCount }));

    return createdCount;
  });

  const count = commitTx();
  res.json({ message: `Successfully enrolled ${count} student(s) from Excel file.`, count });
});

export default router;
