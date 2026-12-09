/**
 * Department Notice Board routes (/api/notices).
 * Text-only announcements & event notices with safe clickable http(s) links.
 * - Staff (HOD / FACULTY / TG) can publish notices, pin/unpin, and delete own notices (HOD can manage any).
 * - Students can view notices relevant to their semester or department-wide.
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import { writeAudit } from '../services/auditService.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeSafeHttpUrl(raw: string | undefined | null): string | null {
  const val = String(raw ?? '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

const createNoticeSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(150, 'Title max 150 characters.'),
  body: z.string().trim().min(3, 'Notice message must be at least 3 characters.').max(2000, 'Notice message max 2000 characters.'),
  link_url: z.string().trim().max(500).optional().nullable(),
  link_label: z.string().trim().max(80).optional().nullable(),
  category: z.enum(['GENERAL', 'EVENT', 'DEADLINE', 'EXAM']).default('GENERAL'),
  target_semester: z.union([z.literal(5), z.literal(7), z.null()]).optional().default(null),
  is_pinned: z.boolean().optional().default(false),
  posted_role_hint: z.enum(['HOD', 'FACULTY', 'TG']).optional(),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const user = req.user!;
    const isStaff = user.roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG');
    const categoryFilter = String(req.query.category || '').trim().toUpperCase();
    const semQuery = Number(req.query.semester);

    let studentSem: number | null = null;
    if (!isStaff && user.studentId) {
      const { rows: semRows } = await db.query(
        `SELECT sem.semester_number
           FROM students st
           JOIN semesters sem ON sem.id = st.semester_id
          WHERE st.id = $1 LIMIT 1`,
        [user.studentId]
      );
      studentSem = semRows[0]?.semester_number ?? null;
    }

    const params: any[] = [];
    const where: string[] = [];

    if (!isStaff && studentSem) {
      params.push(studentSem);
      where.push(`(dn.target_semester IS NULL OR dn.target_semester = $${params.length})`);
    } else if (semQuery === 5 || semQuery === 7) {
      params.push(semQuery);
      where.push(`(dn.target_semester IS NULL OR dn.target_semester = $${params.length})`);
    }

    if (['GENERAL', 'EVENT', 'DEADLINE', 'EXAM'].includes(categoryFilter)) {
      params.push(categoryFilter);
      where.push(`dn.category = $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const { rows } = await db.query(
      `SELECT dn.id, dn.title, dn.body, dn.link_url, dn.link_label,
              dn.category, dn.target_semester, dn.is_pinned,
              dn.posted_by, dn.posted_by_role, dn.created_at,
              u.full_name AS posted_by_name
         FROM department_notices dn
         JOIN users u ON u.id = dn.posted_by
         ${whereSql}
        ORDER BY dn.is_pinned DESC, dn.created_at DESC
        LIMIT 60`,
      params
    );

    res.json({
      notices: rows,
      can_post: isStaff,
      student_semester: studentSem,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('HOD', 'FACULTY', 'TG'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = createNoticeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid notice payload.' });
      return;
    }

    const data = parsed.data;
    let safeLink: string | null = null;
    if (data.link_url && data.link_url.trim()) {
      safeLink = normalizeSafeHttpUrl(data.link_url);
      if (!safeLink) {
        res.status(400).json({ error: 'Link URL must start with https:// or http://' });
        return;
      }
    }

    const user = req.user!;
    const allowedStaffRoles = user.roles.filter((r): r is 'HOD' | 'FACULTY' | 'TG' =>
      r === 'HOD' || r === 'FACULTY' || r === 'TG'
    );
    const postedRole =
      data.posted_role_hint && allowedStaffRoles.includes(data.posted_role_hint)
        ? data.posted_role_hint
        : allowedStaffRoles[0];

    const linkLabel = safeLink ? (data.link_label?.trim() || 'Open Link') : null;

    const { rows } = await db.query(
      `INSERT INTO department_notices
         (title, body, link_url, link_label, category, target_semester, is_pinned, posted_by, posted_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, title, body, link_url, link_label, category, target_semester, is_pinned, posted_by, posted_by_role, created_at`,
      [
        data.title,
        data.body,
        safeLink,
        linkLabel,
        data.category,
        data.target_semester ?? null,
        Boolean(data.is_pinned),
        user.id,
        postedRole,
      ]
    );

    await writeAudit({
      actorId: user.id,
      actorRole: postedRole,
      action: 'NOTICE_CREATED',
      entityType: 'department_notice',
      entityId: rows[0].id,
      newValue: {
        title: data.title,
        category: data.category,
        target_semester: data.target_semester ?? 'ALL',
        has_link: Boolean(safeLink),
      },
      ipAddress: req.ip,
    });

    res.status(201).json({
      notice: {
        ...rows[0],
        posted_by_name: user.fullName,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/pin', requireAuth, requireRole('HOD', 'FACULTY', 'TG'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id || '');
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid notice ID.' });
      return;
    }

    const { rows: existing } = await db.query(
      `SELECT id, posted_by, is_pinned FROM department_notices WHERE id = $1 LIMIT 1`,
      [id]
    );
    if (!existing[0]) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }

    const user = req.user!;
    if (!user.roles.includes('HOD') && existing[0].posted_by !== user.id) {
      res.status(403).json({ error: 'Only the author or HOD can pin or unpin this notice.' });
      return;
    }

    const { rows } = await db.query(
      `UPDATE department_notices SET is_pinned = NOT is_pinned WHERE id = $1 RETURNING id, is_pinned`,
      [id]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireAuth, requireRole('HOD', 'FACULTY', 'TG'), async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id || '');
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid notice ID.' });
      return;
    }

    const { rows: existing } = await db.query(
      `SELECT id, title, posted_by FROM department_notices WHERE id = $1 LIMIT 1`,
      [id]
    );
    if (!existing[0]) {
      res.status(404).json({ error: 'Notice not found.' });
      return;
    }

    const user = req.user!;
    if (!user.roles.includes('HOD') && existing[0].posted_by !== user.id) {
      res.status(403).json({ error: 'Only the author or HOD can delete this notice.' });
      return;
    }

    await db.query(`DELETE FROM department_notices WHERE id = $1`, [id]);

    await writeAudit({
      actorId: user.id,
      actorRole: user.roles[0],
      action: 'NOTICE_DELETED',
      entityType: 'department_notice',
      entityId: id,
      oldValue: { title: existing[0].title },
      ipAddress: req.ip,
    });

    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

export default router;

