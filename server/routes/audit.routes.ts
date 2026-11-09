/**
 * Audit & approval ledger viewer — Phase 9.
 *
 * HOD-only read access to the append-only audit trail and the workflow action
 * ledger. The tables themselves remain immutable: this module never writes.
 * Filters and pagination are parameterized; date filters accept YYYY-MM-DD.
 */
import { Router, Response, NextFunction } from 'express';
import db from '../db/db.js';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LEDGER_ACTIONS = new Set(['VERIFY', 'RETURN', 'FORWARD', 'APPROVE', 'REJECT', 'BLOCK', 'REOPEN', 'STALE_MARKED']);
const RECORD_TYPES = new Set(['SUBJECT', 'TG', 'HOD']);
const ACTOR_ROLES = new Set(['HOD', 'FACULTY', 'TG', 'STUDENT', 'SYSTEM']);

class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'HttpError';
  }
}

function fail(res: Response, err: unknown, next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  next(err);
}

interface WhereState {
  clauses: string[];
  params: any[];
  p(value: unknown): string;
}

function makeWhere(): WhereState {
  const clauses: string[] = [];
  const params: any[] = [];
  return {
    clauses,
    params,
    p(value: unknown): string {
      params.push(value);
      return `$${params.length}`;
    },
  };
}

function parsePagination(query: Record<string, unknown>): { page: number; limit: number; offset: number } {
  const pageRaw = query.page === undefined ? '1' : String(query.page);
  const limitRaw = query.limit === undefined ? '25' : String(query.limit);
  if (!/^\d+$/.test(pageRaw) || !/^\d+$/.test(limitRaw)) {
    throw new HttpError(400, 'page and limit must be positive integers.', 'INVALID_PAGINATION');
  }
  const page = Number(pageRaw);
  const limit = Number(limitRaw);
  if (page < 1 || limit < 1 || limit > 100) {
    throw new HttpError(400, 'page must be >= 1 and limit must be between 1 and 100.', 'INVALID_PAGINATION');
  }
  return { page, limit, offset: (page - 1) * limit };
}

function applyDateRange(state: WhereState, query: Record<string, unknown>, column: string): void {
  const from = String(query.from || '').trim();
  const to = String(query.to || '').trim();
  if (from) {
    if (!DATE_RE.test(from)) throw new HttpError(400, 'from must be YYYY-MM-DD.', 'INVALID_DATE');
    state.clauses.push(`${column} >= ${state.p(from)}::date`);
  }
  if (to) {
    if (!DATE_RE.test(to)) throw new HttpError(400, 'to must be YYYY-MM-DD.', 'INVALID_DATE');
    state.clauses.push(`${column} < (${state.p(to)}::date + interval '1 day')`);
  }
  if (from && to && from > to) {
    throw new HttpError(400, 'from must be on or before to.', 'INVALID_DATE_RANGE');
  }
}

function whereSql(state: WhereState): string {
  return state.clauses.length > 0 ? `WHERE ${state.clauses.join(' AND ')}` : '';
}

// ------------------------------------------------------------------ audit ---
router.get('/logs', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = req.query as Record<string, unknown>;
      const pagination = parsePagination(query);
      const state = makeWhere();

      const q = String(query.q || '').trim().toLowerCase();
      if (q) {
        const p = state.p(`%${q}%`);
        state.clauses.push(
          `(lower(a.action) LIKE ${p} OR lower(a.entity_type) LIKE ${p}
            OR lower(a.entity_id) LIKE ${p} OR lower(coalesce(a.reason, '')) LIKE ${p}
            OR lower(coalesce(u.full_name, '')) LIKE ${p} OR lower(coalesce(u.username, '')) LIKE ${p})`
        );
      }
      const action = String(query.action || '').trim().toUpperCase();
      if (action) state.clauses.push(`a.action = ${state.p(action)}`);
      const entityType = String(query.entityType || '').trim().toLowerCase();
      if (entityType) state.clauses.push(`lower(a.entity_type) = ${state.p(entityType)}`);
      const actorRole = String(query.actorRole || '').trim().toUpperCase();
      if (actorRole) state.clauses.push(`a.actor_role = ${state.p(actorRole)}`);

      applyDateRange(state, query, 'a.created_at');
      const where = whereSql(state);

      const [list, count, facets] = await Promise.all([
        db.query(
          `SELECT a.id, a.actor_id, a.actor_role, a.action, a.entity_type, a.entity_id,
                  a.reason, a.ip_address, a.import_ref, a.created_at,
                  (a.old_value IS NOT NULL OR a.new_value IS NOT NULL) AS has_changes,
                  u.full_name AS actor_name, u.username AS actor_username
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.actor_id
             ${where}
            ORDER BY a.created_at DESC, a.id DESC
            LIMIT ${state.p(pagination.limit)} OFFSET ${state.p(pagination.offset)}`,
          state.params
        ),
        db.query(
          `SELECT count(*)::int AS n
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.actor_id
             ${where}`,
          state.params.slice(0, state.params.length - 2)
        ),
        db.query(
          `SELECT 'action' AS kind, action AS value FROM audit_logs
           UNION
           SELECT 'entity_type', entity_type FROM audit_logs
           UNION
           SELECT 'actor_role', actor_role FROM audit_logs
           ORDER BY kind, value`
        ),
      ]);

      const total = Number(count.rows[0]?.n ?? 0);
      res.json({
        logs: list.rows,
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          total,
          pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
        },
        facets: facetMap(facets.rows as any[]),
      });
    } catch (err) { fail(res, err, next); }
  });

router.get('/logs/:id', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) throw new HttpError(400, 'Audit id must be a UUID.', 'INVALID_ID');
      const { rows } = await db.query(
        `SELECT a.id, a.actor_id, a.actor_role, a.action, a.entity_type, a.entity_id,
                a.old_value, a.new_value, a.reason, a.ip_address, a.import_ref, a.created_at,
                u.full_name AS actor_name, u.username AS actor_username
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_id
          WHERE a.id = $1`,
        [id]
      );
      if (!rows[0]) throw new HttpError(404, 'Audit entry not found.', 'NOT_FOUND');
      res.json({ log: rows[0] });
    } catch (err) { fail(res, err, next); }
  });

// -------------------------------------------------------- approval ledger ---
router.get('/approval-actions', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = req.query as Record<string, unknown>;
      const pagination = parsePagination(query);
      const state = makeWhere();

      const q = String(query.q || '').trim().toLowerCase();
      if (q) {
        const p = state.p(`%${q}%`);
        state.clauses.push(
          `(lower(coalesce(st.enrollment_number, '')) LIKE ${p}
            OR lower(coalesce(st.full_name, '')) LIKE ${p}
            OR lower(coalesce(u.full_name, '')) LIKE ${p}
            OR lower(coalesce(aa.reason, '')) LIKE ${p})`
        );
      }
      const studentId = String(query.studentId || '').trim();
      if (studentId) {
        if (!UUID_RE.test(studentId)) throw new HttpError(400, 'studentId must be a UUID.', 'INVALID_STUDENT');
        state.clauses.push(`aa.student_id = ${state.p(studentId)}`);
      }
      const action = String(query.action || '').trim().toUpperCase();
      if (action) {
        if (!LEDGER_ACTIONS.has(action)) throw new HttpError(400, 'Unknown approval action.', 'INVALID_ACTION');
        state.clauses.push(`aa.action = ${state.p(action)}`);
      }
      const recordType = String(query.recordType || '').trim().toUpperCase();
      if (recordType) {
        if (!RECORD_TYPES.has(recordType)) throw new HttpError(400, 'recordType must be SUBJECT, TG or HOD.', 'INVALID_RECORD_TYPE');
        state.clauses.push(`aa.record_type = ${state.p(recordType)}`);
      }
      const actorRole = String(query.actorRole || '').trim().toUpperCase();
      if (actorRole) {
        if (!ACTOR_ROLES.has(actorRole)) throw new HttpError(400, 'Unknown actor role.', 'INVALID_ROLE');
        state.clauses.push(`aa.actor_role = ${state.p(actorRole)}`);
      }

      applyDateRange(state, query, 'aa.created_at');
      const where = whereSql(state);

      const [list, count, facets] = await Promise.all([
        db.query(
          `SELECT aa.id, aa.actor_id, aa.actor_role, aa.action, aa.record_type, aa.record_id,
                  aa.student_id, aa.entry_stage, aa.exit_stage, aa.reason, aa.created_at,
                  u.full_name AS actor_name, u.username AS actor_username,
                  st.enrollment_number, st.full_name AS student_name
             FROM approval_actions aa
             LEFT JOIN users u ON u.id = aa.actor_id
             LEFT JOIN students st ON st.id = aa.student_id
             ${where}
            ORDER BY aa.created_at DESC, aa.id DESC
            LIMIT ${state.p(pagination.limit)} OFFSET ${state.p(pagination.offset)}`,
          state.params
        ),
        db.query(
          `SELECT count(*)::int AS n
             FROM approval_actions aa
             LEFT JOIN users u ON u.id = aa.actor_id
             LEFT JOIN students st ON st.id = aa.student_id
             ${where}`,
          state.params.slice(0, state.params.length - 2)
        ),
        db.query(
          `SELECT 'action' AS kind, action AS value FROM approval_actions
           UNION
           SELECT 'record_type', record_type FROM approval_actions
           UNION
           SELECT 'actor_role', actor_role FROM approval_actions
           ORDER BY kind, value`
        ),
      ]);

      const total = Number(count.rows[0]?.n ?? 0);
      res.json({
        actions: list.rows,
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          total,
          pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
        },
        facets: facetMap(facets.rows as any[]),
      });
    } catch (err) { fail(res, err, next); }
  });

function facetMap(rows: Array<{ kind: string; value: string }>): {
  actions: string[]; entity_types: string[]; record_types: string[]; actor_roles: string[];
} {
  const out = { actions: [] as string[], entity_types: [] as string[], record_types: [] as string[], actor_roles: [] as string[] };
  for (const row of rows) {
    if (!row.value) continue;
    if (row.kind === 'action') out.actions.push(row.value);
    else if (row.kind === 'entity_type') out.entity_types.push(row.value);
    else if (row.kind === 'record_type') out.record_types.push(row.value);
    else if (row.kind === 'actor_role') out.actor_roles.push(row.value);
  }
  return out;
}

export default router;
