-- Store fixed service fee (Rp1.500) separately from channel admin fee (VA Rp3.500 / QRIS 1%).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS service_fee BIGINT NOT NULL DEFAULT 0;
