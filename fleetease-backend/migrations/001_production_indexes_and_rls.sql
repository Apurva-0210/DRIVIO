-- ============================================================================
-- DRIVIO Production Migration: Performance Indexes + Row-Level Security (RLS)
-- Safe to run multiple times (IF NOT EXISTS / DROP POLICY IF EXISTS)
-- ============================================================================

-- 1. Core lookup & join indexes
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
CREATE INDEX IF NOT EXISTS idx_users_agent_code ON users (agent_code) WHERE agent_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_routes_source_dest ON routes (LOWER(source), LOWER(destination));

CREATE INDEX IF NOT EXISTS idx_schedules_route_departure ON schedules (route_id, departure);
CREATE INDEX IF NOT EXISTS idx_schedules_vehicle_id ON schedules (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_schedules_departure_date ON schedules (DATE(departure));
CREATE INDEX IF NOT EXISTS idx_schedules_status ON schedules (status);

CREATE INDEX IF NOT EXISTS idx_bookings_customer_id ON bookings (customer_id, booking_id DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_schedule_id ON bookings (schedule_id);
CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_id ON bookings (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings (status);
CREATE INDEX IF NOT EXISTS idx_bookings_time ON bookings (booking_time DESC);

CREATE INDEX IF NOT EXISTS idx_booking_seats_booking_id ON booking_seats (booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_seats_seat_label ON booking_seats (booking_id, seat_label);

CREATE INDEX IF NOT EXISTS idx_payments_booking_id ON payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (status);

CREATE INDEX IF NOT EXISTS idx_vehicles_assigned_driver ON vehicles (assigned_driver_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles (status);

CREATE INDEX IF NOT EXISTS idx_refunds_booking_id ON refunds (booking_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds (status);

CREATE INDEX IF NOT EXISTS idx_offline_bookings_schedule ON offline_bookings (schedule_id);
CREATE INDEX IF NOT EXISTS idx_offline_bookings_agent ON offline_bookings (agent_user_id);

CREATE INDEX IF NOT EXISTS idx_admin_seat_locks_schedule ON admin_seat_locks (schedule_id);

CREATE INDEX IF NOT EXISTS idx_password_reset_expires ON password_reset_tokens (expires_at);

-- 2. Two-factor authentication columns
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_backup_codes TEXT;

-- 3. Row-Level Security (RLS) policies
-- Backend binds app.user_id and app.user_role per transaction via pool.withUserContext()
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bookings_select_policy ON bookings;
CREATE POLICY bookings_select_policy ON bookings
  FOR SELECT
  USING (
    current_setting('app.user_role', true) IN ('admin', 'manager', 'agent')
    OR customer_id = NULLIF(current_setting('app.user_id', true), '')::INT
    OR current_setting('app.user_role', true) IS NULL
  );

DROP POLICY IF EXISTS bookings_insert_policy ON bookings;
CREATE POLICY bookings_insert_policy ON bookings
  FOR INSERT
  WITH CHECK (
    current_setting('app.user_role', true) IN ('admin', 'agent')
    OR customer_id = NULLIF(current_setting('app.user_id', true), '')::INT
    OR current_setting('app.user_role', true) IS NULL
  );

DROP POLICY IF EXISTS bookings_update_policy ON bookings;
CREATE POLICY bookings_update_policy ON bookings
  FOR UPDATE
  USING (
    current_setting('app.user_role', true) IN ('admin', 'manager')
    OR customer_id = NULLIF(current_setting('app.user_id', true), '')::INT
    OR current_setting('app.user_role', true) IS NULL
  );

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payments_select_policy ON payments;
CREATE POLICY payments_select_policy ON payments
  FOR SELECT
  USING (
    current_setting('app.user_role', true) IN ('admin', 'manager')
    OR EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.booking_id = payments.booking_id
        AND b.customer_id = NULLIF(current_setting('app.user_id', true), '')::INT
    )
    OR current_setting('app.user_role', true) IS NULL
  );
