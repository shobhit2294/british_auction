CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS rfqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  initial_close_at TIMESTAMPTZ NOT NULL,
  current_close_at TIMESTAMPTZ NOT NULL,
  forced_close_at TIMESTAMPTZ NOT NULL,
  pickup_at TIMESTAMPTZ NOT NULL,
  trigger_window_minutes INTEGER NOT NULL CHECK (trigger_window_minutes BETWEEN 1 AND 1440),
  extension_minutes INTEGER NOT NULL CHECK (extension_minutes BETWEEN 1 AND 1440),
  trigger_type VARCHAR(24) NOT NULL CHECK (trigger_type IN ('ANY_BID','ANY_RANK_CHANGE','L1_CHANGE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (starts_at < initial_close_at),
  CHECK (initial_close_at < forced_close_at),
  CHECK (current_close_at BETWEEN initial_close_at AND forced_close_at),
  CHECK (pickup_at > starts_at)
);
CREATE TABLE IF NOT EXISTS bids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id UUID NOT NULL REFERENCES rfqs(id) ON DELETE CASCADE,
  supplier_name VARCHAR(100) NOT NULL,
  supplier_key VARCHAR(100) NOT NULL,
  freight_cents BIGINT NOT NULL CHECK (freight_cents >= 0),
  origin_cents BIGINT NOT NULL CHECK (origin_cents >= 0),
  destination_cents BIGINT NOT NULL CHECK (destination_cents >= 0),
  total_cents BIGINT NOT NULL CHECK (total_cents > 0),
  transit_days INTEGER NOT NULL CHECK (transit_days BETWEEN 1 AND 365),
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bids_rfq_supplier ON bids(rfq_id,supplier_key,total_cents,created_at);
CREATE INDEX IF NOT EXISTS idx_bids_rfq_price ON bids(rfq_id,total_cents,created_at);
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id UUID NOT NULL REFERENCES rfqs(id) ON DELETE CASCADE,
  bid_id UUID REFERENCES bids(id) ON DELETE SET NULL,
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('CREATED','BID','EXTENSION')),
  message TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_events_rfq_time ON events(rfq_id,created_at DESC);
