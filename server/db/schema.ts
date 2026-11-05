import db from './connection.js';

export function initializeSchema() {
  db.exec(`
    -- Roles table
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      description TEXT
    );

    -- Users table
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT CHECK(role IN ('HOD', 'PROFESSOR', 'STUDENT')) NOT NULL,
      status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Departments table
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL
    );

    -- Academic sessions
    CREATE TABLE IF NOT EXISTS academic_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_name TEXT UNIQUE NOT NULL,
      is_active INTEGER DEFAULT 1
    );

    -- Semesters
    CREATE TABLE IF NOT EXISTS semesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_number INTEGER NOT NULL,
      name TEXT NOT NULL
    );

    -- Sections
    CREATE TABLE IF NOT EXISTS sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      UNIQUE(department_id, semester_id, name)
    );

    -- HOD profiles
    CREATE TABLE IF NOT EXISTS hod_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      employee_id TEXT UNIQUE NOT NULL,
      department_id INTEGER REFERENCES departments(id),
      phone TEXT
    );

    -- Professor profiles
    CREATE TABLE IF NOT EXISTS professor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      employee_id TEXT UNIQUE NOT NULL,
      designation TEXT NOT NULL,
      department_id INTEGER REFERENCES departments(id),
      phone TEXT,
      status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'
    );

    -- Subjects
    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      department_id INTEGER REFERENCES departments(id),
      semester_id INTEGER REFERENCES semesters(id),
      academic_session_id INTEGER REFERENCES academic_sessions(id),
      credits INTEGER DEFAULT 3,
      status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'
    );

    -- Subject Assignments (Professors to Subject + Section)
    CREATE TABLE IF NOT EXISTS subject_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      professor_id INTEGER NOT NULL REFERENCES professor_profiles(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      UNIQUE(subject_id, professor_id, section_id)
    );

    -- Student profiles
    CREATE TABLE IF NOT EXISTS student_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      roll_number TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      department_id INTEGER REFERENCES departments(id),
      section_id INTEGER REFERENCES sections(id),
      semester_id INTEGER REFERENCES semesters(id),
      academic_session_id INTEGER REFERENCES academic_sessions(id),
      status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE'
    );

    -- Student enrollments
    CREATE TABLE IF NOT EXISTS student_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id),
      semester_id INTEGER NOT NULL REFERENCES semesters(id),
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
      enrollment_date DATE DEFAULT CURRENT_DATE,
      UNIQUE(student_id, subject_id)
    );

    -- Subject criteria
    CREATE TABLE IF NOT EXISTS subject_criteria (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER UNIQUE NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      min_attendance_pct REAL DEFAULT 75.0,
      min_mst_marks REAL DEFAULT 15.0,
      max_mst_marks REAL DEFAULT 25.0,
      required_assignments INTEGER DEFAULT 8,
      mst_calc_method TEXT CHECK(mst_calc_method IN ('BEST', 'AVERAGE', 'LATEST', 'TOTAL')) DEFAULT 'BEST',
      assignment_completion_pct REAL DEFAULT 100.0,
      created_by INTEGER REFERENCES users(id),
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Attendance sessions
    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      lecture_type TEXT CHECK(lecture_type IN ('Theory', 'Lab', 'Tutorial', 'Other')) NOT NULL,
      taken_by INTEGER REFERENCES users(id),
      total_students INTEGER DEFAULT 0,
      present_count INTEGER DEFAULT 0,
      absent_count INTEGER DEFAULT 0,
      leave_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(subject_id, section_id, date, lecture_type)
    );

    -- Attendance individual student records
    CREATE TABLE IF NOT EXISTS attendance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      status TEXT CHECK(status IN ('PRESENT', 'ABSENT', 'LEAVE')) NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(session_id, student_id)
    );

    -- Attendance edit history
    CREATE TABLE IF NOT EXISTS attendance_edit_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendance_record_id INTEGER NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id),
      session_id INTEGER NOT NULL REFERENCES attendance_sessions(id),
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      changed_by INTEGER REFERENCES users(id),
      reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- MST Records
    CREATE TABLE IF NOT EXISTS mst_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      mst_name TEXT NOT NULL,
      marks_obtained REAL NOT NULL,
      max_marks REAL NOT NULL DEFAULT 25.0,
      date DATE NOT NULL,
      entered_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, subject_id, mst_name)
    );

    -- MST Edit History
    CREATE TABLE IF NOT EXISTS mst_edit_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mst_record_id INTEGER NOT NULL REFERENCES mst_records(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id),
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      old_marks REAL NOT NULL,
      new_marks REAL NOT NULL,
      changed_by INTEGER REFERENCES users(id),
      reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Assignments
    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER REFERENCES sections(id),
      title TEXT NOT NULL,
      description TEXT,
      max_marks REAL DEFAULT 10.0,
      due_date DATE NOT NULL,
      status TEXT CHECK(status IN ('ACTIVE', 'CLOSED')) DEFAULT 'ACTIVE',
      created_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Assignment Submissions
    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      status TEXT CHECK(status IN ('SUBMITTED', 'NOT_SUBMITTED', 'EVALUATED')) DEFAULT 'NOT_SUBMITTED',
      marks REAL DEFAULT 0.0,
      submitted_at DATETIME,
      evaluated_by INTEGER REFERENCES users(id),
      remarks TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(assignment_id, student_id)
    );

    -- Eligibility Results (Per student per subject)
    CREATE TABLE IF NOT EXISTS eligibility_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      attendance_pct REAL DEFAULT 0.0,
      mst_final_marks REAL DEFAULT 0.0,
      mst_max_marks REAL DEFAULT 25.0,
      assignments_completed INTEGER DEFAULT 0,
      assignments_required INTEGER DEFAULT 0,
      status TEXT CHECK(status IN ('CLEARED', 'PENDING', 'EXTRA_ASSIGNMENT_REQUIRED')) NOT NULL,
      extra_assignment_required INTEGER DEFAULT 0,
      last_calculated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, subject_id)
    );

    -- Eligibility Failures (Detailed breakdowns of failed criteria)
    CREATE TABLE IF NOT EXISTS eligibility_failures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      eligibility_result_id INTEGER NOT NULL REFERENCES eligibility_results(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id),
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      criteria_type TEXT NOT NULL,
      required_value TEXT NOT NULL,
      actual_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Extra Assignments
    CREATE TABLE IF NOT EXISTS extra_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      failed_criteria TEXT NOT NULL,
      reason TEXT NOT NULL,
      title TEXT,
      description TEXT,
      due_date DATE,
      status TEXT CHECK(status IN ('REQUIRED', 'ASSIGNED', 'SUBMITTED', 'COMPLETED', 'CANCELLED')) DEFAULT 'REQUIRED',
      assigned_by INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- No Dues Certificates
    CREATE TABLE IF NOT EXISTS no_dues_certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_number TEXT UNIQUE NOT NULL,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      academic_session_id INTEGER REFERENCES academic_sessions(id),
      semester_id INTEGER REFERENCES semesters(id),
      status TEXT CHECK(status IN ('ISSUED', 'REVOKED')) DEFAULT 'ISSUED',
      verification_code TEXT UNIQUE NOT NULL,
      generated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      module TEXT NOT NULL,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Audit Logs (Immutable ledger)
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      user_name TEXT NOT NULL,
      role TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      reason TEXT,
      ip_address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Reports metadata
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_type TEXT NOT NULL,
      title TEXT NOT NULL,
      generated_by INTEGER REFERENCES users(id),
      parameters TEXT,
      file_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Professor Forward NoDues (per student per subject forwarding record)
    CREATE TABLE IF NOT EXISTS professor_forward_nodues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      professor_id INTEGER NOT NULL REFERENCES professor_profiles(id) ON DELETE CASCADE,
      academic_session_id INTEGER REFERENCES academic_sessions(id),
      semester_id INTEGER REFERENCES semesters(id),

      -- Snapshot of eligibility at time of forwarding
      eligibility_status TEXT CHECK(eligibility_status IN ('ELIGIBLE', 'NOT_ELIGIBLE')) NOT NULL,
      forward_status TEXT CHECK(forward_status IN ('FORWARDED', 'PENDING')) NOT NULL DEFAULT 'PENDING',
      failed_criteria TEXT,
      remarks TEXT,

      forwarded_at DATETIME,
      forwarded_by INTEGER REFERENCES users(id),
      last_updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,

      -- HOD final status (set by HOD after reviewing)
      hod_final_status TEXT CHECK(hod_final_status IN ('PENDING', 'READY', 'FINALIZED')) DEFAULT 'PENDING',
      hod_finalized_at DATETIME,
      hod_finalized_by INTEGER REFERENCES users(id),

      UNIQUE(student_id, subject_id)
    );

    -- HOD Subject Forwarding Summary (aggregate per subject+section forwarding action)
    CREATE TABLE IF NOT EXISTS professor_subject_forward_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      professor_id INTEGER NOT NULL REFERENCES professor_profiles(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      academic_session_id INTEGER REFERENCES academic_sessions(id),
      semester_id INTEGER REFERENCES semesters(id),

      eligible_count INTEGER DEFAULT 0,
      not_eligible_count INTEGER DEFAULT 0,
      forwarded_count INTEGER DEFAULT 0,
      pending_count INTEGER DEFAULT 0,
      total_count INTEGER DEFAULT 0,

      status TEXT CHECK(status IN ('NOT_FORWARDED', 'PARTIALLY_FORWARDED', 'FORWARDED')) DEFAULT 'NOT_FORWARDED',
      forwarded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      forwarded_by INTEGER REFERENCES users(id),

      UNIQUE(professor_id, subject_id, section_id)
    );

    -- Indexes for high-performance query execution
    CREATE INDEX IF NOT EXISTS idx_student_roll ON student_profiles(roll_number);
    CREATE INDEX IF NOT EXISTS idx_prof_emp_id ON professor_profiles(employee_id);
    CREATE INDEX IF NOT EXISTS idx_subject_code ON subjects(code);
    CREATE INDEX IF NOT EXISTS idx_att_session_query ON attendance_sessions(subject_id, section_id, date);
    CREATE INDEX IF NOT EXISTS idx_att_records_student ON attendance_records(student_id);
    CREATE INDEX IF NOT EXISTS idx_mst_records_student ON mst_records(student_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_eligibility_lookup ON eligibility_results(student_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_forward_nodues_lookup ON professor_forward_nodues(student_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_forward_nodues_subject ON professor_forward_nodues(subject_id, section_id);
    CREATE INDEX IF NOT EXISTS idx_subject_forward_log ON professor_subject_forward_log(subject_id, section_id);
  `);
}

export default initializeSchema;
