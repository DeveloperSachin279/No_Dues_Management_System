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
import { Request, Response, NextFunction } from 'express';
import db from '../db/db.js';
import { requireEnv } from '../config/env.js';

export const JWT_SECRET = requireEnv('JWT_SECRET');
export const JWT_TTL_SECONDS = 7 * 24 * 60 * 60;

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
}

const identityCache = new Map<string, { user: RequestContextUser; exp: number }>();
const IDENTITY_TTL_MS = 60_000;

export function signToken(user: RequestContextUser): string {
  return jwt.sign(
    { sub: user.id, username: user.username, roles: user.roles, ver: 1 },
    JWT_SECRET,
    { expiresIn: JWT_TTL_SECONDS }
  );
}

/** Token signing remains authority-free; identity refreshes from DB on use. */
export function signFreshTokenFor(user: RequestContextUser): string {
  return signToken(user);
}

async function loadRequestUser(userId: string): Promise<RequestContextUser | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.email, u.full_name, u.status, u.must_change_password,
            COALESCE(json_agg(DISTINCT r.name) FILTER (WHERE r.name IS NOT NULL), '[]') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1
      GROUP BY u.id`,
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
  if (cached && cached.exp > Date.now()) return cached.user;
  const user = await loadRequestUser(userId);
  if (user) identityCache.set(userId, { user, exp: Date.now() + IDENTITY_TTL_MS });
  else identityCache.delete(userId);
  return user;
}

export function invalidateIdentity(userId: string): void {
  identityCache.delete(userId);
}

const FORCE_CHANGE_EXEMPT = (req: AuthenticatedRequest): boolean => {
  // Only the auth change-password endpoint may run during forced rotation.
  return req.originalUrl === '/api/auth/change-password';
};

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  let payload: JwtPayload;
  try {
    payload = jwt.verify(header.slice(7), JWT_SECRET, { algorithms: ['HS256'] }) as JwtPayload;
  } catch {
    res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
    return;
  }

  const user = await resolveIdentity(String(payload.sub));
  if (!user) {
    res.status(401).json({ error: 'Account not active or no longer exists.' });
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
  next();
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
export async function requireFacultySubject(req: AuthenticatedRequest, res: Response, subjectId: string, sectionId?: string): Promise<boolean> {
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
export async function requireTgForStudent(req: AuthenticatedRequest, res: Response, studentId: string): Promise<boolean> {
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
