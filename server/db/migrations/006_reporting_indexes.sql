-- =============================================================================
-- 006_reporting_indexes.sql — Phase 9 reporting & audit read paths
-- Additive indexes only; no table or data changes.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_students_session_status
  ON students(session_id, status);

CREATE INDEX IF NOT EXISTS idx_approval_actions_created
  ON approval_actions(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_approval_actions_student_created
  ON approval_actions(student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_approval_actions_type_created
  ON approval_actions(record_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_action_created
  ON audit_logs(action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_actor_created
  ON audit_logs(actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_subject_clearances_stage
  ON subject_clearances(faculty_stage);

CREATE INDEX IF NOT EXISTS idx_hod_approvals_stage
  ON hod_approvals(hod_stage);
