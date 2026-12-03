/**
 * Authentication & authorization middleware (Phase 2 rewrite, Postgres-backed).
 *
 * Security model:
 *  - Bearer JWT; signature verified per request.
 *  - roles[] and account status re-fetched from DB per request (60s identity
 *    cache) — the token never carries authority, so role revocation is fast.
 *  - Fine-grained resource checks (faculty↔subject, TG↔student, student self)
 *    are explicit guard functions, never token-encoded assumptions.
 *  - Forced password rotation (must_change_password) blocks ALL routes except
 *    the change-password endpoint itself.
 */
import jwt, { JwtPayload } from 'jsonwebtoken';
import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import db from '../db/db.js';
import { requireEnv } from '../config/env.js';

export const JWT_SECRET = requireEnv('JWT_SECRET');
export const STAFF_JWT_TTL_SECONDS = 12 * 60 * 60;   // 12 hours for HOD / Faculty / TG
export const STUDENT_JWT_TTL_SECONDS = 24 * 60 * 60; // 24 hours for Students
export const JWT_TTL_SECONDS = STUDENT_JWT_TTL_SECONDS;
export const SESSION_COOKIE_NAME = 'ndms_session';

function readCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function extractSessionToken(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  return readCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

export function setSessionCookie(res: Response, token: string, roles: RoleName[], req: Request): void {
  const isStaff = roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG');
  const maxAge = isStaff ? STAFF_JWT_TTL_SECONDS : STUDENT_JWT_TTL_SECONDS;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (isHttpsRequest(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export type RoleName = 'HOD' | 'FACULTY' | 'TG' | 'STUDENT';

export interface RequestContextUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: RoleName[];
  facultyProfileId?: string;
  studentId?: string;
  departmentId?: string;
  sectionId?: string;
  mustChangePassword: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: RequestContextUser;
  tokenMeta?: { jti?: string; iat?: number; exp?: number };
}

/**
 * Memory-bounded TTL map: caps RAM growth and sweeps expired entries automatically.
 */
class BoundedTtlMap<K, V> {
  private readonly store = new Map<K, { value: V; exp: number }>();
  constructor(private readonly maxSize: number) {}

  get(key: K): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.exp <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for basic LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, ttlMs: number): void {
    if (this.store.has(key)) this.store.delete(key);
    else if (this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, exp: Date.now() + Math.max(1000, ttlMs) });
  }

  delete(key: K): void {
    this.store.delete(key);
  }

  prune(): void {
    const now = Date.now();
    for (const [k, v] of this.store.entries()) {
      if (v.exp <= now) this.store.delete(k);
    }
  }
}

const IDENTITY_TTL_MS = 60_000;
const identityCache = new BoundedTtlMap<string, RequestContextUser>(1000);
const revokedJtis = new BoundedTtlMap<string, true>(5000);
const userRevokedBeforeSec = new BoundedTtlMap<string, number>(1000);

const cachePruneTimer = setInterval(() => {
  identityCache.prune();
  revokedJtis.prune();
  userRevokedBeforeSec.prune();
}, 5 * 60_000);
cachePruneTimer.unref();

export function revokeToken(jti: string | undefined, expSec?: number): void {
  if (!jti) return;
  const remainingMs = expSec ? Math.max(60_000, expSec * 1000 - Date.now()) : STUDENT_JWT_TTL_SECONDS * 1000;
  revokedJtis.set(jti, true, remainingMs);
}

export function revokeAllUserSessions(userId: string): void {
  userRevokedBeforeSec.set(userId, Math.floor(Date.now() / 1000), STUDENT_JWT_TTL_SECONDS * 1000);
  identityCache.delete(userId);
}

export function signToken(user: RequestContextUser): string {
  const isStaff = user.roles.some((r) => r === 'HOD' || r === 'FACULTY' || r === 'TG');
  const ttlSeconds = isStaff ? STAFF_JWT_TTL_SECONDS : STUDENT_JWT_TTL_SECONDS;
  const nowSec = Math.floor(Date.now() / 1000);
  const cutoff = userRevokedBeforeSec.get(user.id);
  const iat = cutoff !== undefined && nowSec <= cutoff ? cutoff + 1 : nowSec;
  return jwt.sign(
    { sub: user.id, username: user.username, roles: user.roles, jti: crypto.randomUUID(), iat, ver: 1 },
    JWT_SECRET,
    { expiresIn: ttlSeconds }
  );
}

/** Token signing remains authority-free; identity refreshes from DB on use. */
export function signFreshTokenFor(user: RequestContextUser): string {
  return signToken(user);
}

async function loadRequestUser(userId: string): Promise<RequestContextUser | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, u.full_name, u.status, u.must_change_password,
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
      WHERE u.id = $1`,
    [userId]
  );
  const row = rows[0];
  if (!row || row.status !== 'ACTIVE') return null;

  const user: RequestContextUser = {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    roles: ((row.roles as string[]) || [])
      .filter((r): r is RoleName => r === 'HOD' || r === 'FACULTY' || r === 'TG' || r === 'STUDENT'),
    mustChangePassword: row.must_change_password,
  };

  if (user.roles.includes('FACULTY') || user.roles.includes('TG')) {
    const { rows: fp } = await db.query(
      `SELECT id, department_id FROM faculty_profiles WHERE user_id = $1 AND status='ACTIVE' LIMIT 1`,
      [userId]
    );
    if (fp[0]) {
      user.facultyProfileId = fp[0].id;
      user.departmentId = fp[0].department_id;
    }
  }
  if (user.roles.includes('STUDENT')) {
    const { rows: sp } = await db.query(
      `SELECT id, section_id, department_id FROM students WHERE user_id = $1 AND status='ACTIVE' LIMIT 1`,
      [userId]
    );
    if (sp[0]) {
      user.studentId = sp[0].id;
      user.sectionId = sp[0].section_id;
      user.departmentId = sp[0].department_id;
    }
  }
  return user;
}

export async function resolveIdentity(userId: string): Promise<RequestContextUser | null> {
  const cached = identityCache.get(userId);
  if (cached) return cached;
  const user = await loadRequestUser(userId);
  if (user) identityCache.set(userId, user, IDENTITY_TTL_MS);
  else identityCache.delete(userId);
  return user;
}

export function invalidateIdentity(userId: string): void {
  identityCache.delete(userId);
}

const FORCE_CHANGE_EXEMPT = (req: AuthenticatedRequest): boolean => {
  // Only change-password and logout may run during forced rotation.
  return req.originalUrl === '/api/auth/change-password' || req.originalUrl === '/api/auth/logout';
};

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = extractSessionToken(req);
    if (!rawToken) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    let payload: JwtPayload;
    try {
      payload = jwt.verify(rawToken, JWT_SECRET, { algorithms: ['HS256'] }) as JwtPayload;
    } catch {
      res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
      return;
    }

    const userId = String(payload.sub || '');
    if (!userId) {
      res.status(401).json({ error: 'Invalid session token.' });
      return;
    }

    if (payload.jti && revokedJtis.get(String(payload.jti))) {
      res.status(401).json({ error: 'Session has been logged out. Please log in again.' });
      return;
    }

    const revokedBefore = userRevokedBeforeSec.get(userId);
    if (revokedBefore !== undefined && (!payload.iat || Number(payload.iat) <= revokedBefore)) {
      res.status(401).json({ error: 'Session revoked after security update. Please log in again.' });
      return;
    }

    const user = await resolveIdentity(userId);
    if (!user) {
      res.status(401).json({ error: 'Account not active or no longer exists.' });
      return;
    }

    if (payload.username && String(payload.username).toLowerCase() !== user.username.toLowerCase()) {
      invalidateIdentity(user.id);
      res.status(401).json({ error: 'Credentials updated. Please log in again.' });
      return;
    }

    if (user.mustChangePassword && !FORCE_CHANGE_EXEMPT(req)) {
      res.status(403).json({
        error: 'MUST_CHANGE_PASSWORD',
        message: 'Change your password to continue.',
      });
      return;
    }

    req.user = user;
    req.tokenMeta = {
      jti: typeof payload.jti === 'string' ? payload.jti : undefined,
      iat: typeof payload.iat === 'number' ? payload.iat : undefined,
      exp: typeof payload.exp === 'number' ? payload.exp : undefined,
    };
    next();
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------- guards ----

export function requireRole(...allowed: RoleName[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!req.user.roles.some((r) => allowed.includes(r))) {
      res.status(403).json({
        error: `Access denied: requires ${allowed.join(' or ')} role.`,
      });
      return;
    }
    next();
  };
}

/** Faculty may act only on subject×section assignments they own; HOD overrides. */
export async function requireFacultySubject(req: AuthenticatedRequest, _res: Response, subjectId: string, sectionId?: string): Promise<boolean> {
  const user = req.user!;
  if (user.roles.includes('HOD')) return true;
  if (!user.roles.includes('FACULTY') || !user.facultyProfileId) return false;

  const { rows } = await db.query(
    `SELECT 1 FROM faculty_subject_assignments
      WHERE faculty_id = $1 AND subject_id = $2 ${sectionId ? 'AND section_id = $3' : ''}
      LIMIT 1`,
    sectionId ? [user.facultyProfileId, subjectId, sectionId] : [user.facultyProfileId, subjectId]
  );
  return rows.length > 0;
}

/** TG authority over a student: section-level or explicit student-level assignment. */
export async function requireTgForStudent(req: AuthenticatedRequest, _res: Response, studentId: string): Promise<boolean> {
  const user = req.user!;
  if (user.roles.includes('HOD')) return true;
  if (!user.roles.includes('TG') || !user.facultyProfileId) return false;

  const { rows } = await db.query(
    `SELECT 1 WHERE EXISTS (
        SELECT 1 FROM tg_student_assignments tsa
          WHERE tsa.tg_id = $1 AND tsa.student_id = $2
     ) OR EXISTS (
        SELECT 1 FROM tg_section_assignments tga
          JOIN students st ON st.section_id = tga.section_id
          WHERE tga.tg_id = $1 AND st.id = $2
     )`,
    [user.facultyProfileId, studentId]
  );
  return rows.length > 0;
}

/** Students may only read their own records; HOD/FACULTY/TG handled by other guards. */
export function assertStudentSelf(req: AuthenticatedRequest, studentId: string): boolean {
  const user = req.user!;
  if (user.roles.includes('HOD')) return true;
  if (user.roles.includes('STUDENT')) return user.studentId === studentId;
  return true; // faculty/TG flows use their own guards
}
