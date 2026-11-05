-- =============================================================================
-- 001_foundation.sql — No Dues & Academic Clearance Management System
-- Target: Supabase PostgreSQL (portable SQL; runs idempotently)
-- Conventions: UUID PKs, enrollment_number = stable student match key,
--              faculty-owned subject data vs TG-owned overall data vs workflow.
-- =============================================================================

-- ---------------------------------------------------------------- extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------------- identity
-- Roles: HOD, FACULTY, TG, STUDENT. Multi-role people supported via user_roles.
CREATE TABLE IF NOT EXISTS roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT UNIQUE NOT NULL CHECK (name IN ('HOD','FACULTY','TG','STUDENT'))
);

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT UNIQUE NOT NULL,
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_roles (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    UUID NOT NULL REFERENCES roles(id),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role_id)
);

-- ---------------------------------------------------------------- institution
CREATE TABLE IF NOT EXISTS departments (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS academic_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_name TEXT UNIQUE NOT NULL,           -- e.g. '2026-27'
  is_active   BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS semesters (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  semester_number INT  NOT NULL UNIQUE CHECK (semester_number BETWEEN 1 AND 10),
  name            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id),
  session_id    UUID NOT NULL REFERENCES academic_sessions(id),
  semester_id   UUID NOT NULL REFERENCES semesters(id),
  name        TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, session_id, semester_id, name)
);

-- ------------------------------------------------------------------- people
CREATE TABLE IF NOT EXISTS faculty_profiles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  TEXT UNIQUE NOT NULL,
  designation  TEXT NOT NULL DEFAULT 'Assistant Professor',
  department_id UUID REFERENCES departments(id),
  phone        TEXT,
  status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS students (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  enrollment_number TEXT UNIQUE NOT NULL,      -- STABLE matching key for Excel sync
  full_name         TEXT NOT NULL,
  email             TEXT,
  phone             TEXT,
  department_id     UUID REFERENCES departments(id),
  session_id        UUID REFERENCES academic_sessions(id),
  semester_id       UUID REFERENCES semesters(id),
  section_id        UUID REFERENCES sections(id),
  status            TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','PASSOUT')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------ academics
CREATE TABLE IF NOT EXISTS subjects (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  department_id UUID REFERENCES departments(id),
  session_id    UUID REFERENCES academic_sessions(id),
  semester_id   UUID REFERENCES semesters(id),
  credits     INT  NOT NULL DEFAULT 3,
  current_policy_version_id UUID,              -- FK added after policy tables
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  UNIQUE (code, session_id)                     -- same code may recur across years
);

CREATE TABLE IF NOT EXISTS faculty_subject_assignments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id  UUID NOT NULL REFERENCES faculty_profiles(id) ON DELETE CASCADE,
  subject_id  UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  section_id  UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  is_tg_of_section BOOLEAN NOT NULL DEFAULT FALSE,  -- convenience flag; authority via tg_* tables
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (faculty_id, subject_id, section_id)
);

-- TG authority: either explicit students or whole sections (both allowed).
CREATE TABLE IF NOT EXISTS tg_student_assignments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tg_id      UUID NOT NULL REFERENCES faculty_profiles(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES academic_sessions(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tg_id, student_id, session_id)
);

CREATE TABLE IF NOT EXISTS tg_section_assignments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tg_id      UUID NOT NULL REFERENCES faculty_profiles(id) ON DELETE CASCADE,
  section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES academic_sessions(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tg_id, section_id, session_id)
);

-- ------------------------------------------------- eligibility policies (versioned)
CREATE TABLE IF NOT EXISTS eligibility_policies (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  description TEXT,
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS eligibility_policy_versions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id     UUID NOT NULL REFERENCES eligibility_policies(id) ON DELETE CASCADE,
  version       INT  NOT NULL,
  -- Normalized thresholds (subject-scoped columns subset; extra rules via extra_rules)
  min_attendance_pct  NUMERIC(5,2) DEFAULT 75.00,
  min_mst_marks       NUMERIC(6,2) DEFAULT 15.00,
  max_mst_marks       NUMERIC(6,2) DEFAULT 25.00,
  mst_calc_method     TEXT DEFAULT 'BEST' CHECK (mst_calc_method IN ('BEST','AVERAGE','LATEST','TOTAL')),
  required_assignments INT DEFAULT 0,
  assignment_completion_pct NUMERIC(5,2) DEFAULT 100.00,
  extra_rules         JSONB DEFAULT '{}'::jsonb,
  effective_from  DATE NOT NULL,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (policy_id, version)
);

ALTER TABLE subjects
  DROP CONSTRAINT IF EXISTS subjects_current_policy_fk;
ALTER TABLE subjects
  ADD CONSTRAINT subjects_current_policy_fk
  FOREIGN KEY (current_policy_version_id)
  REFERENCES eligibility_policy_versions(id);

-- -------------------------------------------------- academic data (faculty-owned)
-- Raw MST marks, one row per exam. History preserved via excel_import_changes +
-- audit_logs; never destructive rewrites.
CREATE TABLE IF NOT EXISTS mst_records (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id    UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  exam_name     TEXT NOT NULL,                 -- normalized: 'MST1','MST2',...
  marks_obtained NUMERIC(6,2) NOT NULL,
  max_marks     NUMERIC(6,2) NOT NULL DEFAULT 25,
  source_import_id UUID,                        -- attribution; FK added later
  updated_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id, exam_name)
);

-- Raw assignment records, one row per assignment.
CREATE TABLE IF NOT EXISTS assignment_records (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id    UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  assignment_name TEXT NOT NULL,               -- normalized e.g. 'A1'...'A8'
  marks_obtained NUMERIC(6,2),
  max_marks     NUMERIC(6,2) DEFAULT 10,
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('COMPLETED','PENDING','NOT_SUBMITTED')),
  source_import_id UUID,
  updated_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id, assignment_name)
);

-- Optional granular attendance (session model retained); aggregate lives in
-- student_subject_records and can also arrive via workbook sync.
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id  UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  section_id  UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  lecture_type TEXT NOT NULL DEFAULT 'Theory' CHECK (lecture_type IN ('Theory','Lab','Tutorial','Other')),
  taken_by    UUID REFERENCES users(id),
  total_students INT  DEFAULT 0,
  present_count  INT  DEFAULT 0,
  absent_count   INT  DEFAULT 0,
  leave_count    INT  DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_id, section_id, date, lecture_type)
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id  UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('PRESENT','ABSENT','LEAVE')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, student_id)
);

-- Per student×subject aggregate + source attribution. Written by the Excel sync
-- engine and recompute pipeline; the single source for eligibility input.
CREATE TABLE IF NOT EXISTS student_subject_records (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id      UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  attendance_total   INT DEFAULT 0,
  attendance_present INT DEFAULT 0,
  attendance_pct     NUMERIC(5,2) DEFAULT 0,
  mst_best_marks     NUMERIC(6,2),
  mst_avg_marks      NUMERIC(6,2),
  assignments_total  INT DEFAULT 0,
  assignments_completed INT DEFAULT 0,
  assignments_avg_marks NUMERIC(6,2),
  last_source_import_id UUID,
  source_updated_at  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id)
);

-- Computed eligibility snapshot; policy_version_id pins historical context.
CREATE TABLE IF NOT EXISTS eligibility_results (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id      UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  policy_version_id UUID REFERENCES eligibility_policy_versions(id),
  attendance_pct NUMERIC(5,2),
  mst_final_marks NUMERIC(6,2),
  assignments_completed INT,
  assignments_required INT,
  status         TEXT NOT NULL DEFAULT 'DATA_PENDING'
                 CHECK (status IN ('DATA_PENDING','DATA_AVAILABLE','ELIGIBLE','NOT_ELIGIBLE')),
  deficient_criteria JSONB DEFAULT '[]'::jsonb,   -- [{criterion, required, actual}]
  extra_work_required BOOLEAN DEFAULT FALSE,
  recalculated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id)
);

-- ------------------------------------------------------------ TG-owned overall data
CREATE TABLE IF NOT EXISTS tg_student_records (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id     UUID NOT NULL REFERENCES academic_sessions(id),
  erp_attendance_total INT,
  erp_attendance_present INT,
  erp_attendance_pct   NUMERIC(5,2),
  fees_cleared   BOOLEAN,
  library_dues   NUMERIC(10,2),
  hostel_dues    NUMERIC(10,2),
  transport_dues NUMERIC(10,2),
  other_dues     NUMERIC(10,2),
  tg_remarks     TEXT,
  source_import_id UUID,
  updated_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, session_id)
);

-- ----------------------------------------------------- clearance workflow stages
-- Faculty stage: per student×subject.
CREATE TABLE IF NOT EXISTS subject_clearances (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id     UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  section_id     UUID REFERENCES sections(id),
  eligibility_status TEXT,                       -- snapshot at action time
  faculty_stage  TEXT NOT NULL DEFAULT 'NOT_STARTED'
                 CHECK (faculty_stage IN ('NOT_STARTED','DATA_PENDING','DATA_AVAILABLE','PENDING_VERIFICATION','VERIFIED','RETURNED_FOR_CORRECTION','FORWARDED','BLOCKED')),
  verified_at    TIMESTAMPTZ,
  verified_by    UUID REFERENCES users(id),
  remarks        TEXT,
  stale_reason   TEXT,                           -- set when source data changed after verify
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, subject_id)
);

-- TG stage: per student×session (overall clearance combining subjects + TG data).
CREATE TABLE IF NOT EXISTS tg_clearances (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id     UUID NOT NULL REFERENCES academic_sessions(id),
  tg_stage       TEXT NOT NULL DEFAULT 'NOT_STARTED'
                 CHECK (tg_stage IN ('NOT_STARTED','PENDING_VERIFICATION','VERIFIED','RETURNED_FOR_CORRECTION','FORWARDED','BLOCKED')),
  verified_at    TIMESTAMPTZ,
  verified_by    UUID REFERENCES users(id),
  remarks        TEXT,
  stale_reason   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, session_id)
);

-- HOD stage: per student×session; final decision + form forwarding.
CREATE TABLE IF NOT EXISTS hod_approvals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id     UUID NOT NULL REFERENCES academic_sessions(id),
  hod_stage      TEXT NOT NULL DEFAULT 'PENDING'
                 CHECK (hod_stage IN ('PENDING','APPROVED','REJECTED','RETURNED_FOR_CORRECTION','BLOCKED','FORM_FORWARDED','CERTIFICATE_ISSUED')),
  decided_at     TIMESTAMPTZ,
  decided_by     UUID REFERENCES users(id),
  remarks        TEXT,
  form_forwarded_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, session_id)
);

-- Every workflow action ever taken (append-only ledger, view-friendly).
CREATE TABLE IF NOT EXISTS approval_actions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     UUID REFERENCES users(id),
  actor_role   TEXT NOT NULL,
  action       TEXT NOT NULL CHECK (action IN ('VERIFY','RETURN','FORWARD','APPROVE','REJECT','BLOCK','REOPEN','STALE_MARKED')),
  record_type  TEXT NOT NULL CHECK (record_type IN ('SUBJECT','TG','HOD')),
  record_id    UUID NOT NULL,
  student_id   UUID REFERENCES students(id),
  entry_stage  TEXT,
  exit_stage   TEXT,
  reason       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------ Excel sync engine
CREATE TABLE IF NOT EXISTS excel_imports (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope          TEXT NOT NULL CHECK (scope IN ('FACULTY_SUBJECT','TG_OVERALL','HOD_STUDENTS','HOD_MASTER')),
  subject_id     UUID REFERENCES subjects(id),
  section_id     UUID REFERENCES sections(id),
  tg_id          UUID REFERENCES faculty_profiles(id),
  session_id     UUID REFERENCES academic_sessions(id),
  uploaded_by     UUID REFERENCES users(id),
  original_filename TEXT NOT NULL,
  storage_path    TEXT,                          -- Supabase Storage object
  file_hash       TEXT,                          -- sha256 (idempotency, re-upload detect)
  status          TEXT NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING','PARSING','AWAITING_MAPPING','AWAITING_CONFIRM','PROCESSING','COMPLETED','FAILED','CONFLICT')),
  sheets_count     INT,
  rows_total       INT DEFAULT 0,
  rows_new         INT DEFAULT 0,
  rows_changed     INT DEFAULT 0,
  rows_unchanged   INT DEFAULT 0,
  rows_invalid     INT DEFAULT 0,
  rows_conflict    INT DEFAULT 0,
  mapping_version  INT DEFAULT 1,
  error_detail     JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS excel_import_sheets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id    UUID NOT NULL REFERENCES excel_imports(id) ON DELETE CASCADE,
  sheet_index  INT NOT NULL,
  sheet_name   TEXT NOT NULL,
  header_row   INT,
  detected_role TEXT,                            -- e.g. 'MST','ASSIGNMENTS','ATTENDANCE','UNKNOWN'
  columns_json JSONB DEFAULT '[]'::jsonb,
  row_count    INT DEFAULT 0
);

-- Column mapping dictionary: header signature → dialect. Reused across uploads.
CREATE TABLE IF NOT EXISTS excel_column_mappings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope          TEXT NOT NULL CHECK (scope IN ('FACULTY_SUBJECT','TG_OVERALL','HOD_STUDENTS')),
  target_id      UUID,                           -- subject_id (faculty) or tg_id (TG) or NULL (HOD)
  header_signature TEXT NOT NULL,                -- normalized header list hash
  source_header  TEXT NOT NULL,
  column_index   INT,
  field_name     TEXT NOT NULL,                  -- canonical system field
  is_confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_by   UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (scope, target_id, header_signature, source_header)
);

-- Field-level change ledger per import (what changed / what was skipped / why).
CREATE TABLE IF NOT EXISTS excel_import_changes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id   UUID NOT NULL REFERENCES excel_imports(id) ON DELETE CASCADE,
  student_id  UUID REFERENCES students(id),
  row_number  INT,
  field_name  TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  outcome     TEXT NOT NULL CHECK (outcome IN ('APPLIED','UNCHANGED','INVALID','CONFLICT','NEW_RECORD')),
  detail      TEXT
);

-- ----------------------------------------------------------- support infra
CREATE TABLE IF NOT EXISTS remedial_records (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id   UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL,
  title        TEXT,
  due_date     DATE,
  status       TEXT NOT NULL DEFAULT 'REQUIRED'
               CHECK (status IN ('REQUIRED','ASSIGNED','SUBMITTED','COMPLETED','CANCELLED')),
  assigned_by  UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  message    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'INFO',
  entity_ref JSONB,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID REFERENCES users(id),
  actor_role  TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  old_value   JSONB,
  new_value   JSONB,
  reason      TEXT,
  ip_address  TEXT,
  import_ref  UUID REFERENCES excel_imports(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS no_dues_certificates (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  certificate_number TEXT UNIQUE NOT NULL,
  student_id       UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id       UUID REFERENCES academic_sessions(id),
  status           TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','REVOKED')),
  verification_code TEXT UNIQUE NOT NULL,
  generated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ================================================================ indexes
CREATE INDEX IF NOT EXISTS idx_students_section     ON students(section_id);
CREATE INDEX IF NOT EXISTS idx_students_enrollment  ON students(enrollment_number);
CREATE INDEX IF NOT EXISTS idx_fsa_faculty          ON faculty_subject_assignments(faculty_id);
CREATE INDEX IF NOT EXISTS idx_fsa_subject_section  ON faculty_subject_assignments(subject_id, section_id);
CREATE INDEX IF NOT EXISTS idx_tgsa_tg             ON tg_student_assignments(tg_id, session_id);
CREATE INDEX IF NOT EXISTS idx_tgsa_student        ON tg_student_assignments(student_id, session_id);
CREATE INDEX IF NOT EXISTS idx_mst_student_subject ON mst_records(student_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_asg_student_subject ON assignment_records(student_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_att_sessions_q      ON attendance_sessions(subject_id, section_id, date);
CREATE INDEX IF NOT EXISTS idx_att_records_student ON attendance_records(student_id);
CREATE INDEX IF NOT EXISTS idx_ssr_student_subject ON student_subject_records(student_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_elig_lookup         ON eligibility_results(student_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_subj_clear_student  ON subject_clearances(student_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_subj_clear_section  ON subject_clearances(section_id, subject_id, faculty_stage);
CREATE INDEX IF NOT EXISTS idx_tg_clear_student    ON tg_clearances(student_id, session_id);
CREATE INDEX IF NOT EXISTS idx_hod_student         ON hod_approvals(student_id, session_id);
CREATE INDEX IF NOT EXISTS idx_approval_actions_ref ON approval_actions(record_type, record_id);
CREATE INDEX IF NOT EXISTS idx_imports_status      ON excel_imports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_import_changes      ON excel_import_changes(import_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user  ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_audit_created       ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity        ON audit_logs(entity_type, entity_id);

-- ================================================================ audit immutability
-- Audit ledger is append-only: even the service role cannot UPDATE/DELETE rows
-- (revocation happens below; inserts remain possible).
CREATE OR REPLACE FUNCTION block_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_block_update ON audit_logs;
CREATE TRIGGER trg_audit_block_update BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION block_audit_mutation();
DROP TRIGGER IF EXISTS trg_audit_block_delete ON audit_logs;
CREATE TRIGGER trg_audit_block_delete BEFORE DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION block_audit_mutation();

-- public role may never mutate audit rows
REVOKE UPDATE, DELETE ON audit_logs FROM PUBLIC, anon, authenticated;

-- ================================================================ RLS (defense in depth)
-- Backend holds service_role (bypasses RLS). Browser is NEVER granted direct
-- table access; anon+authenticated access stays closed unless a table is
-- explicitly flagged public-read. Enable-in-one-pass guard.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'roles','users','user_roles','departments','academic_sessions','semesters','sections',
    'faculty_profiles','students','subjects','faculty_subject_assignments',
    'tg_student_assignments','tg_section_assignments','eligibility_policies',
    'eligibility_policy_versions','mst_records','assignment_records','attendance_sessions',
    'attendance_records','student_subject_records','eligibility_results','tg_student_records',
    'subject_clearances','tg_clearances','hod_approvals','approval_actions','excel_imports',
    'excel_import_sheets','excel_column_mappings','excel_import_changes','remedial_records',
    'notifications','audit_logs','no_dues_certificates','system_settings'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS p_api_owner ON %I', t);
    EXECUTE format($f$
      CREATE POLICY p_api_owner ON %I
      -- service_role bypasses RLS; nothing is exposed to anon/authenticated here.
      FOR ALL TO anon, authenticated USING (false);
    $f$, t);
  END LOOP;
END;
$$;
