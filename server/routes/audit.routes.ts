import { Router } from 'express';
import db from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth, requireRole('HOD'));

// GET /api/audit
router.get('/', (req, res) => {
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const action = req.query.action as string;

  let query = 'SELECT * FROM audit_logs';
  const params: any[] = [];

  if (action) {
    query += ' WHERE action = ?';
    params.push(action);
  }

  query += ' ORDER BY id DESC LIMIT ?';
  params.push(limit);

  const logs = db.prepare(query).all(...params);
  res.json(logs);
});

export default router;
