/**
 * Workbook inspector — examines arbitrary .xlsx faculty/TG workbooks:
 *   sheet enumeration, header-row detection (scans top rows, scores density),
 *   column proposal via alias dictionary, quality flags (blank rows, duplicates,
 *   missing student column, extra columns), per-sheet row harvest.
 * Pure analysis — never writes to DB.
 */
import * as XLSX from 'xlsx';
import crypto from 'crypto';
import { Scope, matchHeader, fieldsForScope, normalizeHeader } from './dictionary.js';

export interface ProposedColumn {
  columnIndex: number;
  rawHeader: string;
  field: string | null;         // canonical or 'A3'-style expanded
  matchedBy: 'alias' | 'manual';
}

export interface InspectedRow {
  rowNumber: number;            // 1-based sheet row (incl. header offset)
  cells: unknown[];             // per-column raw cell values
  enrollment: string | null;    // via auto-detected enrollment column
  blankInScope: boolean;        // no usable data under current mapping
}

export interface InspectedSheet {
  sheetIndex: number;
  sheetName: string;
  headerRowIndex: number;       // 0-based
  rawHeaders: string[];
  normalizedHeaders: string[];
  proposed: ProposedColumn[];
  rows: InspectedRow[];
  duplicateEnrollmentRows: number[];
  stats: {
    dataRows: number;
    blankRows: number;
    mappedColumns: number;
    unmappedColumns: number;
    hasEnrollmentColumn: boolean;
  };
}

export interface InspectedWorkbook {
  hash: string;
  sheetCount: number;
  sheets: InspectedSheet[];
  bestSheetIndex: number;
  needsManualMapping: boolean;
  totalDataRows: number;
}

function detectHeaderRow(matrix: any[][]): number {
  let best = 0;
  let bestScore = -1;
  const scanTo = Math.min(20, matrix.length);
  for (let r = 0; r < scanTo; r++) {
    const row = matrix[r] ?? [];
    const textual = row.filter((c) => typeof c === 'string' && String(c).trim() !== '').length;
    const numeric = row.filter((c) => typeof c === 'number' && Number.isFinite(c)).length;
    const filledCount = row.filter((c) => c !== null && c !== undefined && String(c).trim() !== '').length;
    const score = textual * 2 + filledCount - numeric * 1.5;
    if (textual >= 2 && filledCount >= 2 && score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

function buildSheet(wb: XLSX.WorkBook, sheetName: string, sheetIndex: number, scope: Scope): InspectedSheet | null {
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws['!ref']) return null;
  const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, raw: true, defval: null });
  if (matrix.length === 0) return null;

  // A sheet containing only empty cells is not a usable data sheet. Ignoring it
  // prevents an empty tab from becoming the "best sheet" or a phantom mapping
  // target; a workbook with no usable sheets is rejected by the upload route.
  const hasContent = matrix.some((row) =>
    (row ?? []).some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')
  );
  if (!hasContent) return null;

  const headerRowIndex = detectHeaderRow(matrix);
  const rawHeaders: string[] = (matrix[headerRowIndex] ?? []).map((v: any) => (v === null || v === undefined ? '' : String(v)));
  const normalizedHeaders = rawHeaders.map(normalizeHeader);

  const proposed: ProposedColumn[] = rawHeaders.map((rawHeader, columnIndex) => {
    const norm = normalizedHeaders[columnIndex];
    if (!norm) return { columnIndex, rawHeader, field: null, matchedBy: 'manual' as const };
    const m = matchHeader(norm, scope);
    return { columnIndex, rawHeader, field: m.field, matchedBy: m.matchedBy };
  });

  const enrollmentProp = proposed.find((p) => p.field === 'enrollment_number');
  const nameProp = proposed.find((p) => p.field === 'student_name');

  const rows: InspectedRow[] = [];
  let blankRows = 0;

  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const line = matrix[r] ?? [];
    const hasAny = line.some((c) => c !== null && c !== undefined && String(c).trim() !== '');
    if (!hasAny) {
      blankRows++;
      continue;
    }
    const enrollment = enrollmentProp
      ? String(line[enrollmentProp.columnIndex] ?? '').trim().toUpperCase() || null
      : null;

    rows.push({ rowNumber: r + 1, cells: line, enrollment, blankInScope: false });
  }

  // In-sheet duplicates on enrollment (keep first; later rows flagged)
  const seenRows = new Map<string, boolean>();
  const duplicateEnrollmentRows: number[] = [];
  for (const row of rows) {
    if (!row.enrollment) continue;
    if (seenRows.has(row.enrollment)) {
      duplicateEnrollmentRows.push(row.rowNumber);
    } else {
      seenRows.set(row.enrollment, true);
    }
  }

  const mappedColumns = proposed.filter((p) => p.field !== null).length;

  return {
    sheetIndex,
    sheetName,
    headerRowIndex,
    rawHeaders,
    normalizedHeaders,
    proposed,
    rows,
    duplicateEnrollmentRows,
    stats: {
      dataRows: rows.length,
      blankRows,
      mappedColumns,
      unmappedColumns: proposed.length - mappedColumns,
      hasEnrollmentColumn: !!enrollmentProp,
    },
  };
}

export function inspectWorkbook(buffer: Buffer, scope: Scope): InspectedWorkbook {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer' });
  } catch (err: any) {
    throw new Error(`UNSUPPORTED_FILE: ${err?.message || 'not a readable .xlsx workbook'}`);
  }

  const sheets: InspectedSheet[] = [];
  let bestIdx = -1;
  let bestRows = 0;
  let totalDataRows = 0;

  wb.SheetNames.forEach((sheetName, sheetIndex) => {
    const sheet = buildSheet(wb, sheetName, sheetIndex, scope);
    if (!sheet) return;
    sheets.push(sheet);
    if (sheet.stats.hasEnrollmentColumn && sheet.stats.dataRows > bestRows) {
      bestRows = sheet.stats.dataRows;
      bestIdx = sheetIndex;
    }
    totalDataRows += sheet.stats.dataRows;
  });

  if (bestIdx < 0 && sheets.length > 0) bestIdx = 0;

  const unresolved = sheets.some((s) => s.proposed.some((p) => normalizeHeader(p.rawHeader) !== '' && p.field === null));
  const anyEnrollmentColumn = sheets.some((s) => s.stats.hasEnrollmentColumn);

  return {
    hash,
    sheetCount: sheets.length,
    sheets,
    bestSheetIndex: bestIdx,
    needsManualMapping: unresolved || !anyEnrollmentColumn,
    totalDataRows,
  };
}

/**
 * Typed row harvest using a confirmed mapping { columnIndex → field }.
 * Enrollment is always taken from the mapped enrollment column.
 */
export function harvest(sheet: InspectedSheet, mapping: Record<number, string>): Array<{
  rowNumber: number;
  enrollment: string;
  fields: Record<string, unknown>;   // canonical field (incl. A1..A20) → raw value
}> {
  const enrollmentCol = Object.entries(mapping).find(([, field]) => field === 'enrollment_number')?.[0];
  const enrollmentIdx = enrollmentCol !== undefined ? Number(enrollmentCol) : null;

  const out: Array<{ rowNumber: number; enrollment: string; fields: Record<string, unknown> }> = [];
  for (const row of sheet.rows) {
    const enrollment = enrollmentIdx !== null
      ? String(row.cells[enrollmentIdx] ?? '').trim().toUpperCase()
      : (row.enrollment ?? '');

    const fields: Record<string, unknown> = {};
    for (const prop of sheet.proposed) {
      const field = mapping[prop.columnIndex];
      if (!field || field === '' || field === 'enrollment_number' || field === 'IGNORE') continue;
      const raw = row.cells[prop.columnIndex];
      if (raw === null || raw === undefined) continue;
      if (String(raw).trim() === '') continue;
      fields[field] = raw;
    }

    if (enrollment && Object.keys(fields).length > 0) {
      out.push({ rowNumber: row.rowNumber, enrollment, fields });
    }
  }
  return out;
}
