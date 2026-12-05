-- 平台密钥. Only a hash of the plaintext and a display mask are stored. A deleted key keeps
-- its row (so past 调用 can still name it) but loses its hash, so it can never identify again.
CREATE TABLE platform_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  key_hash TEXT UNIQUE,
  mask TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX platform_keys_by_account ON platform_keys (account_id, id);
