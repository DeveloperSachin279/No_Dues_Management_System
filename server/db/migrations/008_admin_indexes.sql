-- =============================================================================
-- 008_admin_indexes.sql — Phase 11 administration & retention read paths
-- Additive indexes only; no table or data changes.
-- =============================================================================

-- Role-filtered user directory.
CREATE INDEX IF NOT EXISTS idx_user_roles_role_user
  ON user_roles(role_id, user_id);

-- Status-filtered user directory.
CREATE INDEX IF NOT EXISTS idx_users_status_created
  ON users(status, created_at DESC);

-- Department-wide import history (not just the uploader's own rows).
CREATE INDEX IF NOT EXISTS idx_imports_created_desc
  ON excel_imports(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_imports_scope_status_created
  ON excel_imports(scope, status, created_at DESC);

-- Read-notification retention purge. Unread rows are never purged, so the
-- partial predicate keeps the index small and exactly matches the delete.
CREATE INDEX IF NOT EXISTS idx_notifications_read_created
  ON notifications(created_at)
  WHERE is_read = TRUE;
