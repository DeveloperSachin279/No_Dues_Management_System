-- 003_auth_infra.sql — authentication & account-recovery infrastructure.
-- 1) must_change_password: seeded/default-password users are forced through a
--    password change before any other API usage (real security control, not a demo flag).
-- 2) password_reset_tokens: hashed, single-use, expiring reset tokens.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prt_user   ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_prt_expiry ON password_reset_tokens(expires_at);

-- After a successful reset we consume the token; stale tokens expire via lookup.
CREATE INDEX IF NOT EXISTS idx_prt_hash ON password_reset_tokens(token_hash);

ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_api_owner ON password_reset_tokens;
CREATE POLICY p_api_owner ON password_reset_tokens FOR ALL TO anon, authenticated USING (false);
REVOKE ALL ON password_reset_tokens FROM anon, authenticated;

-- Seeded users (default passwords) must change password on first login
UPDATE users SET must_change_password = TRUE WHERE must_change_password IS DISTINCT FROM TRUE;
