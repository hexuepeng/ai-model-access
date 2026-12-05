CREATE TABLE topup_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  amount_e4 INTEGER NOT NULL CHECK (amount_e4 > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'closed', 'failed', 'refunded')),
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE INDEX topup_orders_by_account ON topup_orders (account_id, id);

-- A 充值单 causes at most one 入账, whatever the application code does.
CREATE UNIQUE INDEX ledger_entries_one_credit_per_ref
  ON ledger_entries (ref_type, ref_id) WHERE action = 'credit';

CREATE TABLE idempotency_keys (
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, key)
);
