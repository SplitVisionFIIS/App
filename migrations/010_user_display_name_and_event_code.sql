ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(60);
UPDATE users SET display_name = username WHERE display_name IS NULL;

ALTER TABLE events ADD COLUMN IF NOT EXISTS join_code VARCHAR(12);
UPDATE events
SET join_code = UPPER(SUBSTRING(md5(id::text), 1, 6))
WHERE join_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_events_join_code
  ON events (UPPER(join_code))
  WHERE join_code IS NOT NULL;
