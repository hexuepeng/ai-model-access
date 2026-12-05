CREATE TABLE coupons (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- model_id '*' means the rate applies to every model. pay_bps is the share of 目录价 that is charged.
CREATE TABLE coupon_rates (
  code TEXT NOT NULL REFERENCES coupons (code),
  model_id TEXT NOT NULL,
  pay_bps INTEGER NOT NULL CHECK (pay_bps > 0 AND pay_bps <= 10000),
  PRIMARY KEY (code, model_id)
);

-- A code can be redeemed once in total.
CREATE TABLE coupon_redemptions (
  code TEXT PRIMARY KEY REFERENCES coupons (code),
  account_id INTEGER NOT NULL REFERENCES accounts (id),
  redeemed_at INTEGER NOT NULL
);

CREATE TABLE coupon_guards (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id),
  fail_streak INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  banned_until INTEGER,
  lock_times TEXT NOT NULL DEFAULT '[]'
);
