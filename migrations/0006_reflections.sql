-- Answers from the private questionnaire at /moner-kotha (noindex, unlinked).
-- id is a random key made in the visitor's browser: it lets only that browser update or withdraw its entry.
CREATE TABLE IF NOT EXISTS reflections (
  id          TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  name        TEXT,
  answers     TEXT NOT NULL,
  ip_hash     TEXT
);
CREATE INDEX IF NOT EXISTS idx_reflections_ip ON reflections (ip_hash, created_at);
