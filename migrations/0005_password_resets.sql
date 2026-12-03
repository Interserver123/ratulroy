-- One-time password reset links for admin users (admin > "Forgot password?").
-- Only the SHA-256 of the token is stored; the token itself exists only in the email.
CREATE TABLE IF NOT EXISTS password_resets (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES admin_users (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  ip_hash     TEXT
);
CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets (user_id, created_at);
