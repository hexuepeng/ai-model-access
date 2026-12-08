-- Failure and rate-limit marks for login, verification codes, and registration.
-- Rows are counts only: no password, code, or session token is stored.

CREATE TABLE auth_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('login', 'verification', 'register')),
  subject TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX auth_attempts_lookup ON auth_attempts (scope, subject, created_at);
