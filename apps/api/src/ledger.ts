import { asc, desc, eq } from "drizzle-orm";
import {
  addAmounts,
  subtractAmounts,
  toMoney,
  type AmountE4,
} from "@ama/money";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { ledgerEntries } from "./schema";

/** 钱包: 余额 and 预占 as left by the journal; 可用 is always their difference. */
export interface Wallet {
  balanceE4: AmountE4;
  holdE4: AmountE4;
}

/** What caused a 流水: a 充值单 or, later, a 调用. */
export interface LedgerRef {
  type: "topup_order";
  id: string;
}

export type LedgerEntry = typeof ledgerEntries.$inferSelect;

/** Derives the wallet from the journal: the after-values of the latest entry, or zero. */
export function getWallet(db: Executor, accountId: number): Wallet {
  const latest = db
    .select({
      balanceE4: ledgerEntries.balanceAfterE4,
      holdE4: ledgerEntries.holdAfterE4,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.accountId, accountId))
    .orderBy(desc(ledgerEntries.id))
    .limit(1)
    .get();
  return latest ?? { balanceE4: 0, holdE4: 0 };
}

/**
 * The single place a 流水 is written. Reading the wallet and appending the entry happen in
 * one transaction, so each entry's before-values are the previous entry's after-values.
 */
function appendEntry(
  db: Executor,
  clock: Clock,
  input: {
    accountId: number;
    action: LedgerEntry["action"];
    amountE4: AmountE4;
    ref: LedgerRef;
  },
  apply: (wallet: Wallet) => Wallet,
): LedgerEntry {
  return db.transaction((tx) => {
    const before = getWallet(tx, input.accountId);
    const after = apply(before);
    return tx
      .insert(ledgerEntries)
      .values({
        accountId: input.accountId,
        action: input.action,
        amountE4: input.amountE4,
        balanceBeforeE4: before.balanceE4,
        balanceAfterE4: after.balanceE4,
        holdBeforeE4: before.holdE4,
        holdAfterE4: after.holdE4,
        refType: input.ref.type,
        refId: input.ref.id,
        createdAt: clock.now(),
      })
      .returning()
      .get();
  });
}

/** 入账: 余额 rises by the amount; 预占 is untouched. */
export function credit(
  db: Executor,
  clock: Clock,
  input: { accountId: number; amountE4: AmountE4; ref: LedgerRef },
): LedgerEntry {
  return appendEntry(db, clock, { ...input, action: "credit" }, (wallet) => ({
    balanceE4: addAmounts(wallet.balanceE4, input.amountE4),
    holdE4: wallet.holdE4,
  }));
}

export function listEntries(db: Executor, accountId: number): LedgerEntry[] {
  return db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.accountId, accountId))
    .orderBy(asc(ledgerEntries.id))
    .all();
}

export function toWalletView(wallet: Wallet) {
  return {
    currency: "CNY",
    balance: toMoney(wallet.balanceE4),
    hold: toMoney(wallet.holdE4),
    available: toMoney(subtractAmounts(wallet.balanceE4, wallet.holdE4)),
  };
}

export function toEntryView(entry: LedgerEntry) {
  return {
    id: entry.id,
    action: entry.action,
    amount: toMoney(entry.amountE4),
    balanceBefore: toMoney(entry.balanceBeforeE4),
    balanceAfter: toMoney(entry.balanceAfterE4),
    holdBefore: toMoney(entry.holdBeforeE4),
    holdAfter: toMoney(entry.holdAfterE4),
    ref: { type: entry.refType, id: entry.refId },
    createdAt: entry.createdAt.toISOString(),
  };
}
