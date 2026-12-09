/**
 * Help & Support Query routes (/api/support).
 * Strictly separated TG vs Subject Faculty text-only queries (never mixed; not in HOD panel).
 * - Student: raises query either to their TG (`target_type='TG'`) OR a Subject Faculty (`target_type='FACULTY'`).
 * - TG panel (/tg/support): sees ONLY `target_type='TG'` queries for assigned TG students.
 * - Faculty panel (/faculty/support): sees ONLY `target_type='FACULTY'` queries for assigned subjects.
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_OPEN_QUERIES_PER_STUDENT = 5;

const createQuerySchema = z.object({
  target_type: z.enum(['TG', 'FACULTY']),
  subject_id: z.string().uuid().optional().nullable(),
  topic: z.string().trim().min(2, 'Please pick or enter a short topic.').max(80, 'Topic max 80 characters.'),
  message: z.string().trim().min(5, 'Please write at least 5 characters describing your issue.').max(600, 'Message max 600 characters.'),
});

const replyQuerySchema = z.object({
  reply_text: z.string().trim().min(2, 'Reply must be at least 2 characters.').max(600, 'Reply max 600 characters.'),
  status: z.enum(['OPEN', 'RESOLVED']).optional().default('RESOLVED'),
});

async function notifyUserSafe(opts: {
  userId: string | null | undefined;
  title: string;
  message: string;
  kind?: string;
  url: string;
}) {
  if (!opts.userId) return;
  try {
    await db.query(
      `INSERT INTO notifications (user_id, title, message, kind, entity_ref)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        opts.userId,
        opts.title.slice(0, 120),
        opts.message.slice(0, 320),
        opts.kind || 'INFO',
        JSON.stringify({ url: opts.url }),
      ]
    );
  } catch {
    // non-blocking helper notification
  }
}

// =========================================================== STUDENT ENDPOINTS
router.get('/student', requireAuth, requireRole('STUDENT'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const studentId = req.user!.studentId;
    if (!studentId) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    const { rows: stRows } = await db.query(
      `SELECT st.id, st.section_id, st.semester_id, st.session_id,
              COALESCE(
                (SELECT fp.id FROM tg_student_assignments tga JOIN faculty_profiles fp ON fp.id=tga.tg_id
                  WHERE tga.student_id=st.id AND tga.session_id=st.session_id LIMIT 1),
                (SELECT fp.id FROM tg_section_assignments tsa JOIN faculty_profiles fp ON fp.id=tsa.tg_id
                  WHERE tsa.section_id=st.section_id AND tsa.session_id=st.session_id LIMIT 1)
              ) AS tg_faculty_id,
              COALESCE(
                (SELECT u.full_name FROM tg_student_assignments tga JOIN faculty_profiles fp ON fp.id=tga.tg_id JOIN users u ON u.id=fp.user_id
                  WHERE tga.student_id=st.id AND tga.session_id=st.session_id LIMIT 1),
                (SELECT u.full_name FROM tg_section_assignments tsa JOIN faculty_profiles fp ON fp.id=tsa.tg_id JOIN users u ON u.id=fp.user_id
                  WHERE tsa.section_id=st.section_id AND tsa.session_id=st.session_id LIMIT 1)
              ) AS tg_name
         FROM students st
        WHERE st.id=$1 AND st.status='ACTIVE' LIMIT 1`,
      [studentId]
    );

    const st = stRows[0];
    if (!st) {
      res.status(404).json({ error: 'Active student profile not found.' });
      return;
    }

    const [subjectsRes, queriesRes] = await Promise.all([
      db.query(
        `SELECT s.id AS subject_id, s.code AS subject_code, s.name AS subject_name,
                (SELECT string_agg(DISTINCT u.full_name, ', ')
                   FROM faculty_subject_assignments fsa
                   JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                   JOIN users u ON u.id=fp.user_id AND u.status='ACTIVE'
                   JOIN user_roles ur ON ur.user_id=u.id
                   JOIN roles r ON r.id=ur.role_id AND r.name='FACULTY'
                  WHERE fsa.subject_id=s.id AND fsa.section_id=$2) AS faculty_names
           FROM subjects s
          WHERE s.semester_id=$1 AND s.session_id=$3 AND s.status='ACTIVE'
            AND EXISTS (
              SELECT 1
                FROM faculty_subject_assignments fsa
                JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                JOIN users u ON u.id=fp.user_id AND u.status='ACTIVE'
                JOIN user_roles ur ON ur.user_id=u.id
                JOIN roles r ON r.id=ur.role_id AND r.name='FACULTY'
               WHERE fsa.subject_id=s.id AND fsa.section_id=$2
            )
          ORDER BY s.code`,
        [st.semester_id, st.section_id, st.session_id]
      ),
      db.query(
        `SELECT sq.id, sq.target_type, sq.subject_id, sq.topic, sq.message, sq.status,
                sq.reply_text, sq.replied_at, sq.created_at, sq.updated_at,
                s.code AS subject_code, s.name AS subject_name,
                COALESCE(ru.full_name, au.full_name) AS responder_name
           FROM support_queries sq
           LEFT JOIN subjects s ON s.id = sq.subject_id
           LEFT JOIN faculty_profiles fp ON fp.id = sq.assigned_faculty_id
           LEFT JOIN users au ON au.id = fp.user_id
           LEFT JOIN users ru ON ru.id = sq.replied_by
          WHERE sq.student_id = $1
          ORDER BY (sq.status = 'OPEN') DESC, sq.created_at DESC
          LIMIT 40`,
        [studentId]
      ),
    ]);

    const openCount = queriesRes.rows.filter((q: any) => q.status === 'OPEN').length;

    res.json({
      tg_name: st.tg_name || null,
      tg_assigned: Boolean(st.tg_faculty_id),
      subjects: subjectsRes.rows,
      queries: queriesRes.rows,
      open_count: openCount,
      max_open: MAX_OPEN_QUERIES_PER_STUDENT,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/student', requireAuth, requireRole('STUDENT'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const studentId = req.user!.studentId;
    if (!studentId) {
      res.status(404).json({ error: 'Student profile not found.' });
      return;
    }

    const parsed = createQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid query.' });
      return;
    }

    const { target_type, subject_id, topic, message } = parsed.data;
    if (target_type === 'FACULTY' && !subject_id) {
      res.status(400).json({ error: 'Please choose which subject this query is for.' });
      return;
    }

    const { rows: openRows } = await db.query(
      `SELECT count(*)::int AS cnt FROM support_queries WHERE student_id = $1 AND status = 'OPEN'`,
      [studentId]
    );
    if ((openRows[0]?.cnt ?? 0) >= MAX_OPEN_QUERIES_PER_STUDENT) {
      res.status(429).json({
        error: `You already have ${MAX_OPEN_QUERIES_PER_STUDENT} open queries. Wait for a response before creating another.`,
      });
      return;
    }

    const { rows: stRows } = await db.query(
      `SELECT st.id, st.full_name, st.enrollment_number, st.section_id, st.semester_id, st.session_id
         FROM students st WHERE st.id = $1 AND st.status = 'ACTIVE' LIMIT 1`,
      [studentId]
    );
    const st = stRows[0];
    if (!st) {
      res.status(404).json({ error: 'Active student profile not found.' });
      return;
    }

    let resolvedSubjectId: string | null = null;
    let resolvedFacultyProfileId: string | null = null;
    let targetUserId: string | null = null;
    let subjectCodeLabel: string | null = null;

    if (target_type === 'TG') {
      const { rows: tgRows } = await db.query(
        `SELECT COALESCE(
                  (SELECT fp.id FROM tg_student_assignments tga JOIN faculty_profiles fp ON fp.id=tga.tg_id
                    WHERE tga.student_id=$1 AND tga.session_id=$2 LIMIT 1),
                  (SELECT fp.id FROM tg_section_assignments tsa JOIN faculty_profiles fp ON fp.id=tsa.tg_id
                    WHERE tsa.section_id=$3 AND tsa.session_id=$2 LIMIT 1)
                ) AS fp_id,
                COALESCE(
                  (SELECT fp.user_id FROM tg_student_assignments tga JOIN faculty_profiles fp ON fp.id=tga.tg_id
                    WHERE tga.student_id=$1 AND tga.session_id=$2 LIMIT 1),
                  (SELECT fp.user_id FROM tg_section_assignments tsa JOIN faculty_profiles fp ON fp.id=tsa.tg_id
                    WHERE tsa.section_id=$3 AND tsa.session_id=$2 LIMIT 1)
                ) AS user_id`,
        [studentId, st.session_id, st.section_id]
      );
      resolvedFacultyProfileId = tgRows[0]?.fp_id ?? null;
      targetUserId = tgRows[0]?.user_id ?? null;
    } else {
      const { rows: subjRows } = await db.query(
        `SELECT s.id, s.code, s.name,
                (SELECT fsa.faculty_id
                   FROM faculty_subject_assignments fsa
                   JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                   JOIN users u ON u.id=fp.user_id AND u.status='ACTIVE'
                   JOIN user_roles ur ON ur.user_id=u.id
                   JOIN roles r ON r.id=ur.role_id AND r.name='FACULTY'
                  WHERE fsa.subject_id=s.id AND fsa.section_id=$3 LIMIT 1) AS fp_id,
                (SELECT fp.user_id
                   FROM faculty_subject_assignments fsa
                   JOIN faculty_profiles fp ON fp.id=fsa.faculty_id
                   JOIN users u ON u.id=fp.user_id AND u.status='ACTIVE'
                   JOIN user_roles ur ON ur.user_id=u.id
                   JOIN roles r ON r.id=ur.role_id AND r.name='FACULTY'
                  WHERE fsa.subject_id=s.id AND fsa.section_id=$3 LIMIT 1) AS user_id
           FROM subjects s
          WHERE s.id=$1 AND s.semester_id=$2 AND s.session_id=$4 AND s.status='ACTIVE'
          LIMIT 1`,
        [subject_id, st.semester_id, st.section_id, st.session_id]
      );
      if (!subjRows[0]) {
        res.status(400).json({ error: 'Selected subject does not belong to your semester.' });
        return;
      }
      if (!subjRows[0].fp_id) {
        res.status(400).json({ error: 'No separate subject faculty is assigned for this subject; please send this query to your TG.' });
        return;
      }
      resolvedSubjectId = subjRows[0].id;
      subjectCodeLabel = subjRows[0].code;
      resolvedFacultyProfileId = subjRows[0].fp_id ?? null;
      targetUserId = subjRows[0].user_id ?? null;
    }

    const { rows } = await db.query(
      `INSERT INTO support_queries
         (student_id, session_id, target_type, subject_id, assigned_faculty_id, topic, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, target_type, subject_id, topic, message, status, created_at`,
      [
        studentId,
        st.session_id,
        target_type,
        resolvedSubjectId,
        resolvedFacultyProfileId,
        topic,
        message,
      ]
    );

    const notifUrl = target_type === 'TG' ? '/tg/support' : '/faculty/support';
    await notifyUserSafe({
      userId: targetUserId,
      title: `New ${target_type === 'TG' ? 'TG' : subjectCodeLabel || 'Subject'} Help Query`,
      message: `${st.full_name} (${st.enrollment_number}) — ${topic}: ${message.slice(0, 140)}`,
      kind: 'ACTION_REQUIRED',
      url: notifUrl,
    });

    res.status(201).json({ query: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/student/:id', requireAuth, requireRole('STUDENT'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id || '');
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid query ID.' });
      return;
    }

    const { rowCount } = await db.query(
      `DELETE FROM support_queries
        WHERE id = $1 AND student_id = $2 AND status = 'OPEN'`,
      [id, req.user!.studentId]
    );

    if (rowCount === 0) {
      res.status(404).json({ error: 'Open query not found or already resolved.' });
      return;
    }

    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

// =============================================================== TG PANEL ONLY
// Strictly scoped to target_type = 'TG' for this TG's assigned students.
router.get('/tg', requireAuth, requireRole('TG'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const fpId = req.user!.facultyProfileId;
    if (!fpId) {
      res.json({ queries: [] });
      return;
    }

    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const params: any[] = [fpId];
    let statusClause = '';
    if (statusFilter === 'OPEN' || statusFilter === 'RESOLVED') {
      params.push(statusFilter);
      statusClause = ` AND sq.status = $${params.length}`;
    }

    const { rows } = await db.query(
      `SELECT sq.id, sq.target_type, sq.topic, sq.message, sq.status,
              sq.reply_text, sq.replied_at, sq.created_at, sq.updated_at,
              st.id AS student_id, st.enrollment_number, st.full_name AS student_name,
              sec.name AS section_name, sem.semester_number,
              ru.full_name AS replied_by_name
         FROM support_queries sq
         JOIN students st ON st.id = sq.student_id AND st.status = 'ACTIVE'
         LEFT JOIN sections sec ON sec.id = st.section_id
         LEFT JOIN semesters sem ON sem.id = st.semester_id
         LEFT JOIN users ru ON ru.id = sq.replied_by
        WHERE sq.target_type = 'TG'
          AND (
            sq.assigned_faculty_id = $1
            OR EXISTS (SELECT 1 FROM tg_section_assignments tsa
                        WHERE tsa.tg_id = $1 AND tsa.section_id = st.section_id AND tsa.session_id = sq.session_id)
            OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                        WHERE tga.tg_id = $1 AND tga.student_id = st.id AND tga.session_id = sq.session_id)
          )
          ${statusClause}
        ORDER BY (sq.status = 'OPEN') DESC, sq.created_at DESC
        LIMIT 80`,
      params
    );

    res.json({ queries: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/tg/:id/reply', requireAuth, requireRole('TG'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id || '');
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid query ID.' });
      return;
    }

    const fpId = req.user!.facultyProfileId;
    if (!fpId) {
      res.status(403).json({ error: 'No TG profile linked to this account.' });
      return;
    }

    const parsed = replyQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reply.' });
      return;
    }

    const { rows: existing } = await db.query(
      `SELECT sq.id, sq.topic, st.user_id AS student_user_id
         FROM support_queries sq
         JOIN students st ON st.id = sq.student_id AND st.status = 'ACTIVE'
        WHERE sq.id = $1
          AND sq.target_type = 'TG'
          AND (
            sq.assigned_faculty_id = $2
            OR EXISTS (SELECT 1 FROM tg_section_assignments tsa
                        WHERE tsa.tg_id = $2 AND tsa.section_id = st.section_id AND tsa.session_id = sq.session_id)
            OR EXISTS (SELECT 1 FROM tg_student_assignments tga
                        WHERE tga.tg_id = $2 AND tga.student_id = st.id AND tga.session_id = sq.session_id)
          )
        LIMIT 1`,
      [id, fpId]
    );
    if (!existing[0]) {
      res.status(404).json({ error: 'TG query not found within your assigned students.' });
      return;
    }

    const { reply_text, status } = parsed.data;
    const { rows } = await db.query(
      `UPDATE support_queries
          SET reply_text = $1,
              status = $2,
              replied_by = $3,
              replied_at = now(),
              updated_at = now()
        WHERE id = $4
        RETURNING id, status, reply_text, replied_at`,
      [reply_text, status, req.user!.id, id]
    );

    await notifyUserSafe({
      userId: existing[0].student_user_id,
      title: `TG replied to your query (${existing[0].topic})`,
      message: reply_text.slice(0, 180),
      kind: status === 'RESOLVED' ? 'VERIFIED' : 'INFO',
      url: '/student/support',
    });

    res.json({ query: { ...rows[0], replied_by_name: req.user!.fullName } });
  } catch (err) {
    next(err);
  }
});

// ========================================================== FACULTY PANEL ONLY
// Strictly scoped to target_type = 'FACULTY' for this faculty's assigned subjects.
router.get('/faculty', requireAuth, requireRole('FACULTY'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const fpId = req.user!.facultyProfileId;
    if (!fpId) {
      res.json({ queries: [] });
      return;
    }

    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const params: any[] = [fpId];
    let statusClause = '';
    if (statusFilter === 'OPEN' || statusFilter === 'RESOLVED') {
      params.push(statusFilter);
      statusClause = ` AND sq.status = $${params.length}`;
    }

    const { rows } = await db.query(
      `SELECT sq.id, sq.target_type, sq.subject_id, sq.topic, sq.message, sq.status,
              sq.reply_text, sq.replied_at, sq.created_at, sq.updated_at,
              s.code AS subject_code, s.name AS subject_name,
              st.id AS student_id, st.enrollment_number, st.full_name AS student_name,
              sec.name AS section_name, sem.semester_number,
              ru.full_name AS replied_by_name
         FROM support_queries sq
         JOIN students st ON st.id = sq.student_id AND st.status = 'ACTIVE'
         LEFT JOIN subjects s ON s.id = sq.subject_id
         LEFT JOIN sections sec ON sec.id = st.section_id
         LEFT JOIN semesters sem ON sem.id = st.semester_id
         LEFT JOIN users ru ON ru.id = sq.replied_by
        WHERE sq.target_type = 'FACULTY'
          AND (
            sq.assigned_faculty_id = $1
            OR EXISTS (
              SELECT 1 FROM faculty_subject_assignments fsa
               WHERE fsa.faculty_id = $1
                 AND fsa.subject_id = sq.subject_id
                 AND fsa.section_id = st.section_id
            )
          )
          ${statusClause}
        ORDER BY (sq.status = 'OPEN') DESC, sq.created_at DESC
        LIMIT 80`,
      params
    );

    res.json({ queries: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/faculty/:id/reply', requireAuth, requireRole('FACULTY'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id || '');
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid query ID.' });
      return;
    }

    const fpId = req.user!.facultyProfileId;
    if (!fpId) {
      res.status(403).json({ error: 'No faculty profile linked to this account.' });
      return;
    }

    const parsed = replyQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reply.' });
      return;
    }

    const { rows: existing } = await db.query(
      `SELECT sq.id, sq.topic, s.code AS subject_code, st.user_id AS student_user_id
         FROM support_queries sq
         JOIN students st ON st.id = sq.student_id AND st.status = 'ACTIVE'
         LEFT JOIN subjects s ON s.id = sq.subject_id
        WHERE sq.id = $1
          AND sq.target_type = 'FACULTY'
          AND (
            sq.assigned_faculty_id = $2
            OR EXISTS (
              SELECT 1 FROM faculty_subject_assignments fsa
               WHERE fsa.faculty_id = $2
                 AND fsa.subject_id = sq.subject_id
                 AND fsa.section_id = st.section_id
            )
          )
        LIMIT 1`,
      [id, fpId]
    );
    if (!existing[0]) {
      res.status(404).json({ error: 'Subject query not found within your teaching scope.' });
      return;
    }

    const { reply_text, status } = parsed.data;
    const { rows } = await db.query(
      `UPDATE support_queries
          SET reply_text = $1,
              status = $2,
              replied_by = $3,
              replied_at = now(),
              updated_at = now()
        WHERE id = $4
        RETURNING id, status, reply_text, replied_at`,
      [reply_text, status, req.user!.id, id]
    );

    const subjLabel = existing[0].subject_code ? `${existing[0].subject_code} · ` : '';
    await notifyUserSafe({
      userId: existing[0].student_user_id,
      title: `Faculty replied (${subjLabel}${existing[0].topic})`,
      message: reply_text.slice(0, 180),
      kind: status === 'RESOLVED' ? 'VERIFIED' : 'INFO',
      url: '/student/support',
    });

    res.json({ query: { ...rows[0], replied_by_name: req.user!.fullName } });
  } catch (err) {
    next(err);
  }
});

export default router;

