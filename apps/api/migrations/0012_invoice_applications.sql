-- A practice application has one status. Review, issuance and rejection are out of slice A.
CREATE TABLE invoice_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  application_no TEXT NOT NULL UNIQUE,
  amount_e4 INTEGER NOT NULL CHECK (amount_e4 > 0),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status = 'submitted'),
  header_kind TEXT NOT NULL CHECK (header_kind IN ('company', 'personal')),
  header_title TEXT NOT NULL,
  header_tax_id TEXT,
  header_address_phone TEXT,
  header_bank_account TEXT,
  header_email TEXT NOT NULL,
  submitted_at INTEGER NOT NULL
);
