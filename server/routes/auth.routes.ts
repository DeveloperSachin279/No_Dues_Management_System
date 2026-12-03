/**
 * Auth routes — Supabase PostgreSQL backed.
 * Endpoints:
 *   POST /login            → session token (username OR email + password)
 *   GET  /me               → identity + roles + profile snapshot
 *   POST /change-password  → required when must_change_password (verified current pwd)
 *   POST /forgot-password  → issues single-use reset token (delivery: dev-mode flag
 *                            until SMTP configured; documented limitation)
 *   POST /reset-password   → consumes reset token, sets new password
 *   POST /logout           → client discards token; audit row records the event
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import db from '../db/db.js';
import {
  AuthenticatedRequest, clearSessionCookie, invalidateIdentity, requireAuth, requireRole,
  resolveIdentity, revokeAllUserSessions, revokeToken, setSessionCookie, signFreshTokenFor,
} from '../middleware/auth.js';
import { writeAudit } from '../services/auditService.js';
import { log } from '../services/log.js';

const router = Router();

// Bounded per-account failed login tracker (memory-safe anti-brute-force lockout)
const MAX_LOCK_ENTRIES = 2000;
const LOCK_WINDOW_MS = 10 * 60_000;
const LOCK_DURATION_MS = 5 * 60_000;
const LOCK_THRESHOLD = 6;
const failedLoginTracker = new Map<string, { count: number; firstAt: number; lockedUntil: number }>();

function getAccountLockStatus(key: string): { locked: boolean; retryAfterSec?: number } {
  const rec = failedLoginTracker.get(key);
  if (!rec) return { locked: false };
  const now = Date.now();
  if (rec.lockedUntil > now) {
    return { locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.firstAt > LOCK_WINDOW_MS) {
    failedLoginTracker.delete(key);
  }
  return { locked: false };
}

function recordFailedLogin(key: string): boolean {
  const now = Date.now();
  const prev = failedLoginTracker.get(key);
  if (!prev || now - prev.firstAt > LOCK_WINDOW_MS) {
    if (!prev && failedLoginTracker.size >= MAX_LOCK_ENTRIES) {
      const oldest = failedLoginTracker.keys().next().value;
      if (oldest !== undefined) failedLoginTracker.delete(oldest);
    }
    failedLoginTracker.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return false;
  }
  prev.count += 1;
  if (prev.count >= LOCK_THRESHOLD) {
    prev.lockedUntil = now + LOCK_DURATION_MS;
    return true;
  }
  return false;
}

const loginSchema = z.object({
  identifier: z.string().min(1).max(200),  // username or email
  password: z.string().min(1).max(200),
});

const STRONG_PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,128}$/;

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().regex(
    STRONG_PASSWORD_RE,
    'Password must be 8+ chars with uppercase, lowercase, number, and special character.'
  ),
});

const changeUsernameSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newUsername: z.string().trim().toLowerCase().regex(
    /^[a-z0-9._-]{4,40}$/,
    'Username must be 4–40 chars (lowercase letters, numbers, dot, underscore, hyphen).'
  ),
});

const forgotSchema = z.object({
  identifier: z.string().min(1).max(200),
});

const resetSchema = z.object({
  token: z.string().min(10).max(200),
  newPassword: z.string().min(8).max(128),
});

async function findUserByIdentifier(identifier: string) {
  const ident = identifier.trim().toLowerCase();
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, password_hash, u.full_name, u.status, u.must_change_password,
            COALESCE(
              (SELECT json_agg(sub.name ORDER BY sub.is_primary DESC, sub.name)
                 FROM (SELECT DISTINCT ON (r2.name) r2.name, ur2.is_primary
                         FROM user_roles ur2
                         JOIN roles r2 ON r2.id = ur2.role_id
                        WHERE ur2.user_id = u.id
                        ORDER BY r2.name, ur2.is_primary DESC) sub),
              '[]'
            ) AS roles
       FROM users u
      WHERE lower(u.username) = $1 OR lower(u.email) = $1`,
    [ident]
  );
  return rows[0] || null;
}

function clientIp(req: { ip?: string; headers?: Record<string, unknown> }): string {
  const fwd = (req.headers?.['x-forwarded-for'] as string) || '';
  return fwd.split(',')[0] || (req.ip ?? '');
}

/**
 * Development-only reset-token delivery. Production never returns the raw
 * token in an API response, regardless of environment flags; configure a
 * transactional email sender before enabling self-service reset.
 */
export function shouldExposeResetToken(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.SERVE_STATIC !== '1';
}

// ------------------------------------------------------------------ login ---
router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }
    const { identifier, password } = parsed.data;
    const lockKey = identifier.trim().toLowerCase();
    const lock = getAccountLockStatus(lockKey);
    if (lock.locked) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${Math.max(1, Math.ceil((lock.retryAfterSec ?? 60) / 60))} minute(s).`,
      });
      return;
    }

    const user = await findUserByIdentifier(identifier);

    const fail = async (generic = true, reason = 'INVALID_CREDENTIALS') => {
      const justLocked = recordFailedLogin(lockKey);
      await writeAudit({
        actorId: user?.id ?? null,
        actorRole: 'ANONYMOUS',
        action: justLocked ? 'LOGIN_THROTTLED' : 'LOGIN_FAILED',
        entityType: 'user',
        entityId: user?.id ?? identifier,
        reason,
        ipAddress: clientIp(req),
      });
      if (justLocked) {
        res.status(429).json({
          error: 'Too many failed login attempts for this account. Locked for 5 minutes.',
        });
        return;
      }
      res.status(401).json({
        error: generic ? 'Invalid username or password.' : 'Please change your password first.',
      });
    };

    if (!user || user.status !== 'ACTIVE') {
      await fail();
      return;
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      await fail();
      return;
    }

    failedLoginTracker.delete(lockKey);
    await db.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
    await writeAudit({
      actorId: user.id,
      actorRole: (user.roles as string[])[0] ?? 'UNKNOWN',
      action: 'LOGIN',
      entityType: 'user',
      entityId: user.id,
      ipAddress: clientIp(req),
    });
    log.info('auth', 'login_ok', { userId: user.id });

    const validRoles = (user.roles as string[]).filter((r): r is
      'HOD' | 'FACULTY' | 'TG' | 'STUDENT' =>
      r === 'HOD' || r === 'FACULTY' || r === 'TG' || r === 'STUDENT');
    const token = signFreshTokenFor({
      id: user.id,
      username: user.username,
      email: user.email,
      fullName: user.full_name,
      roles: validRoles,
      mustChangePassword: user.must_change_password,
    });
    setSessionCookie(res, token, validRoles, req);
    const cookieMode = String(req.headers['x-auth-transport'] || '').toLowerCase() === 'cookie';

    res.json({
      ...(cookieMode ? {} : { token }),
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        roles: user.roles,
        mustChangePassword: user.must_change_password,
      },
    });
  } catch (err) {
    next(err);
  }
});

// -------------------------------------------------------------------- me ---
router.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await resolveIdentity(req.user!.id);
    if (!user) {
      res.status(401).json({ error: 'Account not available.' });
      return;
    }
    let profile: Record<string, unknown> = {};
    if (user.roles.includes('STUDENT') && user.studentId) {
      const { rows } = await db.query(
        `SELECT s.id AS student_id, s.enrollment_number, s.full_name, s.section_id, s.department_id, s.session_id, s.semester_id,
                sec.name AS section_name, sem.name AS semester_name, dp.name AS department_name, ac.session_name
           FROM students s
           LEFT JOIN sections sec ON sec.id = s.section_id
           LEFT JOIN semesters sem ON sem.id = s.semester_id
           LEFT JOIN departments dp ON dp.id = s.department_id
           LEFT JOIN academic_sessions ac ON ac.id = s.session_id
          WHERE s.id = $1`,
        [user.studentId]
      );
      profile = rows[0] ?? {};
    }
    if (user.roles.includes('FACULTY') || user.roles.includes('TG')) {
      const { rows } = await db.query(
        `SELECT fp.id AS faculty_profile_id, fp.employee_id, fp.designation, dp.name AS department_name
           FROM faculty_profiles fp
           LEFT JOIN departments dp ON dp.id = fp.department_id
          WHERE fp.id = $1`,
        [user.facultyProfileId]
      );
      profile = rows[0] ?? {};
    }
    res.json({ user: { ...req.user!, mustChangePassword: user.mustChangePassword }, profile });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------- change-password ---
router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Password must be 8+ chars with uppercase, lowercase, number, and special character.',
      });
      return;
    }
    const { currentPassword, newPassword } = parsed.data;
    if (currentPassword === newPassword) {
      res.status(400).json({ error: 'New password must be different from your current password.' });
      return;
    }

    const { rows } = await db.query(`SELECT password_hash FROM users WHERE id = $1`, [req.user!.id]);
    if (!rows[0]) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!ok) {
      await writeAudit({
        actorId: req.user!.id, actorRole: req.user!.roles[0], action: 'PASSWORD_CHANGE_FAILED',
        entityType: 'user', entityId: req.user!.id, reason: 'WRONG_CURRENT_PASSWORD', ipAddress: clientIp(req),
      });
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const hash = await bcrypt.hash(newPassword, 12);
    await db.query(
      `UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = now() WHERE id = $2`,
      [hash, req.user!.id]
    );
    revokeAllUserSessions(req.user!.id);
    await writeAudit({
      actorId: req.user!.id, actorRole: req.user!.roles[0], action: 'PASSWORD_CHANGED',
      entityType: 'user', entityId: req.user!.id, ipAddress: clientIp(req),
    });
    const freshToken = signFreshTokenFor({ ...req.user!, mustChangePassword: false });
    setSessionCookie(res, freshToken, req.user!.roles, req);
    const cookieMode = String(req.headers['x-auth-transport'] || '').toLowerCase() === 'cookie';
    res.json(cookieMode ? { ok: true } : { ok: true, token: freshToken });
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------- change-username ---
router.post(
  '/change-username',
  requireAuth,
  requireRole('HOD', 'FACULTY', 'TG'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = changeUsernameSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid username format.',
        });
        return;
      }
      const { currentPassword, newUsername } = parsed.data;
      if (newUsername === req.user!.username.toLowerCase()) {
        res.status(400).json({ error: 'New login ID must be different from your current username.' });
        return;
      }

      const { rows } = await db.query(`SELECT password_hash FROM users WHERE id = $1`, [req.user!.id]);
      if (!rows[0]) {
        res.status(401).json({ error: 'Account not found.' });
        return;
      }
      const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
      if (!ok) {
        await writeAudit({
          actorId: req.user!.id, actorRole: req.user!.roles[0], action: 'USERNAME_CHANGE_FAILED',
          entityType: 'user', entityId: req.user!.id, reason: 'WRONG_CURRENT_PASSWORD', ipAddress: clientIp(req),
        });
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }

      const conflict = await db.query(
        `SELECT id FROM users WHERE lower(username) = $1 AND id <> $2 LIMIT 1`,
        [newUsername, req.user!.id]
      );
      if (conflict.rows[0]) {
        res.status(409).json({ error: 'This login ID is already taken. Choose another one.' });
        return;
      }

      const previousUsername = req.user!.username;
      await db.query(
        `UPDATE users SET username = $1, updated_at = now() WHERE id = $2`,
        [newUsername, req.user!.id]
      );
      revokeAllUserSessions(req.user!.id);
      invalidateIdentity(req.user!.id);
      await writeAudit({
        actorId: req.user!.id,
        actorRole: req.user!.roles[0],
        action: 'USERNAME_CHANGED',
        entityType: 'user',
        entityId: req.user!.id,
        reason: `Changed from ${previousUsername} to ${newUsername}`,
        ipAddress: clientIp(req),
      });

      const updatedUser = { ...req.user!, username: newUsername };
      const freshToken = signFreshTokenFor(updatedUser);
      setSessionCookie(res, freshToken, req.user!.roles, req);
      const cookieMode = String(req.headers['x-auth-transport'] || '').toLowerCase() === 'cookie';
      res.json(cookieMode ? { ok: true, username: newUsername } : { ok: true, username: newUsername, token: freshToken });
    } catch (err) {
      next(err);
    }
  }
);

// ------------------------------------------------------- forgot-password ---
router.post('/forgot-password', async (req, res, next) => {
  try {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username or email is required.' });
      return;
    }
    const user = await findUserByIdentifier(parsed.data.identifier);
    // Always return 200 to prevent account enumeration.
    if (!user || user.status !== 'ACTIVE') {
      res.json({ ok: true });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    await db.query(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '30 minutes')`,
      [crypto.randomUUID(), user.id, hash]
    );
    await writeAudit({
      actorId: user.id, actorRole: 'SYSTEM', action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'user', entityId: user.id, ipAddress: clientIp(req),
    });

    // Delivery limitation: production never exposes the raw token. Configure
    // transactional email (or use the HOD admin reset flow) before go-live.
    if (shouldExposeResetToken()) {
      res.json({ ok: true, devResetToken: token, notice: 'DEV_MODE_TOKEN_DELIVERY (configure SMTP before production)' });
    } else {
      res.json({ ok: true });
    }
  } catch (err) {
    next(err);
  }
});

// -------------------------------------------------------- reset-password ---
router.post('/reset-password', async (req, res, next) => {
  try {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Token and a new password of at least 8 characters are required.' });
      return;
    }
    const { token, newPassword } = parsed.data;
    const hash = crypto.createHash('sha256').update(token).digest('hex');

    const { rows } = await db.query(
      `SELECT prt.id, prt.user_id, prt.used_at, prt.expires_at
         FROM password_reset_tokens prt
        WHERE prt.token_hash = $1
        ORDER BY prt.created_at DESC LIMIT 1`,
      [hash]
    );
    const resetRow = rows[0];
    if (!resetRow || resetRow.used_at || new Date(resetRow.expires_at) < new Date()) {
      res.status(400).json({ error: 'Reset link is invalid or has expired.' });
      return;
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 12);
    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = now() WHERE id = $2`,
        [newPasswordHash, resetRow.user_id]
      );
      await tx.query(
        `UPDATE password_reset_tokens SET used_at = now() WHERE id = $1`,
        [resetRow.id]
      );
    });
    revokeAllUserSessions(resetRow.user_id);
    await writeAudit({
      actorId: resetRow.user_id, actorRole: 'SYSTEM', action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'user', entityId: resetRow.user_id, ipAddress: clientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- logout ---
router.post('/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  revokeToken(req.tokenMeta?.jti, req.tokenMeta?.exp);
  clearSessionCookie(res, req);
  void writeAudit({
    actorId: req.user!.id, actorRole: req.user!.roles[0], action: 'LOGOUT',
    entityType: 'user', entityId: req.user!.id, ipAddress: clientIp(req),
  });
  res.json({ ok: true });
});

router.post('/logout-all', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  revokeAllUserSessions(req.user!.id);
  clearSessionCookie(res, req);
  void writeAudit({
    actorId: req.user!.id, actorRole: req.user!.roles[0], action: 'LOGOUT_ALL',
    entityType: 'user', entityId: req.user!.id, ipAddress: clientIp(req),
  });
  res.json({ ok: true });
});

export default router;
