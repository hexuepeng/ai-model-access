-- 调用: one inference request made with a 平台密钥. Prices are copied in at call time, so a
-- later change to the 模型目录 does not rewrite history.
CREATE TABLE calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  key_id INTEGER NOT NULL REFERENCES platform_keys (id),
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  reserved_e4 INTEGER NOT NULL CHECK (reserved_e4 >= 0),
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  input_price_e4 INTEGER NOT NULL,
  output_price_e4 INTEGER NOT NULL,
  pay_bps INTEGER NOT NULL DEFAULT 10000,
  charge_e4 INTEGER NOT NULL DEFAULT 0,
  settled_e4 INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX calls_by_account ON calls (account_id, id);
CREATE INDEX calls_pending ON calls (status, started_at) WHERE status = 'pending';
