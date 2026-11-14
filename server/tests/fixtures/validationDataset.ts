/**
 * Validation dataset for real-data end-to-end tests.
 *
 * This is NOT demo data shipped to users. It is a deterministic, realistic
 * institutional workbook used to prove the onboarding + faculty/TG Excel
 * pipeline and every dashboard against the real HTTP APIs. The committed
 * onboarding template contains headers only.
 */
import * as XLSX from 'xlsx';

export const VALIDATION_SETTINGS = {
  departmentCode: 'AIDS',
  departmentName: 'Artificial Intelligence & Data Science',
  session: '2026-27',
  semester: 5,
  minAttendancePct: 75,
  minMstMarks: 15,
  maxMstMarks: 25,
  requiredAssignments: 8,
  assignmentCompletionPct: 100,
  mstCalcMethod: 'BEST',
};

export const VALIDATION_HOD = {
  fullName: 'Dr. Ramesh Kulkarni',
  username: 'hod.aids',
  email: 'hod.aids@dbit.edu.in',
};

export const VALIDATION_FACULTY = [
  { employeeId: 'AIDS-F01', fullName: 'Dr. Sunita Deshmukh', designation: 'Professor', roles: 'FACULTY', tgSections: '' },
  { employeeId: 'AIDS-F02', fullName: 'Prof. Anil Kulkarni', designation: 'Associate Professor', roles: 'FACULTY,TG', tgSections: 'A' },
  { employeeId: 'AIDS-F03', fullName: 'Dr. Meera Joshi', designation: 'Assistant Professor', roles: 'FACULTY,TG', tgSections: 'B' },
  { employeeId: 'AIDS-F04', fullName: 'Prof. Rahul Shinde', designation: 'Assistant Professor', roles: 'FACULTY', tgSections: '' },
  { employeeId: 'AIDS-F05', fullName: 'Dr. Kavita Patil', designation: 'Associate Professor', roles: 'FACULTY', tgSections: '' },
  { employeeId: 'AIDS-F06', fullName: 'Prof. Vikram Rao', designation: 'Assistant Professor', roles: 'FACULTY', tgSections: '' },
  { employeeId: 'AIDS-F07', fullName: 'Dr. Neha Kulkarni', designation: 'Assistant Professor', roles: 'FACULTY', tgSections: '' },
  { employeeId: 'AIDS-F08', fullName: 'Prof. Suresh Naik', designation: 'Assistant Professor', roles: 'FACULTY', tgSections: '' },
].map((f) => ({ ...f, email: `${f.employeeId.toLowerCase()}@dbit.edu.in`, status: 'ACTIVE' }));

export const VALIDATION_SUBJECTS = [
  { code: 'AIDS501', name: 'Machine Learning', credits: 4 },
  { code: 'AIDS502', name: 'Deep Learning', credits: 4 },
  { code: 'AIDS503', name: 'Natural Language Processing', credits: 3 },
  { code: 'AIDS504', name: 'Cloud Computing', credits: 3 },
  { code: 'AIDS505', name: 'Data Visualization', credits: 3 },
  { code: 'AIDS506', name: 'Minor Project', credits: 4 },
];

const OWNERS = [
  ['AIDS501', 'A', 'AIDS-F01'], ['AIDS501', 'B', 'AIDS-F02'],
  ['AIDS502', 'A', 'AIDS-F03'], ['AIDS502', 'B', 'AIDS-F04'],
  ['AIDS503', 'A', 'AIDS-F05'], ['AIDS503', 'B', 'AIDS-F06'],
  ['AIDS504', 'A', 'AIDS-F07'], ['AIDS504', 'B', 'AIDS-F08'],
  ['AIDS505', 'A', 'AIDS-F02'], ['AIDS505', 'B', 'AIDS-F01'],
  ['AIDS506', 'A', 'AIDS-F04'], ['AIDS506', 'B', 'AIDS-F03'],
] as const;

export const VALIDATION_ASSIGNMENTS = OWNERS.map(([subjectCode, section, employeeId]) => ({
  subjectCode, section, employeeId,
}));

const FIRST = [
  'Aarav', 'Isha', 'Rohan', 'Sakshi', 'Aditya', 'Pooja', 'Kunal', 'Tanvi', 'Yash', 'Riya',
  'Om', 'Sneha', 'Arjun', 'Nandini', 'Dev', 'Payal', 'Vivek', 'Shruti', 'Harsh', 'Alka',
  'Nikhil', 'Priyanka', 'Sagar', 'Mrunal', 'Amit', 'Komal', 'Prathamesh', 'Vaishnavi', 'Siddharth', 'Anjali',
];
const LAST = [
  'Patil', 'Deshmukh', 'Kulkarni', 'Joshi', 'Shinde', 'Rao', 'Naik', 'Pawar', 'More', 'Jadhav',
  'Gaikwad', 'Sawant', 'Bhosale', 'Chavan', 'Kadam', 'Meshram', 'Wagh', 'Pande', 'Apte', 'Gokhale',
];

export interface ValidationStudent {
  enrollmentNumber: string;
  fullName: string;
  email: string;
  section: 'A' | 'B';
  index: number;
}

export const VALIDATION_STUDENTS: ValidationStudent[] = Array.from({ length: 60 }, (_, i) => {
  const section = i < 30 ? 'A' as const : 'B' as const;
  const n = i + 1;
  const first = FIRST[i % FIRST.length];
  const last = LAST[(i * 7 + 3) % LAST.length];
  const enrollmentNumber = `24AIDS${String(n).padStart(3, '0')}`;
  return {
    enrollmentNumber,
    fullName: `${first} ${last}`,
    email: `${enrollmentNumber.toLowerCase()}@dbit.edu.in`,
    section,
    index: i,
  };
});

export interface SubjectMetrics {
  mst1: number;
  mst2: number;
  total: number;
  present: number;
  attendancePct: number;
  assignments: number[];
  bestMst: number;
  assignmentsCompleted: number;
  eligible: boolean;
}

/**
 * Deterministic per-student/subject academic values used in workbooks + assertions.
 *
 * A fixed subset of students (index % 9 === 1) is a realistic "clear case":
 * high attendance, high MST and all assignments submitted in every subject.
 * Everyone else gets varied attendance/MST/assignment completion so the
 * dashboards contain a genuine mix of eligible and ineligible rows.
 */
export function subjectMetrics(studentIndex: number, subjectIndex: number): SubjectMetrics {
  const seed = studentIndex + subjectIndex * 11;
  const total = 50;
  const clearCase = studentIndex % 9 === 1;

  const attendancePct = clearCase
    ? 82 + ((studentIndex + subjectIndex) % 10) // 82..91
    : 62 + ((seed * 7) % 39); // 62..100
  const present = Math.round((total * attendancePct) / 100);

  const mst1 = clearCase
    ? 18 + ((studentIndex + subjectIndex) % 8) // 18..25
    : 10 + ((seed * 3) % 16); // 10..25
  const mst2 = clearCase
    ? 19 + ((studentIndex + subjectIndex * 2) % 7) // 19..25
    : 12 + ((seed * 5) % 14); // 12..25

  const missesAssignments = !clearCase && (studentIndex * 5 + subjectIndex * 3) % 11 === 0;
  const assignments = Array.from({ length: 8 }, (_, a) => (missesAssignments && a >= 6 ? 0 : 5));
  const completed = assignments.filter((m) => m > 0).length;
  const actualPct = Math.round((present / total) * 10000) / 100;
  const bestMst = Math.max(mst1, mst2);
  return {
    mst1, mst2, total, present,
    attendancePct: actualPct,
    assignments,
    bestMst,
    assignmentsCompleted: completed,
    eligible: actualPct >= VALIDATION_SETTINGS.minAttendancePct
      && bestMst >= VALIDATION_SETTINGS.minMstMarks
      && completed >= VALIDATION_SETTINGS.requiredAssignments,
  };
}

export interface TgMetrics {
  erpTotal: number;
  erpPresent: number;
  erpPct: number;
  feesCleared: boolean;
  libraryDues: number;
  hostelDues: number;
  transportDues: number;
  otherDues: number;
  totalDues: number;
}

export function tgMetrics(studentIndex: number): TgMetrics {
  const total = 100;
  const present = 70 + ((studentIndex * 3) % 31);
  const feesCleared = studentIndex % 13 !== 0;
  const libraryDues = studentIndex % 11 === 0 ? 250 : 0;
  const hostelDues = studentIndex % 17 === 0 ? 1200 : 0;
  const transportDues = studentIndex % 19 === 0 ? 300 : 0;
  const otherDues = studentIndex % 23 === 0 ? 100 : 0;
  return {
    erpTotal: total,
    erpPresent: present,
    erpPct: Math.round((present / total) * 10000) / 100,
    feesCleared,
    libraryDues,
    hostelDues,
    transportDues,
    otherDues,
    totalDues: libraryDues + hostelDues + transportDues + otherDues,
  };
}

/** Students who can complete the full TG → HOD path without data blockers. */
export function fullyClearStudentIndexes(): number[] {
  return VALIDATION_STUDENTS
    .filter((s) => {
      const tg = tgMetrics(s.index);
      return tg.feesCleared && tg.totalDues === 0;
    })
    .map((s) => s.index);
}

// ------------------------------------------------------------- workbooks

function sheet(rows: Array<Array<string | number | boolean>>): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  return ws;
}

export function masterWorkbookBuffer(): Buffer {
  const wb = XLSX.utils.book_new();

  const settings = sheet([
    ['Setting', 'Value'],
    ['Department Code', VALIDATION_SETTINGS.departmentCode],
    ['Department Name', VALIDATION_SETTINGS.departmentName],
    ['Session', VALIDATION_SETTINGS.session],
    ['Semester', VALIDATION_SETTINGS.semester],
    ['Min Attendance Pct', VALIDATION_SETTINGS.minAttendancePct],
    ['Min MST Marks', VALIDATION_SETTINGS.minMstMarks],
    ['Max MST Marks', VALIDATION_SETTINGS.maxMstMarks],
    ['Required Assignments', VALIDATION_SETTINGS.requiredAssignments],
    ['Assignment Completion Pct', VALIDATION_SETTINGS.assignmentCompletionPct],
    ['MST Calc Method', VALIDATION_SETTINGS.mstCalcMethod],
  ]);

  const hod = sheet([
    ['Full Name', 'Username', 'Email'],
    [VALIDATION_HOD.fullName, VALIDATION_HOD.username, VALIDATION_HOD.email],
  ]);

  const faculty = sheet([
    ['Employee ID', 'Full Name', 'Email', 'Designation', 'Roles', 'TG Sections', 'Status'],
    ...VALIDATION_FACULTY.map((f) => [
      f.employeeId, f.fullName, f.email, f.designation, f.roles, f.tgSections, f.status,
    ]),
  ]);

  const sections = sheet([
    ['Section', 'Semester', 'Session'],
    ['A', VALIDATION_SETTINGS.semester, VALIDATION_SETTINGS.session],
    ['B', VALIDATION_SETTINGS.semester, VALIDATION_SETTINGS.session],
  ]);

  const subjects = sheet([
    ['Subject Code', 'Subject Name', 'Credits', 'Semester', 'Session'],
    ...VALIDATION_SUBJECTS.map((s) => [
      s.code, s.name, s.credits, VALIDATION_SETTINGS.semester, VALIDATION_SETTINGS.session,
    ]),
  ]);

  const assignments = sheet([
    ['Subject Code', 'Section', 'Employee ID'],
    ...VALIDATION_ASSIGNMENTS.map((a) => [a.subjectCode, a.section, a.employeeId]),
  ]);

  const students = sheet([
    ['Enrollment Number', 'Full Name', 'Email', 'Phone', 'Section', 'Status'],
    ...VALIDATION_STUDENTS.map((s) => [
      s.enrollmentNumber, s.fullName, s.email, `98${String(10000000 + s.index).slice(-8)}`, s.section, 'ACTIVE',
    ]),
  ]);

  XLSX.utils.book_append_sheet(wb, settings, 'Settings');
  XLSX.utils.book_append_sheet(wb, hod, 'HOD');
  XLSX.utils.book_append_sheet(wb, faculty, 'Faculty');
  XLSX.utils.book_append_sheet(wb, sections, 'Sections');
  XLSX.utils.book_append_sheet(wb, subjects, 'Subjects');
  XLSX.utils.book_append_sheet(wb, assignments, 'Assignments');
  XLSX.utils.book_append_sheet(wb, students, 'Students');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function facultyWorkbookBuffer(subjectCode: string, section: 'A' | 'B', runTag = ''): Buffer {
  const subjectIndex = VALIDATION_SUBJECTS.findIndex((s) => s.code === subjectCode);
  if (subjectIndex < 0) throw new Error(`Unknown subject ${subjectCode}`);
  const students = VALIDATION_STUDENTS.filter((s) => s.section === section);
  const headers = [
    'Enrollment Number', 'Full Name', 'MST1', 'MST2',
    'Total Held', 'Total Present',
    ...Array.from({ length: 8 }, (_, i) => `Assignment ${i + 1}`),
  ];
  const rows = students.map((student) => {
    const m = subjectMetrics(student.index, subjectIndex);
    return [
      student.enrollmentNumber, student.fullName, m.mst1, m.mst2,
      m.total, m.present, ...m.assignments,
    ];
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet([headers, ...rows]), 'Subject Data');
  // Unique document bytes per run without changing any cell: the API dedupes
  // exact file hashes, and a fresh run must not be mistaken for a duplicate.
  wb.Props = { Title: `NDMS validation ${runTag || 'run'}` };
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function tgWorkbookBuffer(section: 'A' | 'B', runTag = ''): Buffer {
  const students = VALIDATION_STUDENTS.filter((s) => s.section === section);
  const headers = [
    'Enrollment Number', 'Full Name', 'Overall Total', 'Overall Present',
    'Fees Cleared', 'Library Dues', 'Hostel Dues', 'Transport Dues', 'Other Dues', 'Remarks',
  ];
  const rows = students.map((student) => {
    const t = tgMetrics(student.index);
    return [
      student.enrollmentNumber, student.fullName, t.erpTotal, t.erpPresent,
      t.feesCleared ? 'Yes' : 'Pending', t.libraryDues, t.hostelDues, t.transportDues, t.otherDues,
      t.totalDues === 0 ? 'No dues' : 'Dues pending',
    ];
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet([headers, ...rows]), 'TG Overall');
  wb.Props = { Title: `NDMS validation TG ${runTag || 'run'}` };
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** One-row workbook used to prove the unknown-column mapping flow. */
export function mappingProbeWorkbook(
  subjectCode: string,
  enrollmentNumber: string,
  mst1: number,
  runTag = ''
): Buffer {
  const subjectIndex = VALIDATION_SUBJECTS.findIndex((s) => s.code === subjectCode);
  if (subjectIndex < 0) throw new Error(`Unknown subject ${subjectCode}`);
  const student = VALIDATION_STUDENTS.find((s) => s.enrollmentNumber === enrollmentNumber);
  if (!student) throw new Error(`Unknown student ${enrollmentNumber}`);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Enrollment Number', 'Full Name', 'MST1', 'Quiz Score'],
    [student.enrollmentNumber, student.fullName, mst1, 17],
  ]), 'Probe');
  wb.Props = { Title: `NDMS mapping probe ${runTag || 'run'}` };
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** Single-student change workbook for the stale-clearance test. */
export function singleStudentUpdateWorkbook(
  subjectCode: string,
  enrollmentNumber: string,
  mst1: number,
  runTag = ''
): Buffer {
  const subjectIndex = VALIDATION_SUBJECTS.findIndex((s) => s.code === subjectCode);
  if (subjectIndex < 0) throw new Error(`Unknown subject ${subjectCode}`);
  const student = VALIDATION_STUDENTS.find((s) => s.enrollmentNumber === enrollmentNumber);
  if (!student) throw new Error(`Unknown student ${enrollmentNumber}`);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet([
    ['Enrollment Number', 'Full Name', 'MST1'],
    [student.enrollmentNumber, student.fullName, mst1],
  ]), 'Update');
  wb.Props = { Title: `NDMS stale probe ${runTag || 'run'}` };
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
