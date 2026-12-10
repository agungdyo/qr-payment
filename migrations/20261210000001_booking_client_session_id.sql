ALTER TABLE bookings
    ADD COLUMN IF NOT EXISTS client_session_id TEXT;
