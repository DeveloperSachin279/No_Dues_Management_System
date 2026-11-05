import { Router } from 'express';
import bcrypt from 'bcryptjs';
import db from '../db/connection.js';
import { generateToken, requireAuth, AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { identifier, password, role } = req.body;

  if (!identifier || !password) {
    res.status(400).json({ error: 'Please provide both User ID/Email and Password.' });
    return;
  }

  // Find user by email or username
  let query = 'SELECT * FROM users WHERE (email = ? OR username = ?)';
  const params: any[] = [identifier.trim().toLowerCase(), identifier.trim().toLowerCase()];

  if (role) {
    query += ' AND role = ?';
    params.push(role);
  }

  const user = db.prepare(query).get(...params) as any;

  if (!user) {
    res.status(401).json({ error: 'Invalid credentials. User not found.' });
    return;
  }

  if (user.status !== 'ACTIVE') {
    res.status(403).json({ error: 'Account is deactivated. Please contact the administrator.' });
    return;
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash);
  if (!isMatch) {
    res.status(401).json({ error: 'Invalid password. Please check your credentials.' });
    return;
  }

  // Fetch role-specific profile details
  let profileData: any = {};
  if (user.role === 'HOD') {
    const hod = db.prepare(`
      SELECT hp.*, d.name as department_name, d.code as department_code
      FROM hod_profiles hp
      LEFT JOIN departments d ON hp.department_id = d.id
      WHERE hp.user_id = ?
    `).get(user.id) as any;
    profileData = {
      profileId: hod?.id,
      fullName: hod?.full_name || 'Dr. Amit Sharma',
      employeeId: hod?.employee_id || 'EMP-HOD-01',
      departmentId: hod?.department_id,
      departmentName: hod?.department_name,
      departmentCode: hod?.department_code
    };
  } else if (user.role === 'PROFESSOR') {
    const prof = db.prepare(`
      SELECT pp.*, d.name as department_name, d.code as department_code
      FROM professor_profiles pp
      LEFT JOIN departments d ON pp.department_id = d.id
      WHERE pp.user_id = ?
    `).get(user.id) as any;
    profileData = {
      profileId: prof?.id,
      fullName: prof?.full_name,
      employeeId: prof?.employee_id,
      designation: prof?.designation,
      departmentId: prof?.department_id,
      departmentName: prof?.department_name,
      departmentCode: prof?.department_code
    };
  } else if (user.role === 'STUDENT') {
    const student = db.prepare(`
      SELECT sp.*, d.name as department_name, s.name as section_name, sem.name as semester_name
      FROM student_profiles sp
      LEFT JOIN departments d ON sp.department_id = d.id
      LEFT JOIN sections s ON sp.section_id = s.id
      LEFT JOIN semesters sem ON sp.semester_id = sem.id
      WHERE sp.user_id = ?
    `).get(user.id) as any;
    profileData = {
      profileId: student?.id,
      fullName: student?.full_name,
      rollNumber: student?.roll_number,
      departmentId: student?.department_id,
      departmentName: student?.department_name,
      sectionId: student?.section_id,
      sectionName: student?.section_name,
      semesterId: student?.semester_id,
      semesterName: student?.semester_name
    };
  }

  const authenticatedPayload = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    ...profileData
  };

  const token = generateToken(authenticatedPayload);

  // Audit log login
  db.prepare(`
    INSERT INTO audit_logs (action, user_id, user_name, role, entity, entity_id, reason)
    VALUES ('USER_LOGIN', ?, ?, ?, 'users', ?, 'User successfully authenticated')
  `).run(user.id, profileData.fullName || user.username, user.role, String(user.id));

  res.json({
    token,
    user: authenticatedPayload
  });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
