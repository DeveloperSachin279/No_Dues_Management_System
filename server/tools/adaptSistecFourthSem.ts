/**
 * Adapter: SISTec 4th-semester raw MST report → NDMS master workbook + faculty workbooks.
 *
 * The raw report is a whole-class workbook (one sheet per subject, sections mixed
 * in column D) with MST totals out of 70, attendance percentages and five
 * 20-mark assignments. NDMS imports one subject×section workbook at a time and
 * expects MST marks out of the subject policy maximum (25), attendance % and
 * A1..A5.
 *
 * This tool is a migration bridge, not a hidden automatic import:
 *   - MST total out of 70 is scaled proportionally to 25;
 *   - attendance uses the overall "Att. %" column;
 *   - A1..A5(20) become Assignment 1..5; "A"/blank becomes 0 (not submitted);
 *   - the raw section column ("Online /Offline", values A/B) splits the class.
 *
 * Run:
 *   node --import tsx server/tools/adaptSistecFourthSem.ts --file "C:/path/report.xlsx"
 *
 * Outputs:
 *   import-real-4th-sem/master-data.xlsx
 *   import-real-4th-sem/faculty/<subject>-<section>.xlsx
 *   import-real-4th-sem/manifest.json
 */
import fs from 'fs';
import path from 'path';
import XLSX from 'xlsx';

const SUBJECT_NAMES: Record<string, string> = {
  AD401: 'Engineering Mathematics-III',
  AD402: 'Database Management Systems',
  AD403: 'Software Engineering with Agile Methodology',
  AD404: 'Data Science',
  AD405: 'Operating Systems',
  AD406: 'AD-406 (lab / attendance only in source)',
};

const SETTINGS = {
  departmentCode: 'SISTEC',
  departmentName: 'CSE-Artificial Intelligence & Data Science',
  session: '2025-26',
  semester: 4,
  minAttendancePct: 75,
  minMstMarks: 10,          // 40% of the scaled 25-mark MST
  maxMstMarks: 25,
  requiredAssignments: 5,
  assignmentCompletionPct: 100,
  mstCalcMethod: 'BEST',
};

const SECTION_A_COUNT_EXPECTED = 73;
const SECTION_B_COUNT_EXPECTED = 71;

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((v) => v.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return undefined;
}

function normalize(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9% ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface RawStudent {
  enrollment: string;
  name: string;
  section: 'A' | 'B';
}

interface SubjectSheet {
  code: string;
  sheetName: string;
  headerRow: number;
  enrollmentCol: number;
  nameCol: number;
  sectionCol: number;
  attendanceCol: number | null;
  mst70Col: number | null;
  assignmentCols: number[];
  rowsByEnrollment: Map<string, any[]>;
}

function findHeaderRow(rows: any[][]): number {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    if ((rows[i] || []).some((cell) => normalize(cell).startsWith('enrollment'))) return i;
  }
  throw new Error('Could not find a header row containing "Enrollment No".');
}

function columnIndex(headerRow: any[], predicate: (normalized: string) => boolean): number {
  for (let i = 0; i < headerRow.length; i++) {
    if (predicate(normalize(headerRow[i]))) return i;
  }
  return -1;
}

function parseSheet(workbookName: string, sheetName: string, sheet: XLSX.WorkSheet): SubjectSheet {
  const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
  const headerRowIndex = findHeaderRow(rows);
  const header = rows[headerRowIndex] || [];

  const enrollmentCol = columnIndex(header, (h) => h.startsWith('enrollment'));
  const nameCol = columnIndex(header, (h) => h === 'student name');
  const sectionCol = columnIndex(header, (h) => h.startsWith('online'));
  const mst70Col = columnIndex(header, (h) => /^total\s*70$/.test(h));

  // "Att. %" sits in the grouped header row above the data header.
  let attendanceCol: number | null = null;
  for (const candidate of [rows[headerRowIndex - 1] || [], rows[headerRowIndex - 2] || []]) {
    const idx = columnIndex(candidate, (h) => h === 'att %');
    if (idx >= 0) { attendanceCol = idx; break; }
  }
  if (attendanceCol === null) {
    // AD-406 has the grouped header one row higher but same column layout.
    const idx = columnIndex(header, (h) => /^att %/.test(h));
    if (idx >= 0) attendanceCol = idx;
  }

  const assignmentCols: number[] = [];
  for (let i = 0; i < header.length; i++) {
    const m = /^a(\d+) 20$/.exec(normalize(header[i]));
    if (m) assignmentCols[Number(m[1]) - 1] = i;
  }

  const rowsByEnrollment = new Map<string, any[]>();
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const enrollment = String(row[enrollmentCol] ?? '').trim().toUpperCase();
    if (!enrollment || enrollment === 'ENROLLMENT NO') continue;
    if (!/^[A-Z0-9]{6,}$/.test(enrollment)) continue;
    if (rowsByEnrollment.has(enrollment)) {
      throw new Error(`${sheetName}: duplicate enrollment ${enrollment}`);
    }
    rowsByEnrollment.set(enrollment, row);
  }

  if (rowsByEnrollment.size === 0) throw new Error(`${sheetName}: no student rows found`);
  const code = sheetName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!SUBJECT_NAMES[code]) throw new Error(`Unknown subject sheet "${sheetName}" (${code}).`);

  return {
    code,
    sheetName,
    headerRow: headerRowIndex,
    enrollmentCol,
    nameCol,
    sectionCol,
    attendanceCol,
    mst70Col: mst70Col >= 0 ? mst70Col : null,
    assignmentCols,
    rowsByEnrollment,
  };
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/[,\s%]+/g, ''));
  return Number.isFinite(n) ? n : null;
}

function numberOrNull(value: unknown): number | null {
  const n = toNumber(value);
  return n === null ? null : Math.round(n * 100) / 100;
}

function main(): void {
  const file = arg('file');
  if (!file) {
    console.error('Usage: node --import tsx server/tools/adaptSistecFourthSem.ts --file "<report.xlsx>"');
    process.exit(1);
  }
  const sourcePath = path.resolve(file);
  if (!fs.existsSync(sourcePath)) {
    console.error(`Source workbook not found: ${sourcePath}`);
    process.exit(1);
  }
  const outDir = path.resolve(arg('out') || 'import-real-4th-sem');
  fs.mkdirSync(path.join(outDir, 'faculty'), { recursive: true });

  const workbook = XLSX.readFile(sourcePath, { cellDates: false });
  const subjectSheets = workbook.SheetNames
    .map((name) => ({ name, sheet: workbook.Sheets[name] }))
    .filter(({ name }) => /^AD[_-]?40[1-6]$/i.test(name.replace(/\s+/g, '')))
    .map(({ name, sheet }) => parseSheet(sourcePath, name.trim(), sheet));

  if (subjectSheets.length !== 6) {
    throw new Error(`Expected 6 AD-40x sheets, found ${subjectSheets.length}: ${subjectSheets.map((s) => s.sheetName).join(', ')}`);
  }

  // ---- Roster + section consistency (first sheet is authoritative)
  const first = subjectSheets[0];
  const roster: RawStudent[] = [];
  for (const [enrollment, row] of first.rowsByEnrollment) {
    const name = String(row[first.nameCol] ?? '').trim();
    const rawSection = String(row[first.sectionCol] ?? '').trim().toUpperCase();
    if (rawSection !== 'A' && rawSection !== 'B') {
      throw new Error(`${first.sheetName}: ${enrollment} has unexpected section "${rawSection}"`);
    }
    roster.push({ enrollment, name, section: rawSection });
  }
  roster.sort((a, b) => a.enrollment.localeCompare(b.enrollment));

  for (const subject of subjectSheets) {
    for (const student of roster) {
      const row = subject.rowsByEnrollment.get(student.enrollment);
      if (!row) throw new Error(`${subject.sheetName}: missing student ${student.enrollment}`);
      const section = String(row[subject.sectionCol] ?? '').trim().toUpperCase();
      if (section !== student.section) {
        throw new Error(`${subject.sheetName}: section mismatch for ${student.enrollment} (${section} vs ${student.section})`);
      }
    }
    if (subject.rowsByEnrollment.size !== roster.length) {
      throw new Error(`${subject.sheetName}: ${subject.rowsByEnrollment.size} rows vs roster ${roster.length}`);
    }
  }

  const sectionCounts = {
    A: roster.filter((s) => s.section === 'A').length,
    B: roster.filter((s) => s.section === 'B').length,
  };
  if (sectionCounts.A !== SECTION_A_COUNT_EXPECTED || sectionCounts.B !== SECTION_B_COUNT_EXPECTED) {
    throw new Error(`Unexpected section counts: ${JSON.stringify(sectionCounts)}`);
  }

  // ---- Master workbook
  const wb = XLSX.utils.book_new();
  const settingsRows: any[][] = [
    ['Setting', 'Value'],
    ['Department Code', SETTINGS.departmentCode],
    ['Department Name', SETTINGS.departmentName],
    ['Session', SETTINGS.session],
    ['Semester', SETTINGS.semester],
    ['Min Attendance Pct', SETTINGS.minAttendancePct],
    ['Min MST Marks', SETTINGS.minMstMarks],
    ['Max MST Marks', SETTINGS.maxMstMarks],
    ['Required Assignments', SETTINGS.requiredAssignments],
    ['Assignment Completion Pct', SETTINGS.assignmentCompletionPct],
    ['MST Calc Method', SETTINGS.mstCalcMethod],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(settingsRows), 'Settings');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Full Name', 'Username', 'Email'],
    ['HOD CSE-AIDS', 'hod.sistec', 'hod.sistec@sistec.edu.in'],
  ]), 'HOD');

  const facultyRows: any[][] = [
    ['Employee ID', 'Full Name', 'Email', 'Designation', 'Roles', 'TG Sections', 'Status'],
  ];
  const subjectCodes = subjectSheets.map((s) => s.code).sort();
  subjectCodes.forEach((code, i) => {
    const n = i + 1;
    facultyRows.push([
      `SISTEC-F0${n}`,
      `Faculty ${code}`,
      `sistec.f0${n}@sistec.edu.in`,
      'Assistant Professor',
      n === 1 ? 'FACULTY,TG' : n === 2 ? 'FACULTY,TG' : 'FACULTY',
      n === 1 ? 'A' : n === 2 ? 'B' : '',
      'ACTIVE',
    ]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(facultyRows), 'Faculty');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Section', 'Semester', 'Session'],
    ['A', SETTINGS.semester, SETTINGS.session],
    ['B', SETTINGS.semester, SETTINGS.session],
  ]), 'Sections');

  const subjectRows: any[][] = [['Subject Code', 'Subject Name', 'Credits', 'Semester', 'Session']];
  for (const code of subjectCodes) {
    subjectRows.push([code, SUBJECT_NAMES[code], 4, SETTINGS.semester, SETTINGS.session]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(subjectRows), 'Subjects');

  const assignmentRows: any[][] = [['Subject Code', 'Section', 'Employee ID']];
  for (let i = 0; i < subjectCodes.length; i++) {
    const employeeId = `SISTEC-F0${i + 1}`;
    assignmentRows.push([subjectCodes[i], 'A', employeeId]);
    assignmentRows.push([subjectCodes[i], 'B', employeeId]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(assignmentRows), 'Assignments');

  const studentRows: any[][] = [['Enrollment Number', 'Full Name', 'Email', 'Phone', 'Section', 'Status']];
  for (const student of roster) {
    studentRows.push([
      student.enrollment,
      student.name,
      `${student.enrollment.toLowerCase()}@sistec.edu.in`,
      '',
      student.section,
      'ACTIVE',
    ]);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(studentRows), 'Students');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['NDMS master data generated from a raw SISTec 4th-semester MST report.'],
    ['These are test/migration values, not an official institutional master record.'],
    ['Subjects: ' + subjectCodes.join(', ')],
    ['Sections: A (' + sectionCounts.A + ' students), B (' + sectionCounts.B + ' students)'],
    ['Faculty are generic test accounts (SISTEC-F01..F06); replace with real staff before production.'],
    ['MST total out of 70 is scaled to 25; policy min MST is 10/25 (40%).'],
    ['Assignments A1..A5(20) are imported; POD/lab/CO/unit columns are intentionally ignored.'],
  ]), 'Instructions');

  const masterPath = path.join(outDir, 'master-data.xlsx');
  XLSX.writeFile(wb, masterPath);

  // ---- Per-subject × section faculty workbooks
  const manifest: {
    source: string;
    generatedAt: string;
    settings: typeof SETTINGS;
    sections: Record<string, number>;
    students: number;
    subjects: Array<{ code: string; name: string; mst70: boolean; assignments: number }>;
    workbooks: Array<{ subject: string; section: string; file: string; rows: number }>;
  } = {
    source: sourcePath,
    generatedAt: new Date().toISOString(),
    settings: SETTINGS,
    sections: sectionCounts,
    students: roster.length,
    subjects: [],
    workbooks: [],
  };

  for (const subject of subjectSheets.slice().sort((a, b) => a.code.localeCompare(b.code))) {
    manifest.subjects.push({
      code: subject.code,
      name: SUBJECT_NAMES[subject.code],
      mst70: subject.mst70Col !== null,
      assignments: subject.assignmentCols.length,
    });

    for (const section of ['A', 'B'] as const) {
      const students = roster.filter((s) => s.section === section);
      const header = ['Enrollment No.', 'Student Name'];
      if (subject.mst70Col !== null) header.push('MST 1');
      if (subject.attendanceCol !== null) header.push('Attendance %');
      for (let a = 1; a <= subject.assignmentCols.length; a++) header.push(`Assignment ${a}`);

      const rows: any[][] = [header];
      for (const student of students) {
        const src = subject.rowsByEnrollment.get(student.enrollment)!;
        const out: any[] = [student.enrollment, student.name];
        if (subject.mst70Col !== null) {
          const total70 = numberOrNull(src[subject.mst70Col]);
          out.push(total70 === null ? null : Math.round((total70 / 70) * 25 * 100) / 100);
        }
        if (subject.attendanceCol !== null) {
          out.push(numberOrNull(src[subject.attendanceCol]));
        }
        for (const col of subject.assignmentCols) {
          const value = src[col];
          const n = toNumber(value);
          out.push(n === null ? 0 : Math.round(n * 100) / 100);
        }
        rows.push(out);
      }

      const sheet = XLSX.utils.aoa_to_sheet(rows);
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, `${subject.code}-${section}`.slice(0, 31));
      const fileName = `${subject.code}-${section}.xlsx`;
      XLSX.writeFile(book, path.join(outDir, 'faculty', fileName));
      manifest.workbooks.push({ subject: subject.code, section, file: `faculty/${fileName}`, rows: rows.length - 1 });
    }
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`✓ Master workbook: ${masterPath}`);
  console.log(`✓ Faculty workbooks: ${path.join(outDir, 'faculty')} (${manifest.workbooks.length} files)`);
  console.log(`  Students: ${roster.length} (A=${sectionCounts.A}, B=${sectionCounts.B})`);
  console.log(`  Subjects: ${subjectCodes.join(', ')}`);
}

try {
  main();
} catch (err) {
  console.error('✗ Adapter failed:', (err as Error).message);
  process.exit(1);
}
