-- =============================================================================
-- 009_notices_and_support.sql — Text-only Notice Board & Simple Help Queries
-- Notice Board: Department notices/events with safe clickable links (all roles).
-- Support Queries: Strictly separated TG vs Faculty student help requests
--   (never mixed across TG/Faculty panels, and not shown in HOD panel).
-- =============================================================================

CREATE TABLE IF NOT EXISTS department_notices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT NOT NULL,
  body            TEXT NOT NULL,
  link_url        TEXT,
  link_label      TEXT,
  category        TEXT NOT NULL DEFAULT 'GENERAL'
                  CHECK (category IN ('GENERAL','EVENT','DEADLINE','EXAM')),
  target_semester INT CHECK (target_semester IN (5, 7)),
  is_pinned       BOOLEAN NOT NULL DEFAULT FALSE,
  posted_by       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  posted_by_role  TEXT NOT NULL CHECK (posted_by_role IN ('HOD','FACULTY','TG')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_department_notices_pinned_created
  ON department_notices (is_pinned DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_department_notices_sem_created
  ON department_notices (target_semester, created_at DESC);

CREATE TABLE IF NOT EXISTS support_queries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id          UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id          UUID NOT NULL REFERENCES academic_sessions(id),
  target_type         TEXT NOT NULL CHECK (target_type IN ('TG','FACULTY')),
  subject_id          UUID REFERENCES subjects(id) ON DELETE SET NULL,
  assigned_faculty_id UUID REFERENCES faculty_profiles(id) ON DELETE SET NULL,
  topic               TEXT NOT NULL,
  message             TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
  reply_text          TEXT,
  replied_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  replied_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_queries_student_created
  ON support_queries (student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_target_status
  ON support_queries (target_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_faculty_scope
  ON support_queries (assigned_faculty_id, target_type, status, created_at DESC);

DO $$
BEGIN
  REVOKE ALL ON department_notices FROM anon;
  REVOKE ALL ON department_notices FROM authenticated;
  REVOKE ALL ON support_queries FROM anon;
  REVOKE ALL ON support_queries FROM authenticated;
EXCEPTION
  WHEN undefined_object THEN NULL;
END;
$$;

