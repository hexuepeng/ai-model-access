CREATE TABLE notification_preferences (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id),
  in_app INTEGER NOT NULL CHECK (in_app IN (0, 1))
);
