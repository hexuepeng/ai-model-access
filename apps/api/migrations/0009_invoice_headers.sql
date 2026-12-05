CREATE TABLE invoice_headers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  kind TEXT NOT NULL CHECK (kind IN ('company', 'personal')),
  title TEXT NOT NULL,
  tax_id TEXT,
  address_phone TEXT,
  bank_account TEXT,
  email TEXT NOT NULL,
  is_default INTEGER NOT NULL CHECK (is_default IN (0, 1)),
  created_at INTEGER NOT NULL
);
