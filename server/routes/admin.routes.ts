/**
 * Administration routes — Phase 11.
 *
 * HOD-only operational surface over the real database:
 *  - system overview (counts, migrations, settings, process health)
 *  - user directory, account status changes and one-time password resets
 *  - department-wide Excel import history
 *  - safe system settings (allow-listed, validated, audited)
 *  - notifications broadcast and read-notification retention
 *
 * Safety rules enforced here, never trusted from the client:
 *  - an HOD cannot deactivate their own account;
 *  - the last ACTIVE HOD cannot be deactivated;
 *  - the active academic session setting is read-only (activation is a
 *    dedicated migration/ops concern, not a free-text setting);
 *  - self password resets go through /api/auth/change-password, not this API;
 *  - read notifications are the only ones retention may delete.
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db from '../db/db.js';
import {
  AuthenticatedRequest, requireAuth, requireRole, revokeAllUserSessions,
} from '../middleware/auth.js';
import { writeAudit } from '../services/auditService.js';
import { getSecurityMetricsSnapshot } from '../services/securityMonitor.js';
import { getMinimumAttendancePct, invalidateAttendanceCriteriaCache } from '../services/eligibilityEngine.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ['HOD', 'FACULTY', 'TG', 'STUDENT'] as const;
const USER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
const IMPORT_SCOPES = ['FACULTY_SUBJECT', 'TG_OVERALL', 'HOD_STUDENTS', 'HOD_MASTER'] as const;
const IMPORT_STATUSES = [
  'PENDING', 'PARSING', 'AWAITING_MAPPING', 'AWAITING_CONFIRM',
  'PROCESSING', 'COMPLETED', 'FAILED', 'CONFLICT',
] as const;
const READ_ONLY_SETTINGS = new Set(['active_session_id']);
const EDITABLE_SETTINGS = new Set(['session', 'cohorts_active', 'tg_section_map', 'attendance_criteria']);

router.use(requireAuth, requireRole('HOD'));
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function parsePagination(
  query: Record<string, unknown>,
  defaultLimit = 25
): { page: number; limit: number; offset: number } | null {
  const pageRaw = query.page === undefined ? '1' : String(query.page);
  const limitRaw = query.limit === undefined ? String(defaultLimit) : String(query.limit);
  if (!/^\d+$/.test(pageRaw) || !/^\d+$/.test(limitRaw)) return null;
  const page = Number(pageRaw);
  const limit = Number(limitRaw);
  if (page < 1 || limit < 1 || limit > 100) return null;
  return { page, limit, offset: (page - 1) * limit };
}

function notFound(res: Response, message = 'Not found.'): void {
  res.status(404).json({ error: message, code: 'NOT_FOUND' });
}

function conflict(res: Response, message: string, code: string): void {
  res.status(409).json({ error: message, code });
}

function badRequest(res: Response, message: string, code: string): void {
  res.status(400).json({ error: message, code });
}

async function userRow(userId: string): Promise<any | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, u.full_name, u.status, u.must_change_password,
            u.last_login_at, u.created_at, u.updated_at,
            COALESCE((
              SELECT json_agg(r.name ORDER BY r.name)
                FROM user_roles ur JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id
            ), '[]'::json) AS roles,
            fp.employee_id, fp.designation,
            st.enrollment_number, st.full_name AS student_name,
            sec.name AS section_name
       FROM users u
       LEFT JOIN faculty_profiles fp ON fp.user_id = u.id
       LEFT JOIN students st ON st.user_id = u.id
       LEFT JOIN sections sec ON sec.id = st.section_id
      WHERE u.id = $1
      LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
}

// --------------------------------------------------------------- overview ---
router.get('/overview', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const dbStarted = Date.now();
    await db.query('SELECT 1');
    const dbLatencyMs = Date.now() - dbStarted;

    const sessionResult = await db.query(
      `SELECT id, session_name FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
    );
    const activeSessionId = sessionResult.rows[0]?.id ?? null;

    const [
      users, roleCounts, studentCount, subjectCount, facultyCount, sectionCount,
      imports, importStatus, notifications, auditCount, migrations, settings,
      hodStages, tgStages, minAttendancePct,
    ] = await Promise.all([
      db.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'ACTIVE')::int AS active,
                count(*) FILTER (WHERE status = 'INACTIVE')::int AS inactive
           FROM users`
      ),
      db.query(
        `SELECT r.name, count(DISTINCT ur.user_id)::int AS n
           FROM roles r
           LEFT JOIN user_roles ur ON ur.role_id = r.id
           LEFT JOIN users u ON u.id = ur.user_id AND u.status = 'ACTIVE'
          GROUP BY r.name
          ORDER BY r.name`
      ),
      db.query(
        `SELECT count(*)::int AS n FROM students s
          WHERE s.status = 'ACTIVE'
            AND ($1::uuid IS NULL OR s.session_id = $1)`,
        [activeSessionId]
      ),
      db.query(
        `SELECT count(*)::int AS n FROM subjects s
          WHERE s.status = 'ACTIVE'
            AND ($1::uuid IS NULL OR s.session_id = $1)`,
        [activeSessionId]
      ),
      db.query(`SELECT count(*)::int AS n FROM faculty_profiles WHERE status = 'ACTIVE'`),
      db.query(
        `SELECT count(*)::int AS n FROM sections
          WHERE is_active = TRUE
            AND ($1::uuid IS NULL OR session_id = $1)`,
        [activeSessionId]
      ),
      db.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS last_24h,
                max(created_at) AS last_at
           FROM excel_imports`
      ),
      db.query(`SELECT status, count(*)::int AS n FROM excel_imports GROUP BY status ORDER BY status`),
      db.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE is_read = FALSE)::int AS unread
           FROM notifications`
      ),
      db.query(`SELECT count(*)::int AS n FROM audit_logs`),
      db.query(`SELECT name, applied_at FROM _migrations ORDER BY name`),
      db.query(
        `SELECT s.key, s.value, s.updated_at, s.updated_by, u.full_name AS updated_by_name
           FROM system_settings s
           LEFT JOIN users u ON u.id = s.updated_by
          ORDER BY s.key`
      ),
      db.query(`SELECT hod_stage, count(*)::int AS n FROM hod_approvals GROUP BY hod_stage ORDER BY hod_stage`),
      db.query(`SELECT tg_stage, count(*)::int AS n FROM tg_clearances GROUP BY tg_stage ORDER BY tg_stage`),
      getMinimumAttendancePct(),
    ]);

    const roles: Record<string, number> = Object.fromEntries(ROLES.map((role) => [role, 0]));
    for (const row of roleCounts.rows) roles[String(row.name)] = Number(row.n);

    const importStatusCounts: Record<string, number> = Object.fromEntries(
      IMPORT_STATUSES.map((status) => [status, 0])
    );
    for (const row of importStatus.rows) importStatusCounts[String(row.status)] = Number(row.n);

    const asStageMap = (rows: any[], key: string) => {
      const out: Record<string, number> = {};
      for (const row of rows) out[String(row[key])] = Number(row.n);
      return out;
    };

    res.json({
      server: {
        status: 'ok',
        environment: process.env.NODE_ENV || 'development',
        node_version: process.version,
        uptime_seconds: Math.round(process.uptime()),
        memory_rss_mb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        time: new Date().toISOString(),
      },
      database: {
        ok: true,
        latency_ms: dbLatencyMs,
        migrations_applied: migrations.rows.length,
        migrations: migrations.rows,
      },
      session: sessionResult.rows[0] ?? null,
      counts: {
        users: {
          total: Number(users.rows[0]?.total ?? 0),
          active: Number(users.rows[0]?.active ?? 0),
          inactive: Number(users.rows[0]?.inactive ?? 0),
          by_role: roles,
        },
        students: Number(studentCount.rows[0]?.n ?? 0),
        subjects: Number(subjectCount.rows[0]?.n ?? 0),
        faculty: Number(facultyCount.rows[0]?.n ?? 0),
        sections: Number(sectionCount.rows[0]?.n ?? 0),
        notifications: {
          total: Number(notifications.rows[0]?.total ?? 0),
          unread: Number(notifications.rows[0]?.unread ?? 0),
        },
        audit_rows: Number(auditCount.rows[0]?.n ?? 0),
      },
      imports: {
        total: Number(imports.rows[0]?.total ?? 0),
        last_24h: Number(imports.rows[0]?.last_24h ?? 0),
        last_at: imports.rows[0]?.last_at ?? null,
        by_status: importStatusCounts,
      },
      workflow: {
        hod_stages: asStageMap(hodStages.rows, 'hod_stage'),
        tg_stages: asStageMap(tgStages.rows, 'tg_stage'),
      },
      security: getSecurityMetricsSnapshot(),
      criteria: { min_attendance_pct: minAttendancePct },
      settings: settings.rows,
      read_only_settings: Array.from(READ_ONLY_SETTINGS),
      editable_settings: Array.from(EDITABLE_SETTINGS),
    });
  } catch (err) { next(err); }
});

// ------------------------------------------------------------------ users ---
router.get('/users', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const pagination = parsePagination(req.query as Record<string, unknown>);
    if (!pagination) {
      badRequest(res, 'page must be >= 1 and limit must be between 1 and 100.', 'INVALID_PAGINATION');
      return;
    }

    const q = String(req.query.q ?? '').trim();
    const role = String(req.query.role ?? '').toUpperCase();
    const status = String(req.query.status ?? '').toUpperCase();
    if (role && !ROLES.includes(role as any)) {
      badRequest(res, `role must be one of ${ROLES.join(', ')}.`, 'INVALID_ROLE');
      return;
    }
    if (status && !USER_STATUSES.includes(status as any)) {
      badRequest(res, `status must be ACTIVE or INACTIVE.`, 'INVALID_STATUS');
      return;
    }

    const params: any[] = [];
    const clauses: string[] = ['1=1'];
    if (q) {
      params.push(`%${q}%`);
      clauses.push(`(u.username ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`);
    }
    if (status) {
      params.push(status);
      clauses.push(`u.status = $${params.length}`);
    }
    if (role) {
      params.push(role);
      clauses.push(`EXISTS (
        SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
         WHERE ur2.user_id = u.id AND r2.name = $${params.length}
      )`);
    }
    const where = clauses.join(' AND ');

    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;

    const [list, count, roleFacet, statusFacet] = await Promise.all([
      db.query(
        `SELECT u.id, u.username, u.email, u.full_name, u.status, u.must_change_password,
                u.last_login_at, u.created_at, u.updated_at,
                COALESCE((
                  SELECT json_agg(r.name ORDER BY r.name)
                    FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id
                ), '[]'::json) AS roles,
                fp.employee_id, fp.designation,
                st.enrollment_number, st.full_name AS student_name,
                sec.name AS section_name
           FROM users u
           LEFT JOIN faculty_profiles fp ON fp.user_id = u.id
           LEFT JOIN students st ON st.user_id = u.id
           LEFT JOIN sections sec ON sec.id = st.section_id
          WHERE ${where}
          ORDER BY u.created_at DESC, u.id DESC
          LIMIT $${limitParam} OFFSET $${offsetParam}`,
        [...params, pagination.limit, pagination.offset]
      ),
      db.query(`SELECT count(*)::int AS n FROM users u WHERE ${where}`, params),
      db.query(
        `SELECT r.name, count(DISTINCT ur.user_id)::int AS n
           FROM roles r
           LEFT JOIN user_roles ur ON ur.role_id = r.id
          GROUP BY r.name ORDER BY r.name`
      ),
      db.query(`SELECT status, count(*)::int AS n FROM users GROUP BY status ORDER BY status`),
    ]);

    const total = Number(count.rows[0]?.n ?? 0);
    const roleCounts: Record<string, number> = Object.fromEntries(ROLES.map((r) => [r, 0]));
    for (const row of roleFacet.rows) roleCounts[String(row.name)] = Number(row.n);
    const statusCounts: Record<string, number> = Object.fromEntries(USER_STATUSES.map((s) => [s, 0]));
    for (const row of statusFacet.rows) statusCounts[String(row.status)] = Number(row.n);

    res.json({
      users: list.rows,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
      facets: { roles: roleCounts, statuses: statusCounts },
      filters: { q, role, status },
    });
  } catch (err) { next(err); }
});

router.post('/users/:id/status', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) { badRequest(res, 'Invalid user id.', 'INVALID_ID'); return; }

    const parsed = z.object({
      status: z.enum(USER_STATUSES),
      reason: z.string().trim().max(500).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, 'status must be ACTIVE or INACTIVE and reason at most 500 characters.', 'INVALID_STATUS');
      return;
    }
    const { status, reason } = parsed.data;

    if (id === req.user!.id) {
      conflict(res, 'You cannot change your own account status. Ask another HOD to do it.', 'CANNOT_CHANGE_SELF_STATUS');
      return;
    }

    const target = await userRow(id);
    if (!target) { notFound(res, 'User not found.'); return; }

    if (target.status === status) {
      res.json({ user: target, changed: false });
      return;
    }

    const isHod = Array.isArray(target.roles) && target.roles.includes('HOD');
    if (status === 'INACTIVE' && isHod) {
      const { rows } = await db.query(
        `SELECT count(DISTINCT u.id)::int AS n
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
          WHERE r.name = 'HOD' AND u.status = 'ACTIVE' AND u.id <> $1`,
        [id]
      );
      if (Number(rows[0]?.n ?? 0) === 0) {
        conflict(res, 'The last active HOD cannot be deactivated.', 'LAST_ACTIVE_HOD');
        return;
      }
    }

    await db.query(`UPDATE users SET status = $1, updated_at = now() WHERE id = $2`, [status, id]);
    revokeAllUserSessions(id);
    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'ADMIN_USER_STATUS_CHANGED',
      entityType: 'user',
      entityId: id,
      oldValue: { status: target.status },
      newValue: { status },
      reason: reason || `Account ${status.toLowerCase()} by HOD`,
      ipAddress: req.ip,
    });

    res.json({ user: await userRow(id), changed: true });
  } catch (err) { next(err); }
});

router.post('/users/:id/reset-password', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) { badRequest(res, 'Invalid user id.', 'INVALID_ID'); return; }
    if (id === req.user!.id) {
      conflict(res, 'Use the change-password flow for your own account.', 'CANNOT_RESET_SELF');
      return;
    }

    const target = await userRow(id);
    if (!target) { notFound(res, 'User not found.'); return; }
    if (target.status !== 'ACTIVE') {
      conflict(res, 'Only an ACTIVE account can receive a temporary password.', 'USER_INACTIVE');
      return;
    }

    const temporaryPassword = `Nd-${crypto.randomBytes(9).toString('base64url')}`;
    const hash = await bcrypt.hash(temporaryPassword, 10);

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE users
            SET password_hash = $1, must_change_password = TRUE, updated_at = now()
          WHERE id = $2`,
        [hash, id]
      );
      // Any outstanding self-service reset link becomes invalid.
      await tx.query(
        `UPDATE password_reset_tokens SET used_at = now()
          WHERE user_id = $1 AND used_at IS NULL`,
        [id]
      );
    });
    revokeAllUserSessions(id);

    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'ADMIN_PASSWORD_RESET',
      entityType: 'user',
      entityId: id,
      oldValue: { must_change_password: target.must_change_password },
      newValue: { must_change_password: true },
      reason: 'One-time temporary password issued by HOD',
      ipAddress: req.ip,
    });

    res.json({
      user: await userRow(id),
      temporary_password: temporaryPassword,
      must_change_password: true,
      notice: 'This password is shown once. The user must change it before any other action.',
    });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------- imports ---
router.get('/imports', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const pagination = parsePagination(req.query as Record<string, unknown>);
    if (!pagination) {
      badRequest(res, 'page must be >= 1 and limit must be between 1 and 100.', 'INVALID_PAGINATION');
      return;
    }

    const q = String(req.query.q ?? '').trim();
    const scope = String(req.query.scope ?? '').toUpperCase();
    const status = String(req.query.status ?? '').toUpperCase();
    if (scope && !IMPORT_SCOPES.includes(scope as any)) {
      badRequest(res, `scope must be one of ${IMPORT_SCOPES.join(', ')}.`, 'INVALID_SCOPE');
      return;
    }
    if (status && !IMPORT_STATUSES.includes(status as any)) {
      badRequest(res, `status must be one of ${IMPORT_STATUSES.join(', ')}.`, 'INVALID_STATUS');
      return;
    }

    const params: any[] = [];
    const clauses: string[] = ['1=1'];
    if (q) {
      params.push(`%${q}%`);
      clauses.push(`(i.original_filename ILIKE $${params.length}
        OR u.full_name ILIKE $${params.length}
        OR u.username ILIKE $${params.length})`);
    }
    if (scope) { params.push(scope); clauses.push(`i.scope = $${params.length}`); }
    if (status) { params.push(status); clauses.push(`i.status = $${params.length}`); }
    const where = clauses.join(' AND ');
    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;

    const [list, count, scopeFacet, statusFacet] = await Promise.all([
      db.query(
        `SELECT i.id, i.scope, i.status, i.original_filename,
                i.subject_id, s.code AS subject_code, s.name AS subject_name,
                i.section_id, sec.name AS section_name,
                i.tg_id, i.uploaded_by, u.full_name AS actor_name, u.username AS actor_username,
                i.rows_total, i.rows_new, i.rows_changed, i.rows_unchanged,
                i.rows_invalid, i.rows_conflict, i.sheets_count,
                i.created_at, i.completed_at,
                (SELECT count(*)::int FROM excel_import_changes c WHERE c.import_id = i.id) AS change_rows
           FROM excel_imports i
           LEFT JOIN users u ON u.id = i.uploaded_by
           LEFT JOIN subjects s ON s.id = i.subject_id
           LEFT JOIN sections sec ON sec.id = i.section_id
          WHERE ${where}
          ORDER BY i.created_at DESC, i.id DESC
          LIMIT $${limitParam} OFFSET $${offsetParam}`,
        [...params, pagination.limit, pagination.offset]
      ),
      db.query(
        `SELECT count(*)::int AS n
           FROM excel_imports i
           LEFT JOIN users u ON u.id = i.uploaded_by
          WHERE ${where}`,
        params
      ),
      db.query(`SELECT scope, count(*)::int AS n FROM excel_imports GROUP BY scope ORDER BY scope`),
      db.query(`SELECT status, count(*)::int AS n FROM excel_imports GROUP BY status ORDER BY status`),
    ]);

    const total = Number(count.rows[0]?.n ?? 0);
    const scopeCounts: Record<string, number> = Object.fromEntries(IMPORT_SCOPES.map((s) => [s, 0]));
    for (const row of scopeFacet.rows) scopeCounts[String(row.scope)] = Number(row.n);
    const statusCounts: Record<string, number> = Object.fromEntries(IMPORT_STATUSES.map((s) => [s, 0]));
    for (const row of statusFacet.rows) statusCounts[String(row.status)] = Number(row.n);

    res.json({
      imports: list.rows,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
      facets: { scopes: scopeCounts, statuses: statusCounts },
      filters: { q, scope, status },
    });
  } catch (err) { next(err); }
});

// --------------------------------------------------------------- settings ---
const SETTING_SCHEMAS: Record<string, z.ZodTypeAny> = {
  session: z.object({
    current: z.string().min(1).max(50),
    previous: z.string().min(1).max(50).optional(),
  }).strict(),
  cohorts_active: z.array(z.record(z.string(), z.unknown())).max(50),
  tg_section_map: z.record(z.string().min(1).max(40), z.string().min(1).max(40)),
  attendance_criteria: z.object({
    min_attendance_pct: z.number().min(0).max(100),
    rule_label: z.string().max(80).optional(),
  }).strict(),
};

async function loadCriteriaSnapshot() {
  const [minAttPct, policyRows, settingRows] = await Promise.all([
    getMinimumAttendancePct(),
    db.query(
      `SELECT p.name AS policy_name, pv.version, pv.min_attendance_pct, pv.min_mst_marks,
              pv.max_mst_marks, pv.mst_calc_method, pv.required_assignments, pv.assignment_completion_pct
         FROM eligibility_policy_versions pv
         JOIN eligibility_policies p ON p.id = pv.policy_id
        WHERE pv.is_active = TRUE
        ORDER BY pv.version DESC
        LIMIT 1`
    ),
    db.query(
      `SELECT s.updated_at, u.full_name AS updated_by_name
         FROM system_settings s
         LEFT JOIN users u ON u.id = s.updated_by
        WHERE s.key = 'attendance_criteria'
        LIMIT 1`
    ),
  ]);
  const pol = policyRows.rows[0] ?? null;
  const setMeta = settingRows.rows[0] ?? null;
  return {
    min_attendance_pct: minAttPct,
    rule_label: `${minAttPct}% & above`,
    policy_name: pol?.policy_name ?? 'Department Clearance Policy',
    min_mst_marks: pol ? Number(pol.min_mst_marks) : 7,
    max_mst_marks: pol ? Number(pol.max_mst_marks) : 20,
    required_assignments: pol ? Number(pol.required_assignments) : 5,
    assignment_completion_pct: pol ? Number(pol.assignment_completion_pct) : 100,
    updated_at: setMeta?.updated_at ?? null,
    updated_by_name: setMeta?.updated_by_name ?? null,
  };
}

router.get('/criteria', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    res.json({ criteria: await loadCriteriaSnapshot() });
  } catch (err) { next(err); }
});

router.patch('/criteria', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = z.object({
      min_attendance_pct: z.number().min(0, 'Minimum attendance must be between 0% and 100%.').max(100, 'Minimum attendance must be between 0% and 100%.'),
    }).safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, parsed.error.issues[0]?.message || 'min_attendance_pct must be between 0 and 100.', 'INVALID_CRITERIA');
      return;
    }

    const minAttPct = Math.round(parsed.data.min_attendance_pct * 100) / 100;
    const ruleLabel = `${minAttPct}% & above`;
    const prevMinAtt = await getMinimumAttendancePct();
    const settingValue = JSON.stringify({ min_attendance_pct: minAttPct, rule_label: ruleLabel });

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE eligibility_policy_versions SET min_attendance_pct = $1 WHERE is_active = TRUE`,
        [minAttPct]
      );
      await tx.query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at)
         VALUES ('attendance_criteria', $1::jsonb, $2, now())
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [settingValue, req.user!.id]
      );
    });

    invalidateAttendanceCriteriaCache();

    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'ADMIN_CRITERIA_UPDATED',
      entityType: 'system_setting',
      entityId: 'attendance_criteria',
      oldValue: { min_attendance_pct: prevMinAtt },
      newValue: { min_attendance_pct: minAttPct, rule_label: ruleLabel },
      reason: `Minimum attendance criteria updated to ${ruleLabel} by HOD`,
      ipAddress: req.ip,
    });

    res.json({ criteria: await loadCriteriaSnapshot() });
  } catch (err) { next(err); }
});

router.get('/settings', async (_req: AuthenticatedRequest, res: Response, next) => {
  try {
    const { rows } = await db.query(
      `SELECT s.key, s.value, s.updated_at, s.updated_by, u.full_name AS updated_by_name
         FROM system_settings s
         LEFT JOIN users u ON u.id = s.updated_by
        ORDER BY s.key`
    );
    res.json({
      settings: rows,
      editable: Array.from(EDITABLE_SETTINGS),
      read_only: Array.from(READ_ONLY_SETTINGS),
    });
  } catch (err) { next(err); }
});

router.patch('/settings/:key', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const key = String(req.params.key);
    if (READ_ONLY_SETTINGS.has(key)) {
      conflict(res, `The '${key}' setting is read-only; session activation is an ops migration.`, 'SETTING_READ_ONLY');
      return;
    }
    if (!EDITABLE_SETTINGS.has(key)) { notFound(res, 'Setting not found.'); return; }

    const parsedBody = z.object({ value: z.unknown() }).safeParse(req.body);
    if (!parsedBody.success || parsedBody.data.value === undefined) {
      badRequest(res, 'A JSON value is required.', 'INVALID_VALUE');
      return;
    }
    const schema = SETTING_SCHEMAS[key];
    const parsedValue = schema.safeParse(parsedBody.data.value);
    if (!parsedValue.success) {
      badRequest(res, `Invalid value for setting '${key}'.`, 'INVALID_VALUE');
      return;
    }
    const serialized = JSON.stringify(parsedValue.data);
    if (serialized.length > 20_000) {
      badRequest(res, 'Setting value must be 20,000 characters or fewer.', 'VALUE_TOO_LARGE');
      return;
    }

    const { rows: beforeRows } = await db.query(
      `SELECT key, value FROM system_settings WHERE key = $1`,
      [key]
    );
    if (!beforeRows[0]) { notFound(res, 'Setting not found.'); return; }

    const { rows } = await db.query(
      `UPDATE system_settings
          SET value = $1::jsonb, updated_by = $2, updated_at = now()
        WHERE key = $3
        RETURNING key, value, updated_at, updated_by`,
      [serialized, req.user!.id, key]
    );

    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'ADMIN_SETTING_UPDATED',
      entityType: 'system_setting',
      entityId: key,
      oldValue: beforeRows[0].value,
      newValue: parsedValue.data,
      reason: `Setting '${key}' updated by HOD`,
      ipAddress: req.ip,
    });

    const row = rows[0];
    if (key === 'attendance_criteria') invalidateAttendanceCriteriaCache();
    const { rows: actor } = await db.query(`SELECT full_name FROM users WHERE id = $1`, [req.user!.id]);
    res.json({ setting: { ...row, updated_by_name: actor[0]?.full_name ?? null } });
  } catch (err) { next(err); }
});

// -------------------------------------------------------------- broadcast ---
router.post('/broadcast', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = z.object({
      title: z.string().trim().min(1).max(120),
      message: z.string().trim().min(1).max(1000),
      roles: z.array(z.enum(ROLES)).min(1).max(4),
    }).safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, 'title (1–120), message (1–1000) and at least one role are required.', 'INVALID_BROADCAST');
      return;
    }
    const { title, message } = parsed.data;
    const roles = Array.from(new Set(parsed.data.roles));

    const { rows } = await db.query(
      `SELECT DISTINCT u.id
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
        WHERE u.status = 'ACTIVE' AND r.name = ANY($1::text[]) AND u.id <> $2
        ORDER BY u.id`,
      [roles, req.user!.id]
    );
    const recipients = rows.map((row) => String(row.id));
    if (recipients.length === 0) {
      res.json({ recipients: 0, roles, title });
      return;
    }

    const entityRef = JSON.stringify({ entity: 'BROADCAST', url: '/notifications' });
    const values: any[] = [];
    const placeholders = recipients.map((userId, index) => {
      const base = index * 4;
      values.push(userId, title, message, entityRef);
      return `($${base + 1}, $${base + 2}, $${base + 3}, 'INFO', $${base + 4}::jsonb, now())`;
    });

    await db.query(
      `INSERT INTO notifications (user_id, title, message, kind, entity_ref, created_at)
       VALUES ${placeholders.join(', ')}`,
      values
    );

    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'NOTIFICATION_BROADCAST',
      entityType: 'notifications',
      entityId: crypto.randomUUID(),
      newValue: { title, roles, recipients: recipients.length },
      reason: `Broadcast to ${roles.join(', ')}`,
      ipAddress: req.ip,
    });

    res.json({ recipients: recipients.length, roles, title });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------- retention ---
router.post('/notifications/purge', async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    const parsed = z.object({
      olderThanDays: z.number().int().min(1).max(3650),
    }).safeParse(req.body);
    if (!parsed.success) {
      badRequest(res, 'olderThanDays must be an integer between 1 and 3650.', 'INVALID_RETENTION');
      return;
    }
    const days = parsed.data.olderThanDays;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const { rowCount } = await db.query(
      `DELETE FROM notifications WHERE is_read = TRUE AND created_at < $1`,
      [cutoff]
    );
    const { rows: retained } = await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE is_read = FALSE AND created_at < $1`,
      [cutoff]
    );

    await writeAudit({
      actorId: req.user!.id,
      actorRole: 'HOD',
      action: 'NOTIFICATIONS_PURGED',
      entityType: 'notifications',
      entityId: cutoff,
      newValue: { deleted: rowCount, older_than_days: days, retained_unread: Number(retained[0]?.n ?? 0) },
      reason: `Read notifications older than ${days} day(s) deleted`,
      ipAddress: req.ip,
    });

    res.json({
      deleted: rowCount,
      older_than_days: days,
      cutoff,
      retained_unread: Number(retained[0]?.n ?? 0),
      policy: 'Only read notifications are purged; unread rows are always retained.',
    });
  } catch (err) { next(err); }
});

export default router;
