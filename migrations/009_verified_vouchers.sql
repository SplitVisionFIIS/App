CREATE TABLE IF NOT EXISTS verified_vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_code VARCHAR(64) NOT NULL,
  wallet VARCHAR(20) NOT NULL,
  amount_cents INT NOT NULL DEFAULT 0,
  session_id VARCHAR(64),
  image_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_verified_vouchers_op_code
  ON verified_vouchers (lower(operation_code))
  WHERE operation_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_verified_vouchers_img_hash
  ON verified_vouchers (image_hash)
  WHERE image_hash IS NOT NULL;
