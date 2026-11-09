/**
 * Reports & exports — Phase 9.
 *
 * HOD-only, read-only reporting over the central workflow tables:
 *  - department summary with derived completion rates and stage distributions
 *  - section and subject×section aggregates
 *  - filterable, paginated student report
 *  - CSV export of the exact filtered report
 *
 * Every number is computed from the database; derived statuses are labelled as
 * derived and never written back.
 */
import { Router, Response } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth.js';
import {
  getActiveSession,
  loadStudentReportRows,
  loadSubjectReportRows,
  summarizeSections,
  summarizeStudentRows,
  StudentReportRow,
  SubjectReportRow,
} from '../services/reporting.js';
import db from '../db/db.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StudentFilters {
  q: string;
  sectionId: string;
  hodStage: string;
  tgStage: string;
  data: string;
  dues: string;
  stale: boolean;
}

function parseFilters(query: Record<string, unknown>): StudentFilters | null {
  const sectionId = String(query.sectionId || '').trim();
  if (sectionId && !UUID_RE.test(sectionId)) return null;
  const staleRaw = String(query.stale || '').toLowerCase();
  return {
    q: String(query.q || '').trim().toLowerCase(),
    sectionId,
    hodStage: String(query.hodStage || '').toUpperCase(),
    tgStage: String(query.tgStage || '').toUpperCase(),
    data: String(query.data || '').toUpperCase(),
    dues: String(query.dues || '').toUpperCase(),
    stale: staleRaw === 'true' || staleRaw === '1',
  };
}

function applyFilters(rows: StudentReportRow[], f: StudentFilters): StudentReportRow[] {
  return rows.filter((r) => {
    if (f.q && !r.enrollment_number.toLowerCase().includes(f.q) && !r.full_name.toLowerCase().includes(f.q)) {
      return false;
    }
    if (f.sectionId && r.section_id !== f.sectionId) return false;
    if (f.hodStage && r.hod_stage !== f.hodStage) return false;
    if (f.tgStage && r.tg_stage !== f.tgStage) return false;
    if (f.data && r.tg_data_status !== f.data) return false;
    if (f.dues === 'OUTSTANDING' && r.total_dues <= 0) return false;
    if (f.dues === 'CLEARED' && !(r.total_dues === 0 && r.fees_cleared === true)) return false;
    if (f.stale && r.subject_stale === 0 && !r.tg_stale_reason) return false;
    return true;
  });
}

function parsePagination(query: Record<string, unknown>): { page: number; limit: number; offset: number } | null {
  const pageRaw = query.page === undefined ? '1' : String(query.page);
  const limitRaw = query.limit === undefined ? '25' : String(query.limit);
  if (!/^\d+$/.test(pageRaw) || !/^\d+$/.test(limitRaw)) return null;
  const page = Number(pageRaw);
  const limit = Number(limitRaw);
  if (page < 1 || limit < 1 || limit > 100) return null;
  return { page, limit, offset: (page - 1) * limit };
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function stageCounts(
  rows: StudentReportRow[],
  pick: (row: StudentReportRow) => string,
  defaults: string[]
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const key of defaults) counts[key] = 0;
  for (const row of rows) {
    const key = pick(row);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const SUBJECT_STAGES = [
  'NOT_STARTED', 'DATA_PENDING', 'DATA_AVAILABLE', 'PENDING_VERIFICATION',
  'VERIFIED', 'RETURNED_FOR_CORRECTION', 'FORWARDED', 'BLOCKED',
];
const TG_STAGES = ['NOT_STARTED', 'PENDING_VERIFICATION', 'VERIFIED', 'RETURNED_FOR_CORRECTION', 'FORWARDED', 'BLOCKED'];
const HOD_STAGES = ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'BLOCKED', 'FORM_FORWARDED', 'CERTIFICATE_ISSUED'];
const DERIVED_STATUSES = ['CLEARED', 'REJECTED', 'RETURNED_FOR_CORRECTION', 'BLOCKED', 'IN_PROGRESS', 'NOT_STARTED'];

// ----------------------------------------------------------------- overview ---
router.get('/overview', requireAuth, requireRole('HOD'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await getActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const rows = await loadStudentReportRows(session.id);
      const summary = summarizeStudentRows(rows);
      const sections = summarizeSections(rows);

      const { rows: stageRows } = await db.query(
        `SELECT sc.faculty_stage, count(*)::int AS n,
                count(*) FILTER (WHERE sc.stale_reason IS NOT NULL)::int AS stale
           FROM subject_clearances sc
           JOIN students st ON st.id = sc.student_id
          WHERE st.session_id = $1 AND st.status = 'ACTIVE'
          GROUP BY sc.faculty_stage`,
        [session.id]
      );
      const subjectStages: Record<string, number> = {};
      for (const stage of SUBJECT_STAGES) subjectStages[stage] = 0;
      for (const r of stageRows as any[]) {
        subjectStages[String(r.faculty_stage)] = Number(r.n ?? 0);
      }

      res.json({
        session,
        generated_at: new Date().toISOString(),
        summary,
        sections,
        stage_distribution: {
          subject: subjectStages,
          tg: stageCounts(rows, (r) => r.tg_stage, TG_STAGES),
          hod: stageCounts(rows, (r) => r.hod_stage, HOD_STAGES),
          derived: stageCounts(rows, (r) => r.derived_status, DERIVED_STATUSES),
        },
      });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------------- sections ---
router.get('/sections', requireAuth, requireRole('HOD'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await getActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const rows = await loadStudentReportRows(session.id);
      res.json({ session, sections: summarizeSections(rows) });
    } catch (err) { next(err); }
  });

// ----------------------------------------------------------------- subjects ---
router.get('/subjects', requireAuth, requireRole('HOD'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await getActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }
      const subjects: SubjectReportRow[] = await loadSubjectReportRows(session.id);
      res.json({
        session,
        subjects: subjects.map((s) => ({
          ...s,
          completion_pct: s.students === 0 ? 0 : Math.round((s.cleared / s.students) * 10000) / 100,
          eligibility_pct: s.students === 0 ? 0
            : Math.round(((s.eligible + s.not_eligible + s.eligibility_pending) / s.students) * 10000) / 100,
        })),
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------------ students ---
router.get('/students', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await getActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const filters = parseFilters(req.query as Record<string, unknown>);
      if (!filters) { res.status(400).json({ error: 'sectionId must be a valid UUID.', code: 'INVALID_FILTER' }); return; }
      const pagination = parsePagination(req.query as Record<string, unknown>);
      if (!pagination) {
        res.status(400).json({ error: 'page must be >= 1 and limit must be between 1 and 100.', code: 'INVALID_PAGINATION' });
        return;
      }

      const allRows = await loadStudentReportRows(session.id);
      const rows = applyFilters(allRows, filters);
      const summary = summarizeStudentRows(rows);
      const total = rows.length;
      const pageRows = rows.slice(pagination.offset, pagination.offset + pagination.limit);

      res.json({
        session,
        generated_at: new Date().toISOString(),
        students: pageRows,
        summary,
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          total,
          pages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
        },
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------- CSV export ---
router.get('/export/students.csv', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const session = await getActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      const filters = parseFilters(req.query as Record<string, unknown>);
      if (!filters) { res.status(400).json({ error: 'sectionId must be a valid UUID.', code: 'INVALID_FILTER' }); return; }

      const rows = applyFilters(await loadStudentReportRows(session.id), filters);
      const header = [
        'Enrollment', 'Student', 'Email', 'Section', 'Semester',
        'TG data', 'Fees cleared', 'Total dues (INR)', 'ERP attendance %',
        'Subject rows', 'Subjects cleared', 'Subjects pending', 'Subjects returned',
        'Subjects blocked', 'Stale subjects', 'Eligible', 'Not eligible',
        'Eligibility pending', 'Not evaluated', 'TG stage', 'TG stale reason',
        'HOD stage', 'HOD decided at', 'HOD remarks', 'Derived status',
      ];
      const lines = [header.map(csvCell).join(',')];
      for (const r of rows) {
        lines.push([
          r.enrollment_number, r.full_name, r.email, r.section_name, r.semester_name,
          r.tg_data_status, r.fees_cleared === null ? '' : r.fees_cleared ? 'YES' : 'NO',
          r.total_dues, r.effective_pct ?? '', r.subject_rows, r.subject_cleared,
          r.subject_pending, r.subject_returned, r.subject_blocked, r.subject_stale,
          r.eligible, r.not_eligible, r.eligibility_pending, r.not_evaluated,
          r.tg_stage, r.tg_stale_reason ?? '', r.hod_stage,
          r.hod_decided_at ?? '', r.hod_remarks ?? '', r.derived_status,
        ].map(csvCell).join(','));
      }

      const safeSession = session.session_name.replace(/[^0-9A-Za-z._-]+/g, '-');
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `no-dues-students-${safeSession}-${stamp}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
    } catch (err) { next(err); }
  });

export default router;
