import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import db from '../db/connection.js';

export const JWT_SECRET = process.env.JWT_SECRET || 'college-erp-nodues-secret-key-2026';

export interface AuthenticatedUser {
  id: number;
  username: string;
  email: string;
  role: 'HOD' | 'PROFESSOR' | 'STUDENT';
  profileId?: number;
  employeeId?: string;
  rollNumber?: string;
  fullName?: string;
  departmentId?: number;
  sectionId?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export function generateToken(user: AuthenticatedUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please login.' });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthenticatedUser;
    
    // Verify user is still active in database
    const user = db.prepare('SELECT id, role, status FROM users WHERE id = ?').get(decoded.id) as any;
    if (!user || user.status !== 'ACTIVE') {
      res.status(401).json({ error: 'User account is inactive or no longer exists.' });
      return;
    }

    req.user = decoded;
    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid or expired session. Please log in again.' });
  }
}

export function requireRole(...allowedRoles: Array<'HOD' | 'PROFESSOR' | 'STUDENT'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ 
        error: `Access Denied: ${req.user.role} role does not have permission to perform this action.` 
      });
      return;
    }

    next();
  };
}

/**
 * Validates that if the user is a Professor, they are assigned to the specified subject and section.
 * HOD is always authorized.
 */
export function verifyProfessorSubjectAccess(
  getSubjectAndSection: (req: AuthenticatedRequest) => { subjectId?: number | string; sectionId?: number | string }
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    // HOD has institutional override
    if (req.user.role === 'HOD') {
      return next();
    }

    if (req.user.role !== 'PROFESSOR') {
      res.status(403).json({ error: 'Access denied: Professor or HOD privileges required.' });
      return;
    }

    const { subjectId, sectionId } = getSubjectAndSection(req);
    const profProfileId = req.user.profileId;

    if (!profProfileId) {
      res.status(403).json({ error: 'Professor profile record not linked.' });
      return;
    }

    if (subjectId && sectionId) {
      const assignment = db.prepare(`
        SELECT id FROM subject_assignments 
        WHERE professor_id = ? AND subject_id = ? AND section_id = ?
      `).get(profProfileId, subjectId, sectionId);

      if (!assignment) {
        res.status(403).json({ 
          error: 'Access Denied: You are not assigned to teach this subject for this section.' 
        });
        return;
      }
    } else if (subjectId) {
      const assignment = db.prepare(`
        SELECT id FROM subject_assignments 
        WHERE professor_id = ? AND subject_id = ?
      `).get(profProfileId, subjectId);

      if (!assignment) {
        res.status(403).json({ 
          error: 'Access Denied: You are not assigned to teach this subject.' 
        });
        return;
      }
    }

    next();
  };
}
