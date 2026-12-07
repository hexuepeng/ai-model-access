-- Phase 2 control plane: governance, routes, logs, and external-service records.
-- The original accounts.status check stays 'active'. Suspension is governance_status.

ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'developer'
  CHECK (role IN ('developer', 'admin', 'operator', 'sales'));
ALTER TABLE accounts ADD COLUMN governance_status TEXT NOT NULL DEFAULT 'active'
  CHECK (governance_status IN ('active', 'suspended'));
ALTER TABLE accounts ADD COLUMN monthly_quota_e4 INTEGER;
ALTER TABLE accounts ADD COLUMN rpm_limit INTEGER;
ALTER TABLE accounts ADD COLUMN route_tier TEXT NOT NULL DEFAULT 'standard'
  CHECK (route_tier IN ('standard', 'economy', 'priority'));

ALTER TABLE calls ADD COLUMN served_model_id TEXT;
ALTER TABLE calls ADD COLUMN route_label TEXT;
ALTER TABLE calls ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE calls ADD COLUMN latency_ms INTEGER;
ALTER TABLE calls ADD COLUMN fallback_used INTEGER NOT NULL DEFAULT 0;

ALTER TABLE invoice_applications ADD COLUMN review_status TEXT NOT NULL DEFAULT 'submitted'
  CHECK (review_status IN ('submitted', 'accepted', 'rejected'));
ALTER TABLE invoice_applications ADD COLUMN review_note TEXT;
ALTER TABLE invoice_applications ADD COLUMN reviewed_at INTEGER;
ALTER TABLE invoice_applications ADD COLUMN tax_status TEXT NOT NULL DEFAULT 'not_issued'
  CHECK (tax_status IN ('not_issued', 'submitted_external', 'confirmed'));
ALTER TABLE invoice_applications ADD COLUMN tax_provider_ref TEXT;

CREATE TABLE provider_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT NOT NULL,
  label TEXT NOT NULL,
  upstream_model_id TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'economy', 'priority')),
  priority INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX provider_routes_by_model ON provider_routes (model_id, priority, id);

CREATE TABLE model_costs (
  model_id TEXT PRIMARY KEY,
  input_per_million_e4 INTEGER NOT NULL,
  output_per_million_e4 INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('estimate', 'operator'))
);

CREATE TABLE model_overrides (
  model_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  call_public_id TEXT,
  account_id INTEGER REFERENCES accounts (id),
  http_status INTEGER
);

CREATE INDEX error_logs_by_time ON error_logs (id);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  actor_account_id INTEGER REFERENCES accounts (id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL
);

CREATE INDEX audit_events_by_time ON audit_events (id);

CREATE TABLE rate_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL
);

CREATE INDEX rate_events_by_account ON rate_events (account_id, created_at);

CREATE TABLE payment_intents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  token_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  amount_e4 INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX payment_intents_by_order ON payment_intents (order_no, id);

CREATE TABLE sms_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE kyc_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
