/**
 * Adapter: SISTec 5th-semester Google Sheet / Workbook → NDMS master workbook + faculty workbooks.
 *
 * Supports dynamic subject sheets (AD-501..AD-508, future AD-507, etc.).
 * Maps:
 *   - MST total out of 70 scaled proportionally to 25
 *   - Attendance percentage from "Att. %"
 *   - A1..A5 from "A1(20)".."A5(20)"
 *   - Section from "Online /Offline" (A / B)
 */
import fs from 'fs';
import path from 'path';
import XLSX from 'xlsx';

const SUBJECT_NAMES_DEFAULT: Record<string, string> = {
  AD501: 'Theory of Computation',
  AD502: 'Machine Learning',
  AD503: 'Internet and Web Technology',
  AD504: 'Management Information Software',
  AD506: 'Linux Lab Records',
  AD507: 'Industry Training / Activities',
  AD508: 'Project Submissions',
};

const SETTINGS = {
  departmentCode: 'SISTEC',
  departmentName: 'CSE-Artificial Intelligence & Data Science',
  session: '2026-27',
  semester: 5,
  minAttendancePct: 75,
  minMstMarks: 10,
  maxMstMarks: 25,
  requiredAssignments: 5,
  assignmentCompletionPct: 100,
  mstCalcMethod: 'BEST',
};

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
  name: string;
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

function parseSheet(sheetName: string, sheet: XLSX.WorkSheet): SubjectSheet {
  const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
  const headerRowIndex = findHeaderRow(rows);
  const header = rows[headerRowIndex] || [];

  const enrollmentCol = columnIndex(header, (h) => h.startsWith('enrollment'));
  const nameCol = columnIndex(header, (h) => h === 'student name');
  const sectionCol = columnIndex(header, (h) => h.startsWith('online'));
  const mst70Col = columnIndex(header, (h) => /total\s*70/i.test(h));

  // "Att. %" sits in the grouped header row above the data header or in row 3
  let attendanceCol: number | null = null;
  for (const candidate of [rows[headerRowIndex - 1] || [], rows[headerRowIndex - 2] || []]) {
    const idx = columnIndex(candidate, (h) => h === 'att %');
    if (idx >= 0) { attendanceCol = idx; break; }
  }
  if (attendanceCol === null) {
    const idx = columnIndex(header, (h) => /^att %/i.test(h));
    if (idx >= 0) attendanceCol = idx;
  }
  if (attendanceCol === null) {
    // Try PR attendance if lab
    for (const candidate of [rows[headerRowIndex - 1] || [], header]) {
      const idx = columnIndex(candidate, (h) => /att % pr/i.test(h));
      if (idx >= 0) { attendanceCol = idx; break; }
    }
  }

  const assignmentCols: number[] = [];
  for (let i = 0; i < header.length; i++) {
    const m = /^a(\d+) 20/i.exec(normalize(header[i]));
    if (m) assignmentCols[Number(m[1]) - 1] = i;
  }

  const rowsByEnrollment = new Map<string, any[]>();
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const enrollment = String(row[enrollmentCol] ?? '').trim().toUpperCase();
    if (!enrollment || enrollment === 'ENROLLMENT NO') continue;
    if (!/^[A-Z0-9]{6,}$/.test(enrollment)) continue;
    if (rowsByEnrollment.has(enrollment)) {
      continue; // Skip duplicate rows if any
    }
    rowsByEnrollment.set(enrollment, row);
  }

  // Derive standard code (e.g. AD_501 -> AD501, AD_503AD_505 -> AD503)
  let cleanCode = sheetName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (cleanCode.startsWith('AD503')) cleanCode = 'AD503';
  if (!cleanCode.startsWith('AD')) cleanCode = 'AD' + cleanCode;

  // Extract subject title from row 0 if available
  let subjectTitle = SUBJECT_NAMES_DEFAULT[cleanCode] || `${cleanCode} Subject`;
  if (rows[0] && rows[0][0] && typeof rows[0][0] === 'string' && rows[0][0].trim().length > 3) {
    const candidate = rows[0][0].trim();
    if (!candidate.toLowerCase().includes('sagar') && !candidate.toLowerCase().includes('department')) {
      subjectTitle = candidate;
    }
  }

  return {
    code: cleanCode,
    name: subjectTitle,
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

export function generate5thSemMaster(sourceFile: string, outDir: string): void {
  const sourcePath = path.resolve(sourceFile);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source workbook not found: ${sourcePath}`);
  }
  fs.mkdirSync(path.join(outDir, 'faculty'), { recursive: true });

  const workbook = XLSX.readFile(sourcePath, { cellDates: false });
  const subjectSheets = workbook.SheetNames
    .filter((name) => /AD[_-]?5\d\d/i.test(name.replace(/\s+/g, '')))
    .map((name) => parseSheet(name.trim(), workbook.Sheets[name]));

  if (subjectSheets.length === 0) {
    throw new Error(`No 5th semester AD-5xx sheets found in ${sourcePath}`);
  }

  // Roster authoritative from first sheet with most students
  const largestSheet = subjectSheets.slice().sort((a, b) => b.rowsByEnrollment.size - a.rowsByEnrollment.size)[0];
  const roster: RawStudent[] = [];
  for (const [enrollment, row] of largestSheet.rowsByEnrollment) {
    const name = String(row[largestSheet.nameCol] ?? '').trim();
    const rawSection = String(row[largestSheet.sectionCol] ?? '').trim().toUpperCase();
    const section = (rawSection === 'B' ? 'B' : 'A') as 'A' | 'B';
    roster.push({ enrollment, name, section });
  }
  roster.sort((a, b) => a.enrollment.localeCompare(b.enrollment));

  const sectionCounts = {
    A: roster.filter((s) => s.section === 'A').length,
    B: roster.filter((s) => s.section === 'B').length,
  };

  // Master Workbook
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
  for (const s of subjectSheets) {
    subjectRows.push([s.code, s.name, s.code === 'AD506' ? 2 : 4, SETTINGS.semester, SETTINGS.session]);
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
    ['NDMS master data generated from live SISTec 5th-semester Google Sheet.'],
    ['Subjects: ' + subjectCodes.join(', ')],
    ['Sections: A (' + sectionCounts.A + ' students), B (' + sectionCounts.B + ' students)'],
    ['Includes student 0187AS241120 SACHIN LODHI in Section B'],
  ]), 'Instructions');

  const masterPath = path.join(outDir, 'master-data.xlsx');
  XLSX.writeFile(wb, masterPath);

  // Faculty split workbooks for Excel sync fallback
  const manifest = {
    source: sourcePath,
    generatedAt: new Date().toISOString(),
    settings: SETTINGS,
    sections: sectionCounts,
    students: roster.length,
    subjects: subjectSheets.map((s) => ({ code: s.code, name: s.name })),
    workbooks: [] as any[],
  };

  for (const subject of subjectSheets) {
    for (const section of ['A', 'B'] as const) {
      const students = roster.filter((s) => s.section === section);
      const header = ['Enrollment No.', 'Student Name'];
      if (subject.mst70Col !== null) header.push('MST 1');
      if (subject.attendanceCol !== null) header.push('Attendance %');
      for (let a = 1; a <= Math.max(subject.assignmentCols.length, 5); a++) header.push(`Assignment ${a}`);

      const rows: any[][] = [header];
      for (const student of students) {
        const src = subject.rowsByEnrollment.get(student.enrollment);
        const out: any[] = [student.enrollment, student.name];
        if (src) {
          if (subject.mst70Col !== null) {
            const total70 = numberOrNull(src[subject.mst70Col]);
            out.push(total70 === null ? null : Math.round((total70 / 70) * 25 * 100) / 100);
          }
          if (subject.attendanceCol !== null) {
            out.push(numberOrNull(src[subject.attendanceCol]));
          }
          for (let a = 0; a < 5; a++) {
            const col = subject.assignmentCols[a];
            if (col !== undefined && src[col] !== undefined) {
              const val = toNumber(src[col]);
              out.push(val === null ? 0 : Math.round(val * 100) / 100);
            } else {
              out.push(0);
            }
          }
        } else {
          out.push(null, null, 0, 0, 0, 0, 0);
        }
        rows.push(out);
      }

      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), `${subject.code}-${section}`.slice(0, 31));
      const fileName = `${subject.code}-${section}.xlsx`;
      XLSX.writeFile(book, path.join(outDir, 'faculty', fileName));
      manifest.workbooks.push({ subject: subject.code, section, file: `faculty/${fileName}`, rows: rows.length - 1 });
    }
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`✓ Master workbook written to: ${masterPath}`);
  console.log(`✓ Manifest written to: ${path.join(outDir, 'manifest.json')}`);
  console.log(`  Subjects detected (${subjectSheets.length}): ${subjectSheets.map((s) => s.code).join(', ')}`);
  console.log(`  Students total (${roster.length}): Section A = ${sectionCounts.A}, Section B = ${sectionCounts.B}`);
}

const file = arg('file') || 'google_sheet_5th_sem.xlsx';
const out = arg('out') || 'import-real-5th-sem';
generate5thSemMaster(file, out);

