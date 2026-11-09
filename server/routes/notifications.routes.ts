/**
 * Notification inbox — Phase 10.
 *
 * Every authenticated role may read only their own notifications. Recipients are
 * resolved server-side when workflow events occur; the browser can never choose
 * a user id. Marking read is always scoped by `user_id` in the UPDATE, so an id
 * from another user returns 404 rather than leaking existence.
 */
import { Router, Response } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function parsePagination(query: Record<string, unknown>): { page: number; limit: number; offset: number } | null {
  const pageRaw = query.page === undefined ? '1' : String(query.page);
  const limitRaw = query.limit === undefined ? '20' : String(query.limit);
  if (!/^\d+$/.test(pageRaw) || !/^\d+$/.test(limitRaw)) return null;
  const page = Number(pageRaw);
  const limit = Number(limitRaw);
  if (page < 1 || limit < 1 || limit > 50) return null;
  return { page, limit, offset: (page - 1) * limit };
}

function parseUnread(query: Record<string, unknown>): boolean | null {
  const raw = String(query.unread ?? '').toLowerCase();
  if (raw === '' || raw === 'false' || raw === '0') return false;
  if (raw === 'true' || raw === '1') return true;
  return null;
}

async function unreadCount(userId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
    [userId]
  );
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------- list -------
router.get('/', requireAuth,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const pagination = parsePagination(req.query as Record<string, unknown>);
      if (!pagination) {
        res.status(400).json({
          error: 'page must be >= 1 and limit must be between 1 and 50.',
          code: 'INVALID_PAGINATION',
        });
        return;
      }
      const unreadOnly = parseUnread(req.query as Record<string, unknown>);
      if (unreadOnly === null) {
        res.status(400).json({ error: 'unread must be true or false.', code: 'INVALID_FILTER' });
        return;
      }

      const userFilter = unreadOnly ? 'AND is_read = FALSE' : '';
      const [list, count, unread] = await Promise.all([
        db.query(
          `SELECT id, title, message, kind, entity_ref, is_read, created_at
             FROM notifications
            WHERE user_id = $1 ${userFilter}
            ORDER BY created_at DESC, id DESC
            LIMIT $2 OFFSET $3`,
          [req.user!.id, pagination.limit, pagination.offset]
        ),
        db.query(
          `SELECT count(*)::int AS n
             FROM notifications
            WHERE user_id = $1 ${userFilter}`,
          [req.user!.id]
        ),
        unreadCount(req.user!.id),
      ]);

      const total = Number(count.rows[0]?.n ?? 0);
      res.json({
        notifications: list.rows,
        unread_count: unread,
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          total,
          pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
        },
      });
    } catch (err) { next(err); }
  });

// --------------------------------------------------------- unread count ------
router.get('/unread-count', requireAuth,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      res.json({ unread_count: await unreadCount(req.user!.id) });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------- mark one ------
router.post('/:id/read', requireAuth,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        res.status(400).json({ error: 'Notification id must be a UUID.', code: 'INVALID_ID' });
        return;
      }

      const { rows } = await db.query(
        `UPDATE notifications
            SET is_read = TRUE
          WHERE id = $1 AND user_id = $2
          RETURNING id, title, message, kind, entity_ref, is_read, created_at`,
        [id, req.user!.id]
      );
      if (!rows[0]) {
        res.status(404).json({ error: 'Notification not found.', code: 'NOT_FOUND' });
        return;
      }
      res.json({ notification: rows[0], unread_count: await unreadCount(req.user!.id) });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------- mark all ------
router.post('/read-all', requireAuth,
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const { rowCount } = await db.query(
        `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE`,
        [req.user!.id]
      );
      res.json({ updated: rowCount, unread_count: 0 });
    } catch (err) { next(err); }
  });

export default router;
