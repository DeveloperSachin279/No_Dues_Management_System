/**
 * Excel Synchronization routes — faculty & TG workbook upload / map / apply.
 *
 * Workflow:
 *   1. POST /faculty/upload  → file stored (Supabase Storage), workbook inspected,
 *      mapping auto-proposed (aliases + previously-confirmed mappings),
 *      import row created (AWAITING_MAPPING | AWAITING_CONFIRM)
 *   2. POST /imports/:id/mapping → faculty/TG confirms unknown columns (persisted
 *      for future uploads of the same structure)
 *   3. GET  /imports/:id/preview → dry-run field-level change plan
 *   4. POST /imports/:id/apply   → transactional apply (revalidated at apply time)
 *   5. GET  /imports             → history; GET /imports/:id → detail + changes
 *
 * Guards: faculty assigned to subject×section; TG scope restricted to assigned
 * students. Faculty-owned subject fields NEVER touched by TG uploads.
 */
import { Router, Response } from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import db from '../db/db.js';
import {
  AuthenticatedRequest, requireAuth, requireRole,
} from '../middleware/auth.js';
import { requireEnv } from '../config/env.js';
import { writeAudit } from '../services/auditService.js';
import { inspectWorkbook, InspectedWorkbook } from '../services/excelEngine/inspector.js';
import { normalizeHeader, fieldsForScope, Scope } from '../services/excelEngine/dictionary.js';
import { buildPlan, Plan } from '../services/excelEngine/changeDetector.js';
import { applyPlan } from '../services/excelEngine/applier.js';
import { syncFromGoogleSheet, DEFAULT_GOOGLE_SHEET_URL, DEFAULT_SEM7_GOOGLE_SHEET_URL } from '../services/googleSheetsSync.js';
import { getSchedulerStatus } from '../services/cronService.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(xlsx|xlsm|xls)$/i.test(file.originalname);
    if (!ok) return cb(new Error('ONLY_XLSX_ALLOWED'));
    cb(null, true);
  },
});

const router = Router();

// ---------------------------------------------------------------- helpers ---

let storageClient: ReturnType<typeof createClient> | null = null;
function storage(): ReturnType<typeof createClient> {
  if (!storageClient) {
    storageClient = createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'));
  }
  return storageClient!;
}

const BUCKET = 'excel-workbooks';

function headerSignature(headers: string[]): string {
  return headers.map(normalizeHeader).join('||');
}

async function storeOriginalFile(importId: string, buffer: Buffer, ext: string, prefix: string): Promise<string> {
  const objectPath = `${prefix}/${importId}${ext}`;
  const { error } = await storage().storage.from(BUCKET).upload(objectPath, buffer, {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    upsert: false,
  });
  if (error) throw new Error(`STORAGE_UPLOAD_FAILED: ${error.message}`);
  return objectPath;
}

async function loadOriginalFile(storedPath: string): Promise<Buffer> {
  const { data, error } = await storage().storage.from(BUCKET).download(storedPath);
  if (error || !data) throw new Error(`STORAGE_DOWNLOAD_FAILED: ${error?.message}`);
  const blob = data as unknown as Blob;
  return Buffer.from(await blob.arrayBuffer());
}

interface UploadContext {
  scope: Scope;
  subjectId?: string;
  sectionId?: string;
  tgId?: string;
  sessionId: string;
}

async function resolveActiveSession(): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT id FROM academic_sessions WHERE is_active = TRUE LIMIT 1`
  );
  return rows[0]?.id ?? null;
}

async function persistSheetAnalysis(importId: string, inspection: InspectedWorkbook): Promise<void> {
  for (const sheet of inspection.sheets) {
    await db.query(
      `INSERT INTO excel_import_sheets (id, import_id, sheet_index, sheet_name, header_row, detected_role, columns_json, row_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        crypto.randomUUID(), importId, sheet.sheetIndex, sheet.sheetName,
        sheet.headerRowIndex + 1,
        sheet.stats.hasEnrollmentColumn ? 'STUDENT_DATA' : 'UNKNOWN',
        JSON.stringify({ proposed: sheet.proposed, stats: sheet.stats }),
        sheet.rows.length,
      ]
    );
  }
}

/**
 * Mapping resolution: confirmed DB mappings for this signature override the
 * alias auto-proposal. Enforced unique field target (double-mapped columns
 * invalid beyond enrollment → returned as errors to caller).
 */
async function resolveMapping(scope: Scope, targetId: string | null, inspection: InspectedWorkbook, chosenIdx: number | null):
  Promise<{ mapping: Record<number, string>; unresolved: string[]; reused: boolean }> {
  const chosen = chosenIdx !== null && chosenIdx >= 0 ? inspection.sheets[chosenIdx] : inspection.sheets[inspection.bestSheetIndex];
  if (!chosen) return { mapping: {}, unresolved: ['NO_SHEET'], reused: false };

  const sig = headerSignature(chosen.rawHeaders);
  const mapping: Record<number, string> = {};
  for (const p of chosen.proposed) {
    if (p.field) mapping[p.columnIndex] = p.field;
  }

  // layer confirmed DB mappings (per source HEADER TEXT; reuse is keyed on the
  // ordered header signature, so re-ordered/renamed columns re-prompt mapping —
  // fail-closed rather than silently mapping the wrong column).
  // 'IGNORE' rows are persisted user decisions: that column is intentionally unused.
  const { rows } = await db.query(
    `SELECT source_header, field_name FROM excel_column_mappings
      WHERE scope = $1 AND target_id IS NOT DISTINCT FROM $2 AND header_signature = $3 AND is_confirmed = TRUE`,
    [scope, targetId, sig]
  );
  const reused = rows.length > 0;
  const confirmedByHeader = new Map(rows.map((r: any) => [String(r.source_header), String(r.field_name)]));

  for (const p of chosen.proposed) {
    const confirmed = confirmedByHeader.get(p.rawHeader);
    if (confirmed) {
      if (confirmed !== 'IGNORE') mapping[p.columnIndex] = confirmed;
    }
  }

  // unresolved = duplicate field targets, missing enrollment column, or non-empty
  // columns with neither an alias match nor a confirmed user decision.
  const seen = new Set<string>();
  const unresolved: string[] = [];
  for (const [colIdxRaw, field] of Object.entries(mapping)) {
    const colIdx = Number(colIdxRaw);
    const targetsEnrollment = field === 'enrollment_number';
    if (!targetsEnrollment && seen.has(field)) {
      unresolved.push(`Column ${chosen.rawHeaders[colIdx]} duplicates field ${field}`);
      continue; // last-wins skipped: treat as unresolved
    }
    seen.add(field);
  }
  const hasEnrollment = Object.values(mapping).includes('enrollment_number');
  if (!hasEnrollment) unresolved.push('NO_ENROLLMENT_COLUMN');

  for (const p of chosen.proposed) {
    const norm = normalizeHeader(p.rawHeader);
    if (norm === '') continue;                       // decorative/blank column
    if (p.field) continue;                           // alias-matched
    if (confirmedByHeader.has(p.rawHeader)) continue; // user-confirmed (mapped or IGNORE)
    unresolved.push(`Unmapped column "${p.rawHeader}" — map it or choose Ignore`);
  }

  return { mapping, unresolved, reused };
}

function proposeUnknownColumns(sheet: InspectedWorkbook['sheets'][number]): Array<{ rawHeader: string; suggest: string | null }> {
  return sheet.proposed
    .filter((p) => normalizeHeader(p.rawHeader) !== '' && p.field === null)
    .map((p) => ({ rawHeader: p.rawHeader, suggest: null }));
}

const FACULTY_FIELDS_TXT = fieldsForScope('FACULTY_SUBJECT').map((f) => f.field);
const TG_FIELDS_TXT = fieldsForScope('TG_OVERALL').map((f) => f.field);

async function commonUpload(args: {
  req: AuthenticatedRequest;
  res: Response;
  buffer: Buffer;
  originalname: string;
  ctx: UploadContext;
}): Promise<void> {
  const { req, res, buffer, originalname, ctx } = args;
  const actor = req.user!;

  // Idempotency: same file (hash) for same scope/target already COMPLETED → no-op.
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const dedupe = await db.query(
    `SELECT id FROM excel_imports
      WHERE file_hash = $1 AND scope = $2
        AND subject_id IS NOT DISTINCT FROM $3 AND tg_id IS NOT DISTINCT FROM $4
        AND status = 'COMPLETED'
      LIMIT 1`,
    [hash, ctx.scope, ctx.subjectId ?? null, ctx.tgId ?? null]
  );
  if (dedupe.rows[0]) {
    res.status(200).json({
      duplicate: true,
      importId: dedupe.rows[0].id,
      message: 'This exact file was already synchronized. No changes applied.',
    });
    return;
  }

  const inspection = inspectWorkbook(buffer, ctx.scope);
  if (inspection.sheets.length === 0) {
    res.status(400).json({ error: 'Workbook has no readable sheets.' });
    return;
  }

  // storage path prefix
  const prefix = ctx.scope === 'FACULTY_SUBJECT'
    ? `${ctx.scope}/subject-${ctx.subjectId}`
    : `${ctx.scope}/tg-${ctx.tgId}`;

  const importRow = await db.query(
    `INSERT INTO excel_imports
       (id, scope, subject_id, section_id, tg_id, session_id, uploaded_by,
        original_filename, storage_path, file_hash, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
     RETURNING id`,
    [
      crypto.randomUUID(), ctx.scope, ctx.subjectId ?? null, ctx.sectionId ?? null,
      ctx.tgId ?? null, ctx.sessionId, actor.id, originalname, null, hash,
    ]
  );
  const importId = importRow.rows[0].id as string;

  let storedPath: string | null = null;
  try {
    storedPath = await storeOriginalFile(importId, buffer, path.extname(originalname) || '.xlsx', prefix);
  } catch (err) {
    await db.query(`UPDATE excel_imports SET status='FAILED', error_detail=$2 WHERE id=$1`, [importId, JSON.stringify({ error: String((err as Error).message) })]);
    res.status(500).json({ error: 'File storage failed. Import aborted.' });
    return;
  }
  await db.query(`UPDATE excel_imports SET storage_path=$2 WHERE id=$1`, [importId, storedPath]);

  await persistSheetAnalysis(importId, inspection);

  const chosenIdx = inspection.bestSheetIndex;
  const { mapping, unresolved, reused } = await resolveMapping(ctx.scope, ctx.subjectId ?? ctx.tgId ?? null, inspection, chosenIdx);
  const chosen = inspection.sheets[chosenIdx];
  const sig = headerSignature(chosen.rawHeaders);

  await db.query(
    `UPDATE excel_imports SET selected_sheet_index=$2, header_signature=$3,
        status = CASE WHEN $4 THEN 'AWAITING_MAPPING' ELSE 'AWAITING_CONFIRM' END,
        mapping_version = CASE WHEN $5 THEN 2 ELSE 1 END
      WHERE id=$1`,
    [importId, chosenIdx, sig, unresolved.length > 0, reused]
  );

  await writeAudit({
    actorId: actor.id,
    actorRole: actor.roles[0],
    action: 'EXCEL_UPLOAD', entityType: 'excel_import', entityId: importId,
    newValue: { file: originalname, sheets: inspection.sheetCount, rows: inspection.totalDataRows },
    importRef: importId,
  });

  res.status(201).json({
    importId,
    scope: ctx.scope,
    sheets: inspection.sheets.map((s) => ({
      index: s.sheetIndex, name: s.sheetName,
      proposed: s.proposed,
      stats: s.stats,
      unknownColumns: proposeUnknownColumns(s),
    })),
    selectedSheetIndex: chosenIdx,
    autoMapping: mapping,
    unresolved,
    mappingReused: reused,
    status: unresolved.length > 0 ? 'AWAITING_MAPPING' : 'AWAITING_CONFIRM',
    allowedFields: ctx.scope === 'FACULTY_SUBJECT' ? FACULTY_FIELDS_TXT : TG_FIELDS_TXT,
  });
}

// ---------------------------------------------------------------- faculty ---
router.post('/faculty/upload', requireAuth, requireRole('FACULTY', 'HOD'), upload.single('file'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      if (!req.file) { res.status(400).json({ error: 'No file uploaded.' }); return; }
      const subjectId = req.body.subjectId;
      const sectionId = req.body.sectionId || null;
      if (!subjectId) { res.status(400).json({ error: 'subjectId is required.' }); return; }

      // Subject must exist & scope must be active session
      const session = await resolveActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      // Authorization: assigned faculty (HOD override)
      if (!req.user!.roles.includes('HOD')) {
        const { rows } = await db.query(
          `SELECT 1 FROM faculty_subject_assignments
            WHERE faculty_id=$1 AND subject_id=$2 ${sectionId ? 'AND section_id=$3' : ''} LIMIT 1`,
          sectionId ? [req.user!.facultyProfileId, subjectId, sectionId] : [req.user!.facultyProfileId, subjectId]
        );
        if (rows.length === 0) {
          res.status(403).json({ error: 'You are not assigned to this subject.' });
          return;
        }
      }

      await commonUpload({
        req, res,
        buffer: req.file.buffer,
        originalname: req.file.originalname,
        ctx: { scope: 'FACULTY_SUBJECT', subjectId, sectionId: sectionId ?? undefined, sessionId: session },
      });
    } catch (err) { next(err); }
  });

// -------------------------------------------------------------------- tg ---
router.post('/tg/upload', requireAuth, requireRole('TG', 'HOD'), upload.single('file'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      if (!req.file) { res.status(400).json({ error: 'No file uploaded.' }); return; }
      const session = await resolveActiveSession();
      if (!session) { res.status(400).json({ error: 'No active academic session.' }); return; }

      await commonUpload({
        req, res,
        buffer: req.file.buffer,
        originalname: req.file.originalname,
        ctx: { scope: 'TG_OVERALL', tgId: req.user!.facultyProfileId, sessionId: session },
      });
    } catch (err) { next(err); }
  });

// ---------------------------------------------------------------- mapping ---
router.post('/imports/:id/mapping', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const id = String(req.params.id);
      const mappingInput: Record<string, string> = req.body.mapping || {};
      const { rows } = await db.query(`SELECT * FROM excel_imports WHERE id=$1`, [id]);
      const imp = rows[0];
      if (!imp) { res.status(404).json({ error: 'Import not found.' }); return; }
      if (imp.status === 'COMPLETED') { res.status(400).json({ error: 'Import already completed.' }); return; }

      if (req.user!.id !== imp.uploaded_by && !req.user!.roles.includes('HOD')) {
        res.status(403).json({ error: 'Not your import.' });
        return;
      }

      const sheet = await db.query(
        `SELECT * FROM excel_import_sheets WHERE import_id=$1 AND sheet_index=$2`,
        [id, imp.selected_sheet_index ?? 0]
      );
      const sheetMeta = sheet.rows[0];
      if (!sheetMeta) { res.status(400).json({ error: 'Sheet analysis missing.' }); return; }
      const proposed = (sheetMeta.columns_json as any).proposed || [];
      const rawByIndex = new Map<number, string>(proposed.map((p: any) => [p.columnIndex, p.rawHeader]));

      // confirm each mapping; persist per (scope, target, signature, source_header).
      // 'IGNORE' is persisted too — an explicit user decision, remembered forever,
      // so the same workbook shape never re-triggers the mapping step.
      const allowed = imp.scope === 'FACULTY_SUBJECT' ? FACULTY_FIELDS_TXT : TG_FIELDS_TXT;
      for (const [colIdxStr, field] of Object.entries(mappingInput)) {
        const target = imp.scope === 'FACULTY_SUBJECT' ? imp.subject_id : imp.tg_id;
        const colIdx = Number(colIdxStr);
        const sourceHeader = rawByIndex.get(colIdx);
        if (!sourceHeader) continue;
        if (!allowed.includes(field) && field !== 'IGNORE') {
          res.status(400).json({ error: `Unknown field "${field}".` });
          return;
        }
        await db.query(
          `INSERT INTO excel_column_mappings (id, scope, target_id, header_signature, source_header, column_index, field_name, is_confirmed, confirmed_by, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,now())
           ON CONFLICT (scope, target_id, header_signature, source_header) DO UPDATE SET
             field_name = EXCLUDED.field_name, column_index = EXCLUDED.column_index,
             is_confirmed = TRUE, confirmed_by = EXCLUDED.confirmed_by`,
          [crypto.randomUUID(), imp.scope, target, imp.header_signature, sourceHeader, colIdx, field, req.user!.id]
        );
      }

      await db.query(
        `UPDATE excel_imports SET mapping_version = mapping_version + 1,
            status = CASE WHEN status='AWAITING_MAPPING' THEN 'AWAITING_CONFIRM' ELSE status END
          WHERE id=$1`,
        [id]
      );
      res.json({ ok: true, status: 'AWAITING_CONFIRM' });
    } catch (err) { next(err); }
  });

// ---------------------------------------------------------------- preview ---
router.get('/imports/:id/preview', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const id = String(req.params.id);
      const loaded = await loadAndPlan(id);
      if ('error' in loaded) {
        res.status((loaded as { status?: number }).status ?? 400).json({ error: (loaded as { error: string }).error });
        return;
      }
      const { plan: p, imp } = loaded as { plan: Plan; imp: any };
      if (req.user!.id !== imp.uploaded_by && !req.user!.roles.includes('HOD')) {
        res.status(403).json({ error: 'Not your import.' });
        return;
      }
      res.json({
        importId: id,
        counts: p.counts,
        missingEnrollmentsLimited: p.missingEnrollments.slice(0, 50),
        rows: p.rows.slice(0, 100).map((r) => ({
          rowNumber: r.rowNumber,
          enrollment: r.enrollment,
          studentId: r.studentId,
          rowOutcome: r.rowOutcome,
          fields: r.fields,
        })),
        totalRows: p.rows.length,
        status: imp.status,
      });
    } catch (err) { next(err); }
  });

// ------------------------------------------------------------------- apply ---
router.post('/imports/:id/apply', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const id = String(req.params.id);
      const loaded = await loadAndPlan(id);
      if ('error' in loaded) {
        res.status((loaded as { status?: number }).status ?? 400).json({ error: (loaded as { error: string }).error });
        return;
      }
      const { plan, imp } = loaded as { plan: Plan; imp: any };
      if (req.user!.id !== imp.uploaded_by && !req.user!.roles.includes('HOD')) {
        res.status(403).json({ error: 'Not your import.' });
        return;
      }
      const actor = req.user!;
      const actorProfileId = actor.facultyProfileId;

      const result = await applyPlan({
        importId: id,
        scope: imp.scope,
        subjectId: imp.subject_id ?? undefined,
        tgId: imp.tg_id ?? actorProfileId ?? undefined,
        sessionId: imp.session_id,
        sectionId: imp.section_id ?? undefined,
        plan,
        actorId: actor.id,
        actorRole: actor.roles[0],
        actorIp: req.ip,
      });
      res.json(result);
    } catch (err) {
      // mark failure state for observability
      try {
        const id = String(req.params.id);
        await db.query(`UPDATE excel_imports SET status='FAILED', error_detail=$2 WHERE id=$1 AND status<>'COMPLETED'`,
          [id, JSON.stringify({ error: String((err as Error).message) })]);
      } catch { /* logging best effort */ }
      next(err);
    }
  });

// ----------------------------------------------------------------- lookup ---
async function loadAndPlan(importId: string):
  Promise<{ error: string; status?: number } | { plan: Plan; imp: any }> {
  const { rows } = await db.query(`SELECT * FROM excel_imports WHERE id=$1`, [importId]);
  const imp = rows[0];
  if (!imp) return { error: 'Import not found.', status: 404 };
  if (imp.status === 'PENDING' || imp.status === 'PARSING') return { error: 'Import not ready (no parsed sheet).', status: 400 };
  if (imp.status === 'AWAITING_MAPPING') return { error: 'Complete the column mapping first (POST /imports/:id/mapping).', status: 400 };
  if (imp.status === 'COMPLETED') return { error: 'Import already completed.', status: 400 };
  if (!imp.storage_path) return { error: 'Stored workbook missing.', status: 500 };

  const buffer = await loadOriginalFile(imp.storage_path);
  const inspection = inspectWorkbook(buffer, imp.scope);
  const chosenIdx = imp.selected_sheet_index ?? inspection.bestSheetIndex;
  const chosen = inspection.sheets[chosenIdx];
  if (!chosen) return { error: 'Selected sheet no longer readable.', status: 400 };

  const { mapping, unresolved } = await resolveMapping(imp.scope, imp.subject_id ?? imp.tg_id ?? null, inspection, chosenIdx);
  if (unresolved.length > 0) {
    return { error: `Mapping incomplete: ${unresolved.join('; ')}`, status: 400 };
  }

  const plan = await buildPlan({
    scope: imp.scope,
    subjectId: imp.subject_id ?? undefined,
    tgId: imp.tg_id ?? undefined,
    sessionId: imp.session_id,
    sectionId: imp.section_id ?? undefined,
    sheet: chosen,
    mapping,
  });

  return { plan, imp: { ...imp, sheet: chosen, mapping } };
}

// ---------------------------------------------------------------- history ---
router.get('/imports', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const scope = req.query.scope as string | undefined;
      const limit = Math.min(50, Number(req.query.limit || 20));
      const offset = Math.max(0, Number(req.query.offset || 0));

      let sql = `
        SELECT i.id, i.scope, i.subject_id, s.code AS subject_code, s.name AS subject_name,
               i.section_id, sec.name AS section_name, i.tg_id, i.original_filename,
               i.status, i.rows_total, i.rows_changed, i.rows_unchanged, i.rows_invalid, i.rows_conflict,
               i.uploaded_by, u.full_name AS actor_name, i.created_at, i.completed_at
          FROM excel_imports i
          LEFT JOIN subjects s ON s.id = i.subject_id
          LEFT JOIN sections sec ON sec.id = i.section_id
          LEFT JOIN users u ON u.id = i.uploaded_by
         WHERE i.uploaded_by = $1`;
      const params: any[] = [req.user!.id];

      if (scope) { sql += ` AND i.scope = $2`; params.push(scope); }
      sql += ` ORDER BY i.created_at DESC LIMIT ${limit} OFFSET ${offset}`;

      const { rows } = await db.query(sql, params);
      res.json({ imports: rows });
    } catch (err) { next(err); }
  });

router.get('/imports/:id', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const id = String(req.params.id);
      const { rows } = await db.query(`SELECT * FROM excel_imports WHERE id=$1`, [id]);
      if (!rows[0]) { res.status(404).json({ error: 'Import not found.' }); return; }
      const imp = rows[0];
      if (imp.uploaded_by !== req.user!.id && !req.user!.roles.includes('HOD')) {
        res.status(403).json({ error: 'Not your import.' });
        return;
      }
      const { rows: sheets } = await db.query(`SELECT * FROM excel_import_sheets WHERE import_id=$1 ORDER BY sheet_index`, [id]);
      const { rows: changes } = await db.query(
        `SELECT c.*, st.enrollment_number
           FROM excel_import_changes c
           LEFT JOIN students st ON st.id = c.student_id
          WHERE c.import_id = $1 ORDER BY c.row_number LIMIT 500`,
        [id]
      );
      res.json({ import: imp, sheets, changes });
    } catch (err) { next(err); }
  });

// ------------------------------------------------ Google Sheets Live Sync ---
router.post('/google-sync', requireAuth, requireRole('FACULTY', 'TG', 'HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const explicitUrl = req.body?.url ? String(req.body.url).trim() : '';
      const semesterParam = req.body?.semester;
      const { rows: cfgRows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
      const cfg = (cfgRows[0]?.value && typeof cfgRows[0].value === 'object') ? cfgRows[0].value : {};

      if (explicitUrl) {
        const outcome = await syncFromGoogleSheet(explicitUrl, req.user!.id, req.user!.roles[0], { forceFreshAfterInFlight: true });
        res.json(outcome);
        return;
      }

      if (semesterParam === 7 || semesterParam === '7') {
        const sem7Url = cfg.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL;
        const outcome = await syncFromGoogleSheet(sem7Url, req.user!.id, req.user!.roles[0], { forceFreshAfterInFlight: true });
        res.json(outcome);
        return;
      }

      const sem5Url = cfg.url || DEFAULT_GOOGLE_SHEET_URL;
      const outcome = await syncFromGoogleSheet(sem5Url, req.user!.id, req.user!.roles[0], { forceFreshAfterInFlight: true });
      res.json(outcome);
    } catch (err) { next(err); }
  });

router.get('/google-sync/status', requireAuth, requireRole('FACULTY', 'TG', 'HOD', 'STUDENT'),
  async (_req: AuthenticatedRequest, res: Response, next) => {
    try {
      const { rows } = await db.query(
        `SELECT value, updated_at FROM system_settings WHERE key = 'google_sheet_sync_state'`
      );
      const rawState = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
      const scheduler = getSchedulerStatus();
      const state = {
        url: rawState.url || DEFAULT_GOOGLE_SHEET_URL,
        sem7Url: rawState.sem7Url || DEFAULT_SEM7_GOOGLE_SHEET_URL,
        lastSyncedAt: rawState.lastSyncedAt || null,
        sem5LastSyncedAt: rawState.sem5LastSyncedAt || rawState.lastSyncedAt || null,
        sem7LastSyncedAt: rawState.sem7LastSyncedAt || null,
        lastAutoSyncAt: rawState.lastAutoSyncAt || null,
        lastCron5pmDate: rawState.lastCron5pmDate || null,
        lastCron5pmAt: rawState.lastCron5pmAt || null,
        lastCron5pmStatus: rawState.lastCron5pmStatus || null,
        hasSem5Hash: Boolean(rawState.sem5SheetHash),
        hasSem7Hash: Boolean(rawState.sem7SheetHash),
        sheetsCount: rawState.sheetsCount ?? 6,
        studentsCount: rawState.studentsCount ?? 144,
        sem7SheetsCount: rawState.sem7SheetsCount ?? 4,
        sem7StudentsCount: rawState.sem7StudentsCount ?? 56,
        sem7TgRecordsUpdated: rawState.sem7TgRecordsUpdated ?? 0,
        scheduler,
      };
      res.json({ state, scheduler });
    } catch (err) { next(err); }
  });

router.post('/google-sync/config', requireAuth, requireRole('HOD'),
  async (req: AuthenticatedRequest, res: Response, next) => {
    try {
      const url = req.body?.url ? String(req.body.url).trim() : null;
      const sem7Url = req.body?.sem7Url ? String(req.body.sem7Url).trim() : null;
      if (!url && !sem7Url) { res.status(400).json({ error: 'Google Sheet URL is required.' }); return; }
      const { rows } = await db.query(`SELECT value FROM system_settings WHERE key = 'google_sheet_sync_state'`);
      const prev = (rows[0]?.value && typeof rows[0].value === 'object') ? rows[0].value : {};
      const nextVal = {
        ...prev,
        ...(url ? { url } : {}),
        ...(sem7Url ? { sem7Url } : {}),
      };
      await db.query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at)
         VALUES ('google_sheet_sync_state', $1, $2, now())
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [JSON.stringify(nextVal), req.user!.id]
      );
      res.json({ ok: true, state: nextVal });
    } catch (err) { next(err); }
  });

export default router;
