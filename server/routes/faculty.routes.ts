/**
 * Faculty workspace routes (Phase 3 minimal: real assignment lookups used by
 * the Excel Sync UI; Phase 4 extends this file with subject/verification flows).
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

router.get('/my-assignments', requireAuth, requireRole('FACULTY', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const isHod = req.user!.roles.includes('HOD');
      const params: any[] = [];
      let sql = `
        SELECT fsa.id AS assignment_id,
               fsa.subject_id, s.code AS subject_code, s.name AS subject_name, s.credits,
               fsa.section_id, sec.name AS section_name,
               sess.session_name, sem.name AS semester_name,
               count(DISTINCT st.id) FILTER (WHERE st.status='ACTIVE') AS student_count,
               pv.min_attendance_pct, pv.min_mst_marks, pv.required_assignments, pv.max_mst_marks
          FROM faculty_subject_assignments fsa
          JOIN subjects s   ON s.id = fsa.subject_id AND s.status='ACTIVE'
          JOIN sections sec ON sec.id = fsa.section_id
          JOIN academic_sessions sess ON sess.id = s.session_id
          JOIN semesters sem ON sem.id = s.semester_id
          LEFT JOIN eligibility_policy_versions pv ON pv.id = s.current_policy_version_id
          LEFT JOIN students st ON st.section_id = fsa.section_id AND st.status='ACTIVE'
         WHERE (sess.is_active = TRUE)`;
      if (!isHod) {
        sql += ` AND fsa.faculty_id = $${params.length + 1}`;
        params.push(req.user!.facultyProfileId);
      }
      sql += `
         GROUP BY fsa.id, fsa.subject_id, s.code, s.name, s.credits, fsa.section_id, sec.name,
                  sess.session_name, sem.name, pv.min_attendance_pct, pv.min_mst_marks,
                  pv.required_assignments, pv.max_mst_marks
         ORDER BY s.code, sec.name`;

      const { rows } = await db.query(sql, params);
      res.json({ assignments: rows });
    } catch (err) { next(err); }
  });

export default router;
