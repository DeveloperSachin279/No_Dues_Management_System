/**
 * Phase 12 QA — Excel engine unit scenarios (21).
 *
 * Pure tests for the dictionary, inspector and harvest functions used by the
 * faculty/TG Excel workflow. No database and no HTTP: these cases pin down
 * header alias matching, coercion, sheet/header detection, duplicate handling,
 * mapping, hashing and unsupported-file behaviour. Integration coverage of the
 * upload → mapping → preview → apply flow remains in excel.test.ts.
 */
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  coerceValue, fieldsForScope, matchHeader, normalizeHeader,
} from '../services/excelEngine/dictionary.js';
import { harvest, inspectWorkbook } from '../services/excelEngine/inspector.js';

interface Case { name: string; run: () => string | boolean | Promise<string | boolean>; }
const cases: Case[] = [];
const check = (name: string, run: Case['run']) => cases.push({ name, run });

function workbook(sheets: Array<{ name: string; rows: unknown[][] }>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

const FACULTY = 'FACULTY_SUBJECT' as const;
const TG = 'TG_OVERALL' as const;

// 01 ------------------------------------------------------- header matching
check('Excel QA 01: standard headers normalize and match across case and punctuation', async () => {
  assert.equal(normalizeHeader('  Roll No.  '), 'roll no');
  assert.equal(matchHeader(normalizeHeader('  Roll No.  '), FACULTY).field, 'enrollment_number');
  assert.equal(matchHeader(normalizeHeader('MST-1 Marks'), FACULTY).field, 'MST1');
  assert.equal(matchHeader(normalizeHeader('Attendance %'), FACULTY).field, 'attendance_pct');
  assert.equal(matchHeader(normalizeHeader('Classes Held'), FACULTY).field, 'attendance_total');
  return true;
});

// 02 --------------------------------------------------- enrollment aliases
check('Excel QA 02: every enrollment dialect reaches the enrollment field', async () => {
  for (const header of ['Roll No', 'USN', 'Registration No', 'Seat No.', 'Enrolment', 'Regd No']) {
    const match = matchHeader(normalizeHeader(header), FACULTY);
    assert.equal(match.field, 'enrollment_number', `header "${header}" did not map to enrollment`);
  }
  return true;
});

// 03 ------------------------------------------------ assignment expansion
check('Excel QA 03: assignments expand A1..A20 and out-of-range values stay unmapped', async () => {
  assert.equal(matchHeader(normalizeHeader('Assignment 3'), FACULTY).field, 'A3');
  assert.equal(matchHeader(normalizeHeader('ass 2'), FACULTY).field, 'A2');
  assert.equal(matchHeader(normalizeHeader('A20'), FACULTY).field, 'A20');
  assert.equal(matchHeader(normalizeHeader('A21'), FACULTY).field, null);
  return true;
});

// 04 ----------------------------------------------------------- alias trap
check('Excel QA 04: “Totally Unknown KPI” is never mistaken for Total attendance', async () => {
  assert.equal(normalizeHeader('Totally Unknown KPI'), 'totally unknown kpi');
  assert.equal(matchHeader('totally unknown kpi', FACULTY).field, null);
  assert.equal(matchHeader('total classes held', FACULTY).field, 'attendance_total');
  return true;
});

// 05 -------------------------------------------------------- numeric coercion
check('Excel QA 05: numeric coercion accepts numbers, commas and percent signs; rejects text', async () => {
  assert.deepEqual(coerceValue('number', 85), { ok: true, value: 85 });
  assert.deepEqual(coerceValue('number', '1,234'), { ok: true, value: 1234 });
  assert.deepEqual(coerceValue('number', '12.5'), { ok: true, value: 12.5 });
  assert.deepEqual(coerceValue('percent', '85%'), { ok: true, value: 85 });
  assert.deepEqual(coerceValue('number', '-'), { ok: true, value: null });
  assert.deepEqual(coerceValue('number', ''), { ok: true, value: null });
  assert.equal(coerceValue('number', 'abc').ok, false);
  return true;
});

// 06 -------------------------------------------------------- boolean coercion
check('Excel QA 06: fees/dues booleans accept paid, yes, cleared, pending and no', async () => {
  for (const raw of ['paid', 'YES', 'Cleared', 'nil', 'true', '1']) {
    assert.deepEqual(coerceValue('boolean', raw), { ok: true, value: true }, `"${raw}" should be true`);
  }
  for (const raw of ['pending', 'Due', 'NO', 'false', '0', 'outstanding']) {
    assert.deepEqual(coerceValue('boolean', raw), { ok: true, value: false }, `"${raw}" should be false`);
  }
  assert.deepEqual(coerceValue('boolean', ''), { ok: true, value: null });
  assert.equal(coerceValue('boolean', 'maybe').ok, false);
  return true;
});

// 07 ------------------------------------------------------ header detection
check('Excel QA 07: decorative title rows are skipped to find the real header row', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['ABC College of Engineering', null, null],
      [null, null, null],
      ['Roll No', 'Student Name', 'MST 1'],
      ['23AID001', 'Aarav Sharma', 22],
    ],
  }]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  const sheet = inspection.sheets[0];
  assert.equal(sheet.headerRowIndex, 2);
  assert.equal(sheet.rawHeaders[0], 'Roll No');
  assert.equal(sheet.rows.length, 1);
  assert.equal(sheet.rows[0].enrollment, '23AID001');
  return true;
});

// 08 ------------------------------------------------------------ blank rows
check('Excel QA 08: blank and decorative rows are counted but never treated as students', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Roll No', 'Student Name', 'MST 1'],
      ['23AID001', 'Aarav', 20],
      [null, null, null],
      ['23AID002', 'Riya', 21],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, FACULTY).sheets[0];
  assert.equal(sheet.stats.blankRows, 1);
  assert.equal(sheet.stats.dataRows, 2);
  assert.deepEqual(sheet.rows.map((r) => r.enrollment), ['23AID001', '23AID002']);
  return true;
});

// 09 ------------------------------------------------------- duplicate rows
check('Excel QA 09: duplicate enrollment rows keep the first and flag later sheet rows', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Roll No', 'MST 1'],
      ['23AID001', 20],
      ['23AID001', 25],
      ['23AID002', 18],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, FACULTY).sheets[0];
  assert.deepEqual(sheet.duplicateEnrollmentRows, [3]);
  assert.equal(sheet.rows.length, 3);
  return true;
});

// 10 ------------------------------------------------------- unknown column
check('Excel QA 10: an unmapped column forces the confirmation mapping step', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Roll No', 'Student Name', 'Totally Unknown KPI'],
      ['23AID001', 'Aarav', 'X'],
    ],
  }]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  assert.equal(inspection.needsManualMapping, true);
  const unknown = inspection.sheets[0].proposed.find((p) => p.rawHeader === 'Totally Unknown KPI');
  assert.equal(unknown?.field, null);
  return true;
});

// 11 ------------------------------------------------------ no enrollment
check('Excel QA 11: a workbook without an enrollment column is flagged, never guessed', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [['Subject Code', 'Marks'], ['BCS301', 20]],
  }]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  assert.equal(inspection.needsManualMapping, true);
  assert.equal(inspection.sheets[0].stats.hasEnrollmentColumn, false);
  assert.equal(inspection.bestSheetIndex, 0);
  return true;
});

// 12 ----------------------------------------------------------- best sheet
check('Excel QA 12: the best sheet is the one with an enrollment column and most data rows', async () => {
  const buffer = workbook([
    { name: 'Notes', rows: [['Topic', 'Owner'], ['No dues', 'Office']] },
    {
      name: 'Roster',
      rows: [
        ['Roll No', 'Student Name'],
        ['23AID001', 'Aarav'],
        ['23AID002', 'Riya'],
        ['23AID003', 'Karan'],
      ],
    },
  ]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  assert.equal(inspection.sheetCount, 2);
  assert.equal(inspection.bestSheetIndex, 1);
  assert.equal(inspection.sheets[1].sheetName, 'Roster');
  assert.equal(inspection.totalDataRows, 4);
  return true;
});

// 13 ------------------------------------------------------- sheet fallback
check('Excel QA 13: when no sheet has enrollment data, the first readable sheet is the fallback', async () => {
  const buffer = workbook([
    { name: 'One', rows: [['Topic', 'Value'], ['A', 1]] },
    { name: 'Two', rows: [['Topic', 'Value'], ['B', 2]] },
  ]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  assert.equal(inspection.bestSheetIndex, 0);
  assert.equal(inspection.needsManualMapping, true);
  return true;
});

// 14 ------------------------------------------------------------ TG scope
check('Excel QA 14: TG scope maps ERP attendance, fees, all four dues heads and remarks', async () => {
  const headers: Array<[string, string]> = [
    ['Roll No', 'enrollment_number'],
    ['Overall Attendance %', 'erp_attendance_pct'],
    ['Fees Status', 'fees_cleared'],
    ['Library Dues', 'library_dues'],
    ['Hostel Dues', 'hostel_dues'],
    ['Transport Dues', 'transport_dues'],
    ['Other Dues', 'other_dues'],
    ['TG Remarks', 'tg_remarks'],
  ];
  for (const [header, field] of headers) {
    assert.equal(matchHeader(normalizeHeader(header), TG).field, field, `TG header "${header}"`);
  }
  const buffer = workbook([{
    name: 'TG',
    rows: [
      headers.map(([header]) => header),
      ['23AID001', '85%', 'Paid', 0, 0, 0, 0, 'Cleared'],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, TG).sheets[0];
  assert.equal(sheet.stats.hasEnrollmentColumn, true);
  assert.equal(sheet.stats.unmappedColumns, 0);
  return true;
});

// 15 --------------------------------------------------- TG scope isolation
check('Excel QA 15: TG scope never maps faculty-only subject columns', async () => {
  assert.equal(matchHeader(normalizeHeader('MST 1'), TG).field, null);
  assert.equal(matchHeader(normalizeHeader('Assignment 3'), TG).field, null);
  assert.equal(
    fieldsForScope(TG).some((f) => ['MST1', 'MST2', 'ASSIGNMENT_SET'].includes(f.field)),
    false
  );
  return true;
});

// 16 -------------------------------------------------------- confirmed harvest
check('Excel QA 16: harvest uses the confirmed mapping and drops enrollment/IGNORE columns', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Roll No', 'Student Name', 'MST 1', 'Unknown'],
      [' 23aid001 ', 'Aarav', 22, 'ignored'],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, FACULTY).sheets[0];
  const rows = harvest(sheet, { 0: 'enrollment_number', 1: 'student_name', 2: 'MST1', 3: 'IGNORE' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rowNumber, 2);
  assert.equal(rows[0].enrollment, '23AID001');
  assert.deepEqual(rows[0].fields, { student_name: 'Aarav', MST1: 22 });
  return true;
});

// 17 -------------------------------------------------------- manual remapping
check('Excel QA 17: a manually mapped unknown column is harvested under its chosen field', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Code', 'Roll No', 'MST 1'],
      ['C1', '23AID002', 19],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, FACULTY).sheets[0];
  const rows = harvest(sheet, { 0: 'MST2', 1: 'enrollment_number', 2: 'MST1' });
  assert.equal(rows[0].enrollment, '23AID002');
  assert.deepEqual(rows[0].fields, { MST2: 'C1', MST1: 19 });
  return true;
});

// 18 ---------------------------------------------------- enrollment hygiene
check('Excel QA 18: enrollment values are trimmed and uppercased for stable matching', async () => {
  const buffer = workbook([{
    name: 'Marks',
    rows: [
      ['Roll No', 'MST 1'],
      [' 23aid009 ', 17],
    ],
  }]);
  const sheet = inspectWorkbook(buffer, FACULTY).sheets[0];
  assert.equal(sheet.rows[0].enrollment, '23AID009');
  const rows = harvest(sheet, { 0: 'enrollment_number', 1: 'MST1' });
  assert.equal(rows[0].enrollment, '23AID009');
  return true;
});

// 19 ------------------------------------------------------------ file hash
check('Excel QA 19: file hashing is deterministic SHA-256 and changes with content', async () => {
  const one = workbook([{ name: 'Marks', rows: [['Roll No', 'MST 1'], ['23AID001', 20]] }]);
  const two = workbook([{ name: 'Marks', rows: [['Roll No', 'MST 1'], ['23AID001', 21]] }]);
  const first = inspectWorkbook(one, FACULTY);
  const again = inspectWorkbook(one, FACULTY);
  const other = inspectWorkbook(two, FACULTY);
  assert.match(first.hash, /^[0-9a-f]{64}$/);
  assert.equal(first.hash, again.hash);
  assert.notEqual(first.hash, other.hash);
  return true;
});

// 20 ----------------------------------------------------------- empty sheet
check('Excel QA 20: empty sheets are ignored when choosing the best sheet', async () => {
  const buffer = workbook([
    { name: 'Empty', rows: [[null, null]] },
    { name: 'Marks', rows: [['Roll No', 'MST 1'], ['23AID001', 20]] },
  ]);
  const inspection = inspectWorkbook(buffer, FACULTY);
  assert.equal(inspection.sheetCount, 1);
  assert.equal(inspection.sheets[0].sheetName, 'Marks');
  assert.equal(inspection.bestSheetIndex, 1);

  const emptyOnly = inspectWorkbook(workbook([{ name: 'Empty', rows: [[null, null]] }]), FACULTY);
  assert.equal(emptyOnly.sheetCount, 0);
  assert.equal(emptyOnly.bestSheetIndex, -1);
  return true;
});

// 21 --------------------------------------------------------- unsupported file
check('Excel QA 21: a corrupt workbook buffer fails with a controlled UNSUPPORTED_FILE error', async () => {
  // SheetJS is intentionally lenient with plain text (it can interpret CSV-like
  // input), so the unsupported-file path is exercised with a corrupt ZIP header.
  assert.throws(
    () => inspectWorkbook(Buffer.from('PK\u0003\u0004corrupt-xlsx-payload'), FACULTY),
    /UNSUPPORTED_FILE/
  );
  return true;
});

// ------------------------------------------------------------------ runner ---
const results: string[] = [];
let failures = 0;
for (const c of cases) {
  try {
    const ok = await c.run();
    results.push(ok === true ? `✓ ${c.name}` : `✗ ${c.name} — ${ok}`);
    if (ok !== true) failures++;
  } catch (err: any) {
    failures++;
    results.push(`✗ ${c.name} — threw: ${err?.message ?? err}`);
  }
}
for (const line of results) console.log(line);
console.log(`\n${cases.length - failures}/${cases.length} passed`);
process.exit(failures === 0 ? 0 : 1);
