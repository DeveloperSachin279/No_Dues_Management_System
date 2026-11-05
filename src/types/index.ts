export type UserRole = 'HOD' | 'PROFESSOR' | 'STUDENT';

export interface User {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  status: 'ACTIVE' | 'INACTIVE';
  profileId?: number;
  fullName?: string;
  employeeId?: string;
  rollNumber?: string;
  departmentId?: number;
  departmentCode?: string;
  departmentName?: string;
  sectionId?: number;
  sectionName?: string;
  semesterId?: number;
}

export interface Department {
  id: number;
  code: string;
  name: string;
}

export interface Section {
  id: number;
  departmentId: number;
  semesterId: number;
  name: string;
}

export interface Subject {
  id: number;
  code: string;
  name: string;
  departmentId: number;
  semesterId: number;
  academicSessionId: number;
  credits: number;
  status: 'ACTIVE' | 'INACTIVE';
  assignedProfessors?: Array<{
    id: number;
    fullName: string;
    employeeId: string;
    sectionName: string;
  }>;
}

export interface SubjectCriteria {
  id?: number;
  subjectId: number;
  minAttendancePct: number;
  minMstMarks: number;
  maxMstMarks: number;
  requiredAssignments: number;
  mstCalcMethod: 'BEST' | 'AVERAGE' | 'LATEST' | 'TOTAL';
  assignmentCompletionPct: number;
}

export interface ProfessorProfile {
  id: number;
  userId: number;
  fullName: string;
  employeeId: string;
  designation: string;
  departmentId: number;
  departmentName?: string;
  phone: string;
  status: 'ACTIVE' | 'INACTIVE';
  assignedSubjects?: Array<{
    id: number;
    code: string;
    name: string;
    sectionId: number;
    sectionName: string;
  }>;
  totalStudents?: number;
  lastActivity?: string;
}

export interface StudentProfile {
  id: number;
  userId: number;
  rollNumber: string;
  fullName: string;
  email: string;
  phone?: string;
  departmentId: number;
  departmentName?: string;
  sectionId: number;
  sectionName?: string;
  semesterId: number;
  semesterName?: string;
  academicSessionId: number;
  status: 'ACTIVE' | 'INACTIVE';
  overallStatus?: 'NO DUES CLEARED' | 'PENDING' | 'EXTRA ASSIGNMENT REQUIRED';
  clearancePct?: number;
  clearedCount?: number;
  totalSubjects?: number;
}

export interface AttendanceSession {
  id: number;
  subjectId: number;
  subjectCode?: string;
  subjectName?: string;
  sectionId: number;
  sectionName?: string;
  date: string;
  lectureType: 'Theory' | 'Lab' | 'Tutorial' | 'Other';
  takenBy: number;
  takenByName?: string;
  totalStudents: number;
  presentCount: number;
  absentCount: number;
  leaveCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecord {
  id: number;
  sessionId: number;
  studentId: number;
  rollNumber: string;
  studentName: string;
  currentAttendancePct: number;
  todayStatus: 'PRESENT' | 'ABSENT' | 'LEAVE';
  totalClasses: number;
  presentClasses: number;
  absentClasses: number;
}

export interface AttendanceEditHistoryItem {
  id: number;
  date: string;
  oldStatus: string;
  newStatus: string;
  changedByName: string;
  reason?: string;
  createdAt: string;
}

export interface MSTRecord {
  id: number;
  studentId: number;
  rollNumber?: string;
  studentName?: string;
  subjectId: number;
  subjectCode?: string;
  mstName: string;
  marksObtained: number;
  maxMarks: number;
  date: string;
}

export interface Assignment {
  id: number;
  subjectId: number;
  subjectCode?: string;
  subjectName?: string;
  sectionId?: number;
  sectionName?: string;
  title: string;
  description?: string;
  maxMarks: number;
  dueDate: string;
  status: 'ACTIVE' | 'CLOSED';
  submittedCount?: number;
  totalCount?: number;
}

export interface AssignmentSubmission {
  id: number;
  assignmentId: number;
  studentId: number;
  rollNumber: string;
  studentName: string;
  status: 'SUBMITTED' | 'NOT_SUBMITTED' | 'EVALUATED';
  marks: number;
  submittedAt?: string;
  remarks?: string;
}

export interface ExtraAssignmentItem {
  id: number;
  studentId: number;
  rollNumber: string;
  studentName: string;
  subjectId: number;
  subjectCode: string;
  subjectName: string;
  failedCriteria: string;
  reason: string;
  title?: string;
  description?: string;
  dueDate?: string;
  status: 'REQUIRED' | 'ASSIGNED' | 'SUBMITTED' | 'COMPLETED' | 'CANCELLED';
  assignedBy?: number;
  assignedByName?: string;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  module: string;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  action: string;
  userId: number;
  userName: string;
  role: string;
  entity: string;
  entityId: string;
  oldValue?: string;
  newValue?: string;
  reason?: string;
  createdAt: string;
}

export interface CertificateData {
  certificateNumber: string;
  studentName: string;
  rollNumber: string;
  departmentName: string;
  semesterName: string;
  sessionName: string;
  generatedDate: string;
  verificationCode: string;
  clearedSubjectsCount: number;
  totalSubjectsCount: number;
}
