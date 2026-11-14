/**
 * Excel header dictionary regression tests (pure, no DB).
 *
 * Guards the mapping rules that decide which workbook column feeds which
 * canonical field. `Total Held` must be attendance_total and `Total Present`
 * must be attendance_present in both scopes; before this was pinned, the
 * greedy /^total\b/ alias sent `Total Present` to attendance_total and every
 * real faculty workbook was rejected as a duplicate column.
 */
import { matchHeader, normalizeHeader } from '../services/excelEngine/dictionary.js';

const cases: Array<{ name: string; run: () => string | true }> = [];
let failures = 0;

function check(name: string, run: () => string | true): void {
  cases.push({ name, run });
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function faculty(header: string): string | null {
  return matchHeader(normalizeHeader(header), 'FACULTY_SUBJECT').field;
}

function tg(header: string): string | null {
  return matchHeader(normalizeHeader(header), 'TG_OVERALL').field;
}

check('Total Held maps to subject attendance total', () => {
  expect(faculty('Total Held') === 'attendance_total', `got ${faculty('Total Held')}`);
  return true;
});

check('Total Present maps to subject attendance present (not total)', () => {
  expect(faculty('Total Present') === 'attendance_present', `got ${faculty('Total Present')}`);
  return true;
});

check('Present and Total Classes aliases resolve distinctly', () => {
  expect(faculty('Present') === 'attendance_present', `Present got ${faculty('Present')}`);
  expect(faculty('Total Classes') === 'attendance_total', `Total Classes got ${faculty('Total Classes')}`);
  expect(faculty('Classes Held') === 'attendance_total', `Classes Held got ${faculty('Classes Held')}`);
  return true;
});

check('ERP attendance headers map in the TG scope', () => {
  expect(tg('Total Held') === 'erp_attendance_total', `got ${tg('Total Held')}`);
  expect(tg('Total Present') === 'erp_attendance_present', `got ${tg('Total Present')}`);
  expect(tg('Overall Total') === 'erp_attendance_total', `got ${tg('Overall Total')}`);
  expect(tg('Overall Present') === 'erp_attendance_present', `got ${tg('Overall Present')}`);
  return true;
});

check('Assignments expand to A1..A20 and ignore unrelated text', () => {
  expect(faculty('Assignment 1') === 'A1', `Assignment 1 got ${faculty('Assignment 1')}`);
  expect(faculty('A12') === 'A12', `A12 got ${faculty('A12')}`);
  expect(faculty('Assignment 21') === null, `Assignment 21 should not expand`);
  expect(faculty('Quiz Score') === null, `Quiz Score should be unmapped`);
  return true;
});

check('Header normalization is stable across punctuation and case', () => {
  expect(normalizeHeader('  TOTAL   PRESENT!! ') === 'total present', normalizeHeader('  TOTAL   PRESENT!! '));
  expect(faculty('TOTAL PRESENT!!') === 'attendance_present', `got ${faculty('TOTAL PRESENT!!')}`);
  return true;
});

for (const c of cases) {
  try {
    const outcome = c.run();
    if (outcome === true) {
      console.log(`✓ ${c.name}`);
    } else {
      failures++;
      console.log(`✗ ${c.name} — ${outcome}`);
    }
  } catch (err) {
    failures++;
    console.log(`✗ ${c.name} — ${(err as Error).message}`);
  }
}

console.log(`\n${cases.length - failures}/${cases.length} dictionary checks passed.`);
if (failures > 0) process.exit(1);
