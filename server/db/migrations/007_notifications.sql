-- =============================================================================
-- 007_notifications.sql — Phase 10 notification inbox read paths
-- Additive indexes only; no table or data changes.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

-- Unread badge counts and the unread-only inbox filter.
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread_created
  ON notifications(user_id, created_at DESC)
  WHERE is_read = FALSE;
