-- 缺口: the part of a 结算's 实际费用 that could not be taken because 可用 ran out.
ALTER TABLE ledger_entries ADD COLUMN shortfall_e4 INTEGER NOT NULL DEFAULT 0 CHECK (shortfall_e4 >= 0);

-- A 调用 is reserved at most once and closed (结算 or 释放) at most once;
-- a 充值单 is refunded at most once.
CREATE UNIQUE INDEX ledger_entries_one_reserve_per_ref
  ON ledger_entries (ref_type, ref_id) WHERE action = 'reserve';
CREATE UNIQUE INDEX ledger_entries_one_closing_per_ref
  ON ledger_entries (ref_type, ref_id) WHERE action IN ('settle', 'release');
CREATE UNIQUE INDEX ledger_entries_one_refund_per_ref
  ON ledger_entries (ref_type, ref_id) WHERE action = 'refund';
