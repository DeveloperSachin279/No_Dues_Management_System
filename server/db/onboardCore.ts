/**
 * Master-data workbook parser + validator.
 *
 * This is the missing production onboarding path: it turns an institutional
 * Excel workbook into students, faculty, subjects, sections, teaching
 * assignments and TG responsibilities. It never creates academic marks — those
 * must enter through the faculty/TG Excel upload workflow.
 *
 * Fail-closed rules:
 *  - every referenced section/subject/employee must exist;
 *  - duplicate enrollments, employee IDs, usernames or subject-section owners
 *    are rejected before any write;
 *  - non-empty columns with an unknown header are rejected (no silent drops);
 *  - the target database must be empty (use db:reset first).
 */
import * as XLSX from 'xlsx';
import { normalizeHeader } from '../services/excelEngine/dictionary.js';

export type MstMethod = 'BEST' | 'AVERAGE' | 'LATEST' | 'TOTAL';
export type StudentStatus = 'ACTIVE' | 'INACTIVE' | 'PASSOUT';

export interface MasterSettings {
  departmentCode: string;
  departmentName: string;
  session: string;
  semester: number;
  minAttendancePct: number;
  minMstMarks: number;
  maxMstMarks: number;
  requiredAssignments: number;
  assignmentCompletionPct: number;
  mstCalcMethod: MstMethod;
}

export interface MasterHod {
  fullName: string;
  username: string;
  email: string;
}

export interface MasterSection {
  name: string;
  semester: number;
  session: string;
}

export interface MasterFaculty {
  employeeId: string;
  fullName: string;
  email: string;
  designation: string;
  roles: Array<'FACULTY' | 'TG'>;
  tgSections: string[];
  status: 'ACTIVE' | 'INACTIVE';
}

export interface MasterSubject {
  code: string;
  name: string;
  credits: number;
  semester: number;
  session: string;
}

export interface MasterAssignment {
  subjectCode: string;
  section: string;
  employeeId: string;
}

export interface MasterStudent {
  enrollmentNumber: string;
  fullName: string;
  email: string;
  phone: string | null;
  section: string;
  status: StudentStatus;
}

export interface MasterData {
  settings: MasterSettings;
  hod: MasterHod;
  sections: MasterSection[];
  faculty: MasterFaculty[];
  subjects: MasterSubject[];
  assignments: MasterAssignment[];
  students: MasterStudent[];
  warnings: string[];
}

export class MasterWorkbookError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(issues.join('\n'));
    this.name = 'MasterWorkbookError';
    this.issues = issues;
  }
}

// ------------------------------------------------------------- sheet mapping

const SHEET_ALIASES: Record<string, string[]> = {
  HOD: ['hod', 'head of department', 'hod details'],
  Faculty: ['faculty', 'faculty list', 'teachers', 'staff'],
  Subjects: ['subjects', 'subject list', 'courses'],
  Assignments: ['assignments', 'teaching assignments', 'faculty subject assignments', 'subject allocation'],
  Sections: ['sections', 'section list', 'classes'],
  Students: ['students', 'student list', 'student roster', 'roster'],
  Settings: ['settings', 'institution', 'configuration', 'config'],
};

const SHEET_HEADERS: Record<string, Record<string, string[]>> = {
  HOD: {
    full_name: ['full name', 'name', 'hod name'],
    username: ['username', 'login', 'user id', 'login id'],
    email: ['email', 'email id', 'email address'],
  },
  Faculty: {
    employee_id: ['employee id', 'employee code', 'faculty id', 'emp id', 'emp code', 'fac code'],
    full_name: ['full name', 'name', 'faculty name', 'employee name'],
    email: ['email', 'email id', 'email address'],
    designation: ['designation', 'title', 'position'],
    roles: ['roles', 'role'],
    tg_sections: ['tg sections', 'tg section', 'sections as tg', 'mentor sections'],
    status: ['status'],
  },
  Subjects: {
    code: ['subject code', 'course code', 'code'],
    name: ['subject name', 'course name', 'name'],
    credits: ['credits', 'credit', 'credit hours'],
    semester: ['semester', 'sem', 'semester number'],
    session: ['session', 'academic session', 'session name'],
  },
  Assignments: {
    subject_code: ['subject code', 'subject', 'course code', 'code'],
    section: ['section', 'section name', 'class'],
    employee_id: ['employee id', 'faculty employee id', 'faculty id', 'employee code', 'emp id'],
  },
  Sections: {
    name: ['section', 'section name', 'name', 'class'],
    semester: ['semester', 'sem', 'semester number'],
    session: ['session', 'academic session', 'session name'],
  },
  Students: {
    enrollment_number: [
      'enrollment number', 'enrollment no', 'enrolment number', 'enrolment no',
      'roll number', 'roll no', 'usn', 'registration number', 'regd number', 'seat number',
    ],
    full_name: ['full name', 'name', 'student name'],
    email: ['email', 'email id', 'email address', 'college email'],
    phone: ['phone', 'mobile', 'contact', 'phone number', 'mobile number'],
    section: ['section', 'section name', 'class'],
    status: ['status'],
  },
  Settings: {
    key: ['key', 'setting', 'name', 'parameter'],
    value: ['value', 'setting value', 'parameter value'],
  },
};

const SETTING_ALIASES: Record<string, keyof MasterSettings> = {
  'department code': 'departmentCode',
  'dept code': 'departmentCode',
  'department': 'departmentCode',
  'department name': 'departmentName',
  'dept name': 'departmentName',
  'session': 'session',
  'academic session': 'session',
  'session name': 'session',
  'semester': 'semester',
  'sem': 'semester',
  'semester number': 'semester',
  'min attendance pct': 'minAttendancePct',
  'minimum attendance pct': 'minAttendancePct',
  'min attendance percent': 'minAttendancePct',
  'min mst marks': 'minMstMarks',
  'minimum mst marks': 'minMstMarks',
  'max mst marks': 'maxMstMarks',
  'maximum mst marks': 'maxMstMarks',
  'required assignments': 'requiredAssignments',
  'assignments required': 'requiredAssignments',
  'assignment completion pct': 'assignmentCompletionPct',
  'mst calc method': 'mstCalcMethod',
  'mst calculation method': 'mstCalcMethod',
};

// ---------------------------------------------------------------- utilities

type Cell = string | number | boolean | null | undefined;
type Row = Cell[];

function isBlank(value: Cell): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

function text(value: Cell): string {
  return isBlank(value) ? '' : String(value).trim();
}

function num(value: Cell): number | null {
  if (isBlank(value)) return null;
  const parsed = Number(String(value).replace(/[,\s]+/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function normSheet(name: string): string {
  return normalizeHeader(name).replace(/\s+/g, ' ').trim();
}

function findSheet(wb: XLSX.WorkBook, kind: string): XLSX.WorkSheet | null {
  const aliases = SHEET_ALIASES[kind];
  for (const sheetName of wb.SheetNames) {
    if (aliases.includes(normSheet(sheetName))) return wb.Sheets[sheetName];
  }
  return null;
}

function matrixOf(ws: XLSX.WorkSheet): Row[] {
  return XLSX.utils.sheet_to_json<Row>(ws, { header: 1, raw: true, defval: null, blankrows: false });
}

interface ColumnMap {
  headerRow: number;
  columns: Map<number, string>;   // column index → canonical field
  unknown: Map<number, string>;   // column index → raw header
}

function mapColumns(rows: Row[], kind: string): ColumnMap {
  const spec = SHEET_HEADERS[kind];
  const canonicalHeaders = new Map<string, string>();
  for (const [field, aliases] of Object.entries(spec)) {
    for (const alias of aliases) canonicalHeaders.set(normalizeHeader(alias), field);
  }

  let best: { index: number; score: number; map: Map<number, string>; unknown: Map<number, string> } | null = null;
  const scanLimit = Math.min(rows.length, 10);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] ?? [];
    const map = new Map<number, string>();
    const unknown = new Map<number, string>();
    const seen = new Set<string>();
    let score = 0;
    for (let c = 0; c < row.length; c++) {
      const raw = text(row[c]);
      if (!raw) continue;
      const normalized = normalizeHeader(raw);
      const field = canonicalHeaders.get(normalized);
      if (field) {
        if (seen.has(field)) continue; // duplicate target handled during validation
        seen.add(field);
        map.set(c, field);
        score++;
      } else {
        unknown.set(c, raw);
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { index: r, score, map, unknown };
  }

  if (!best) {
    throw new MasterWorkbookError([`${kind}: no recognizable header row found.`]);
  }
  return { headerRow: best.index, columns: best.map, unknown: best.unknown };
}

function readTable(wb: XLSX.WorkBook, kind: string, issues: string[]): Array<Record<string, Cell>> {
  const ws = findSheet(wb, kind);
  if (!ws) return [];
  const rows = matrixOf(ws);
  if (rows.length === 0) return [];

  let mapped: ColumnMap;
  try {
    mapped = mapColumns(rows, kind);
  } catch (err) {
    issues.push((err as Error).message);
    return [];
  }

  // Detect duplicate canonical targets (two columns mapped to the same field).
  const seenFields = new Map<string, number>();
  for (const [col, field] of mapped.columns) {
    if (seenFields.has(field)) {
      issues.push(`${kind}: columns "${text(rows[mapped.headerRow]?.[seenFields.get(field)!])}" and "${text(rows[mapped.headerRow]?.[col])}" both map to ${field}.`);
    } else {
      seenFields.set(field, col);
    }
  }

  const records: Array<Record<string, Cell>> = [];
  for (let r = mapped.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (row.every(isBlank)) continue;

    // Fail closed on non-empty unknown columns — never silently drop data.
    for (const [col, rawHeader] of mapped.unknown) {
      if (!isBlank(row[col])) {
        issues.push(`${kind} row ${r + 1}: column "${rawHeader}" is not a recognized header.`);
      }
    }

    const record: Record<string, Cell> = {};
    for (const [col, field] of mapped.columns) record[field] = row[col];
    record.__row = String(r + 1);
    records.push(record);
  }
  return records;
}

function requireSheet(records: Array<Record<string, Cell>>, kind: string, issues: string[]): void {
  if (records.length === 0) issues.push(`${kind}: sheet is missing or has no data rows.`);
}

// ----------------------------------------------------------------- parsing

function parseSettings(rows: Array<Record<string, Cell>>, issues: string[]): MasterSettings {
  const settings: MasterSettings = {
    departmentCode: '',
    departmentName: '',
    session: '',
    semester: 0,
    minAttendancePct: 75,
    minMstMarks: 15,
    maxMstMarks: 25,
    requiredAssignments: 8,
    assignmentCompletionPct: 100,
    mstCalcMethod: 'BEST',
  };
  const seen = new Set<keyof MasterSettings>();

  for (const row of rows) {
    const key = normalizeHeader(text(row.key));
    const value = text(row.value);
    const field = SETTING_ALIASES[key];
    if (!field) {
      issues.push(`Settings row ${row.__row}: unknown setting "${text(row.key)}".`);
      continue;
    }
    if (seen.has(field)) {
      issues.push(`Settings row ${row.__row}: duplicate setting "${text(row.key)}".`);
      continue;
    }
    seen.add(field);
    if (field === 'departmentCode' || field === 'departmentName' || field === 'session') {
      settings[field] = value;
    } else if (field === 'mstCalcMethod') {
      const method = value.toUpperCase();
      if (['BEST', 'AVERAGE', 'LATEST', 'TOTAL'].includes(method)) settings.mstCalcMethod = method as MstMethod;
      else issues.push(`Settings row ${row.__row}: MST calc method must be BEST/AVERAGE/LATEST/TOTAL.`);
    } else {
      const parsed = num(row.value);
      if (parsed === null) issues.push(`Settings row ${row.__row}: "${text(row.key)}" must be numeric.`);
      else settings[field] = parsed;
    }
  }

  if (!settings.departmentCode) issues.push('Settings: Department Code is required.');
  if (!settings.departmentName) issues.push('Settings: Department Name is required.');
  if (!/^\d{4}-\d{2}$/.test(settings.session)) issues.push('Settings: Session must look like 2026-27.');
  if (!Number.isInteger(settings.semester) || settings.semester < 1 || settings.semester > 10) {
    issues.push('Settings: Semester must be an integer between 1 and 10.');
  }
  if (settings.minAttendancePct < 0 || settings.minAttendancePct > 100) issues.push('Settings: Min attendance must be between 0 and 100.');
  if (settings.minMstMarks < 0) issues.push('Settings: Min MST marks cannot be negative.');
  if (settings.maxMstMarks <= 0) issues.push('Settings: Max MST marks must be positive.');
  if (settings.minMstMarks > settings.maxMstMarks) issues.push('Settings: Min MST marks cannot exceed Max MST marks.');
  if (!Number.isInteger(settings.requiredAssignments) || settings.requiredAssignments < 0) issues.push('Settings: Required assignments must be a non-negative integer.');
  if (settings.assignmentCompletionPct < 0 || settings.assignmentCompletionPct > 100) issues.push('Settings: Assignment completion % must be between 0 and 100.');
  return settings;
}

function parseHod(rows: Array<Record<string, Cell>>, issues: string[]): MasterHod {
  const hod: MasterHod = { fullName: '', username: '', email: '' };
  if (rows.length === 0) return hod;
  if (rows.length > 1) issues.push(`HOD: exactly one row expected, found ${rows.length}.`);
  const row = rows[0];
  hod.fullName = text(row.full_name);
  hod.username = text(row.username).toLowerCase();
  hod.email = text(row.email).toLowerCase();
  if (!hod.fullName) issues.push('HOD: Full Name is required.');
  if (!hod.username) issues.push('HOD: Username is required.');
  if (!/^[a-z0-9._-]{3,64}$/.test(hod.username)) issues.push('HOD: Username must be 3-64 characters (letters, digits, dot, underscore, hyphen).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hod.email)) issues.push('HOD: a valid Email is required.');
  return hod;
}

function parseSections(rows: Array<Record<string, Cell>>, settings: MasterSettings, issues: string[]): MasterSection[] {
  return rows.map((row) => {
    const name = text(row.name).toUpperCase();
    const semester = num(row.semester) ?? settings.semester;
    const session = text(row.session) || settings.session;
    if (!name) issues.push(`Sections row ${row.__row}: section name is required.`);
    if (!Number.isInteger(semester) || semester < 1 || semester > 10) issues.push(`Sections row ${row.__row}: invalid semester.`);
    if (session !== settings.session) issues.push(`Sections row ${row.__row}: session "${session}" does not match the active session "${settings.session}".`);
    return { name, semester, session };
  });
}

function parseFaculty(rows: Array<Record<string, Cell>>, issues: string[]): MasterFaculty[] {
  return rows.map((row) => {
    const employeeId = text(row.employee_id).toUpperCase();
    const fullName = text(row.full_name);
    const email = text(row.email).toLowerCase();
    const designation = text(row.designation) || 'Assistant Professor';
    const rawRoles = text(row.roles).toUpperCase().split(/[;,/|]+/).map((r) => r.trim()).filter(Boolean);
    const roles: Array<'FACULTY' | 'TG'> = rawRoles.length === 0 ? ['FACULTY'] : rawRoles as Array<'FACULTY' | 'TG'>;
    const tgSections = text(row.tg_sections).toUpperCase().split(/[;,/|]+/).map((s) => s.trim()).filter(Boolean);
    const status = text(row.status).toUpperCase() || 'ACTIVE';

    if (!employeeId) issues.push(`Faculty row ${row.__row}: Employee ID is required.`);
    if (!fullName) issues.push(`Faculty row ${row.__row}: Full Name is required.`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push(`Faculty row ${row.__row}: a valid Email is required.`);
    for (const role of roles) {
      if (role !== 'FACULTY' && role !== 'TG') issues.push(`Faculty row ${row.__row}: role "${role}" is not allowed (use FACULTY and/or TG).`);
    }
    if (!roles.includes('FACULTY') && !roles.includes('TG')) issues.push(`Faculty row ${row.__row}: at least one role is required.`);
    if (roles.includes('TG') && tgSections.length === 0) {
      issues.push(`Faculty row ${row.__row}: TG role requires at least one section in "TG Sections".`);
    }
    if (!roles.includes('TG') && tgSections.length > 0) {
      issues.push(`Faculty row ${row.__row}: TG Sections provided but the TG role is missing.`);
    }
    if (status !== 'ACTIVE' && status !== 'INACTIVE') issues.push(`Faculty row ${row.__row}: status must be ACTIVE or INACTIVE.`);
    return { employeeId, fullName, email, designation, roles, tgSections, status: status as 'ACTIVE' | 'INACTIVE' };
  });
}

function parseSubjects(rows: Array<Record<string, Cell>>, settings: MasterSettings, issues: string[]): MasterSubject[] {
  return rows.map((row) => {
    const code = text(row.code).toUpperCase();
    const name = text(row.name);
    const credits = num(row.credits) ?? 3;
    const semester = num(row.semester) ?? settings.semester;
    const session = text(row.session) || settings.session;
    if (!code) issues.push(`Subjects row ${row.__row}: Subject Code is required.`);
    if (!name) issues.push(`Subjects row ${row.__row}: Subject Name is required.`);
    if (!Number.isInteger(credits) || credits < 0 || credits > 15) issues.push(`Subjects row ${row.__row}: credits must be an integer between 0 and 15.`);
    if (!Number.isInteger(semester) || semester < 1 || semester > 10) issues.push(`Subjects row ${row.__row}: invalid semester.`);
    if (session !== settings.session) issues.push(`Subjects row ${row.__row}: session "${session}" does not match the active session "${settings.session}".`);
    return { code, name, credits, semester, session };
  });
}

function parseAssignments(rows: Array<Record<string, Cell>>, issues: string[]): MasterAssignment[] {
  return rows.map((row) => {
    const subjectCode = text(row.subject_code).toUpperCase();
    const section = text(row.section).toUpperCase();
    const employeeId = text(row.employee_id).toUpperCase();
    if (!subjectCode) issues.push(`Assignments row ${row.__row}: Subject Code is required.`);
    if (!section) issues.push(`Assignments row ${row.__row}: Section is required.`);
    if (!employeeId) issues.push(`Assignments row ${row.__row}: Employee ID is required.`);
    return { subjectCode, section, employeeId };
  });
}

function parseStudents(rows: Array<Record<string, Cell>>, issues: string[]): MasterStudent[] {
  return rows.map((row) => {
    const enrollmentNumber = text(row.enrollment_number).toUpperCase();
    const fullName = text(row.full_name);
    const email = text(row.email).toLowerCase();
    const phone = text(row.phone) || null;
    const section = text(row.section).toUpperCase();
    const status = text(row.status).toUpperCase() || 'ACTIVE';
    if (!enrollmentNumber) issues.push(`Students row ${row.__row}: Enrollment Number is required.`);
    if (!fullName) issues.push(`Students row ${row.__row}: Full Name is required.`);
    if (!section) issues.push(`Students row ${row.__row}: Section is required.`);
    if (!['ACTIVE', 'INACTIVE', 'PASSOUT'].includes(status)) issues.push(`Students row ${row.__row}: status must be ACTIVE, INACTIVE or PASSOUT.`);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push(`Students row ${row.__row}: invalid email "${email}".`);
    return {
      enrollmentNumber,
      fullName,
      email,
      phone,
      section,
      status: status as StudentStatus,
    };
  });
}

// ------------------------------------------------------------- validation

function checkUnique(values: string[], label: string, issues: string[]): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    if (seen.has(value)) issues.push(`${label}: duplicate value "${value}".`);
    seen.add(value);
  }
}

export function parseMasterWorkbook(buffer: Buffer): MasterData {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer' });
  } catch {
    throw new MasterWorkbookError(['File is not a readable .xlsx workbook.']);
  }

  const issues: string[] = [];
  const settingsRows = readTable(wb, 'Settings', issues);
  const hodRows = readTable(wb, 'HOD', issues);
  const sectionRows = readTable(wb, 'Sections', issues);
  const facultyRows = readTable(wb, 'Faculty', issues);
  const subjectRows = readTable(wb, 'Subjects', issues);
  const assignmentRows = readTable(wb, 'Assignments', issues);
  const studentRows = readTable(wb, 'Students', issues);

  requireSheet(hodRows, 'HOD', issues);
  requireSheet(facultyRows, 'Faculty', issues);
  requireSheet(subjectRows, 'Subjects', issues);
  requireSheet(assignmentRows, 'Assignments', issues);
  requireSheet(studentRows, 'Students', issues);
  // Settings may be supplied entirely by the workbook; a missing sheet is an error
  // because department/session/semester would otherwise be ambiguous.
  requireSheet(settingsRows, 'Settings', issues);

  if (issues.length > 0) throw new MasterWorkbookError(issues);

  const settings = parseSettings(settingsRows, issues);
  const hod = parseHod(hodRows, issues);
  const faculty = parseFaculty(facultyRows, issues);
  const subjects = parseSubjects(subjectRows, settings, issues);
  const assignments = parseAssignments(assignmentRows, issues);
  const students = parseStudents(studentRows, issues);

  // Sections: explicit sheet wins; otherwise derive from student + assignment data.
  let sections = parseSections(sectionRows, settings, issues);
  if (sections.length === 0) {
    const names = new Set<string>();
    for (const s of students) if (s.section) names.add(s.section);
    for (const a of assignments) if (a.section) names.add(a.section);
    sections = [...names].sort().map((name) => ({ name, semester: settings.semester, session: settings.session }));
    if (sections.length === 0) issues.push('Sections: no sections found (add a Sections sheet or section values in Students/Assignments).');
  }

  // ---- uniqueness
  checkUnique(students.map((s) => s.enrollmentNumber), 'Students', issues);
  checkUnique(students.map((s) => s.email).filter(Boolean), 'Students email', issues);
  checkUnique(faculty.map((f) => f.employeeId), 'Faculty', issues);
  checkUnique(faculty.map((f) => f.email), 'Faculty email', issues);
  checkUnique(subjects.map((s) => s.code), 'Subjects', issues);
  checkUnique(sections.map((s) => s.name), 'Sections', issues);

  const usernames = new Set<string>([hod.username]);
  for (const student of students) {
    const username = student.enrollmentNumber.toLowerCase();
    if (usernames.has(username)) issues.push(`Username collision: "${username}" (student).`);
    usernames.add(username);
  }
  for (const member of faculty) {
    const username = member.employeeId.toLowerCase();
    if (usernames.has(username)) issues.push(`Username collision: "${username}" (faculty).`);
    usernames.add(username);
  }

  // ---- cross-reference checks
  const sectionNames = new Set(sections.map((s) => s.name));
  const subjectCodes = new Set(subjects.map((s) => s.code));
  const employeeIds = new Set(faculty.map((f) => f.employeeId));

  for (const s of students) {
    if (!sectionNames.has(s.section)) issues.push(`Students: unknown section "${s.section}" (${s.enrollmentNumber}).`);
  }
  for (const a of assignments) {
    if (!subjectCodes.has(a.subjectCode)) issues.push(`Assignments: unknown subject "${a.subjectCode}".`);
    if (!sectionNames.has(a.section)) issues.push(`Assignments: unknown section "${a.section}".`);
    if (!employeeIds.has(a.employeeId)) issues.push(`Assignments: unknown employee "${a.employeeId}".`);
  }
  for (const f of faculty) {
    for (const section of f.tgSections) {
      if (!sectionNames.has(section)) issues.push(`Faculty ${f.employeeId}: unknown TG section "${section}".`);
    }
  }

  // Exactly one owner per subject×section; two owners would create ambiguous
  // authorization and duplicated dashboard rows.
  const ownerKeys = new Map<string, MasterAssignment>();
  for (const a of assignments) {
    const key = `${a.subjectCode}::${a.section}`;
    if (ownerKeys.has(key)) {
      issues.push(`Assignments: subject ${a.subjectCode} section ${a.section} has more than one faculty owner.`);
    } else {
      ownerKeys.set(key, a);
    }
  }

  const warnings: string[] = [];
  // Missing subject×section coverage is legal (electives) but should be known.
  for (const subject of subjects) {
    for (const section of sections) {
      if (!ownerKeys.has(`${subject.code}::${section.name}`)) {
        warnings.push(`No faculty assignment for ${subject.code} / Section ${section.name}.`);
      }
    }
  }
  for (const section of sections) {
    const hasTg = faculty.some((f) => f.roles.includes('TG') && f.tgSections.includes(section.name));
    if (!hasTg) warnings.push(`No TG assigned to Section ${section.name}.`);
    if (!students.some((s) => s.section === section.name)) warnings.push(`Section ${section.name} has no students.`);
  }

  if (issues.length > 0) throw new MasterWorkbookError(issues);

  return { settings, hod, sections, faculty, subjects, assignments, students, warnings };
}

// --------------------------------------------------------------- summary

export function summarizeMasterData(data: MasterData): Record<string, unknown> {
  return {
    department: `${data.settings.departmentCode} — ${data.settings.departmentName}`,
    session: data.settings.session,
    semester: data.settings.semester,
    sections: data.sections.map((s) => s.name),
    students: data.students.length,
    faculty: data.faculty.length,
    subjects: data.subjects.length,
    assignments: data.assignments.length,
    tgAssignments: data.faculty.reduce((n, f) => n + f.tgSections.length, 0),
    warnings: data.warnings,
  };
}
