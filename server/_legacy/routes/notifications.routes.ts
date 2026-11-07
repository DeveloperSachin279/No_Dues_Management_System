import { Router } from 'express';
import db from '../db/connection.js';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

// GET /api/notifications
router.get('/', (req: AuthenticatedRequest, res) => {
  const notifications = db.prepare(`
    SELECT * FROM notifications 
    WHERE user_id = ? 
    ORDER BY id DESC LIMIT 50
  `).all(req.user!.id);
  res.json(notifications);
});

// PUT /api/notifications/:id/read
router.put('/:id/read', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
    .run(id, req.user!.id);
  res.json({ message: 'Marked as read.' });
});

// PUT /api/notifications/read-all
router.put('/read-all', (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?')
    .run(req.user!.id);
  res.json({ message: 'All notifications marked as read.' });
});

export default router;
