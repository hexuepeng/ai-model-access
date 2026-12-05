CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active')),
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- The journal (ADR-0003). A wallet has no stored balance of its own: its state is
-- the after-values of its latest entry.
CREATE TABLE ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  action TEXT NOT NULL CHECK (action IN ('credit', 'reserve', 'settle', 'release', 'refund')),
  amount_e4 INTEGER NOT NULL CHECK (amount_e4 >= 0),
  balance_before_e4 INTEGER NOT NULL,
  balance_after_e4 INTEGER NOT NULL CHECK (balance_after_e4 >= 0),
  hold_before_e4 INTEGER NOT NULL,
  hold_after_e4 INTEGER NOT NULL CHECK (hold_after_e4 >= 0),
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (balance_after_e4 >= hold_after_e4)
);

CREATE INDEX ledger_entries_by_account ON ledger_entries (account_id, id);

CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries is append-only');
END;

CREATE TRIGGER ledger_entries_no_delete BEFORE DELETE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries is append-only');
END;
