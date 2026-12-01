CREATE TABLE IF NOT EXISTS mobile_rooms (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  merchant text NOT NULL DEFAULT '',
  created_at bigint NOT NULL,
  state text NOT NULL DEFAULT 'EXTRAIDO',
  tip_percent double precision NOT NULL DEFAULT 10,
  participants_json text NOT NULL DEFAULT '[]',
  items_json text NOT NULL DEFAULT '[]',
  receipt_path text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mobile_rooms_code ON mobile_rooms (code);
