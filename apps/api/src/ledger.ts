import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  addAmounts,
  subtractAmounts,
  toMoney,
  type AmountE4,
} from "@ama/money";
import type { Clock } from "./app";
import { writeTransaction, type Executor, type Tx } from "./db";
import { ApiProblem } from "./http";
import { ledgerEntries } from "./schema";

/** 钱包: 余额 and 预占 as left by the journal; 可用 is always their difference. */
export interface Wallet {
  balanceE4: AmountE4;
  holdE4: AmountE4;
}

/** What caused a 流水: a 充值单 or a 调用. */
export interface LedgerRef {
  type: "topup_order" | "call";
  id: string;
}

export type LedgerEntry = typeof ledgerEntries.$inferSelect;
type LedgerAction = LedgerEntry["action"];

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

function availableOf(wallet: Wallet): AmountE4 {
  return subtractAmounts(wallet.balanceE4, wallet.holdE4);
}

function assertNotNegative(amountE4: AmountE4): void {
  if (!Number.isSafeInteger(amountE4) || amountE4 < 0) {
    throw new Error(
      `ledger amounts are non-negative amount_e4 integers, got ${amountE4}`,
    );
  }
}

function findEntry(
  tx: Tx,
  accountId: number,
  ref: LedgerRef,
  actions: LedgerAction[],
): LedgerEntry | undefined {
  return tx
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.accountId, accountId),
        eq(ledgerEntries.refType, ref.type),
        eq(ledgerEntries.refId, ref.id),
        inArray(ledgerEntries.action, actions),
      ),
    )
    .get();
}

/**
 * The single place a 流水 is written. Callers read `before` inside the same write
 * transaction, so each entry's before-values are the previous entry's after-values.
 */
function appendEntry(
  tx: Tx,
  clock: Clock,
  accountId: number,
  before: Wallet,
  entry: {
    action: LedgerAction;
    amountE4: AmountE4;
    ref: LedgerRef;
    after: Wallet;
    shortfallE4?: AmountE4;
  },
): LedgerEntry {
  return tx
    .insert(ledgerEntries)
    .values({
      accountId,
      action: entry.action,
      amountE4: entry.amountE4,
      balanceBeforeE4: before.balanceE4,
      balanceAfterE4: entry.after.balanceE4,
      holdBeforeE4: before.holdE4,
      holdAfterE4: entry.after.holdE4,
      refType: entry.ref.type,
      refId: entry.ref.id,
      shortfallE4: entry.shortfallE4 ?? 0,
      createdAt: clock.now(),
    })
    .returning()
    .get();
}

/** 入账: 余额 rises by the amount; 预占 is untouched. */
export function credit(
  db: Executor,
  clock: Clock,
  input: { accountId: number; amountE4: AmountE4; ref: LedgerRef },
): LedgerEntry {
  assertNotNegative(input.amountE4);
  return writeTransaction(db, (tx) => {
    const before = getWallet(tx, input.accountId);
    return appendEntry(tx, clock, input.accountId, before, {
      action: "credit",
      amountE4: input.amountE4,
      ref: input.ref,
      after: {
        balanceE4: addAmounts(before.balanceE4, input.amountE4),
        holdE4: before.holdE4,
      },
    });
  });
}

/**
 * 调用预占: holds the estimated cost of a 调用. Refused when 可用 is short, so 可用 never
 * goes negative. Reserving the same call again returns its first 流水.
 */
export function reserve(
  db: Executor,
  clock: Clock,
  input: { accountId: number; callId: string; amountE4: AmountE4 },
): LedgerEntry {
  assertNotNegative(input.amountE4);
  const ref: LedgerRef = { type: "call", id: input.callId };
  return writeTransaction(db, (tx) => {
    const existing = findEntry(tx, input.accountId, ref, ["reserve"]);
    if (existing) return existing;
    const before = getWallet(tx, input.accountId);
    if (availableOf(before) < input.amountE4) {
      throw new ApiProblem(402, "insufficient_available", "可用余额不足");
    }
    return appendEntry(tx, clock, input.accountId, before, {
      action: "reserve",
      amountE4: input.amountE4,
      ref,
      after: {
        balanceE4: before.balanceE4,
        holdE4: addAmounts(before.holdE4, input.amountE4),
      },
    });
  });
}

/** Finds a call's hold, and how it was closed if it already was. */
function findCallHold(tx: Tx, accountId: number, callId: string) {
  const ref: LedgerRef = { type: "call", id: callId };
  const reserved = findEntry(tx, accountId, ref, ["reserve"]);
  if (!reserved)
    throw new ApiProblem(
      409,
      "call_not_reserved",
      "这次调用没有预占，不能结算或释放",
    );
  return {
    ref,
    heldE4: reserved.amountE4,
    closing: findEntry(tx, accountId, ref, ["settle", "release"]),
  };
}

/**
 * 结算: removes the call's hold and takes the 实际费用 from 余额. A charge above the hold
 * takes the excess from 可用 and stops when 可用 is gone; what could not be taken is
 * recorded as the 缺口. Other calls' holds are never touched. A call that was already
 * closed returns its first closing 流水.
 */
export function settle(
  db: Executor,
  clock: Clock,
  input: { accountId: number; callId: string; chargeE4: AmountE4 },
): LedgerEntry {
  assertNotNegative(input.chargeE4);
  return writeTransaction(db, (tx) => {
    const { ref, heldE4, closing } = findCallHold(
      tx,
      input.accountId,
      input.callId,
    );
    if (closing) return closing;
    const before = getWallet(tx, input.accountId);
    const takenE4 = Math.min(
      input.chargeE4,
      addAmounts(heldE4, availableOf(before)),
    );
    return appendEntry(tx, clock, input.accountId, before, {
      action: "settle",
      amountE4: takenE4,
      shortfallE4: subtractAmounts(input.chargeE4, takenE4),
      ref,
      after: {
        balanceE4: subtractAmounts(before.balanceE4, takenE4),
        holdE4: subtractAmounts(before.holdE4, heldE4),
      },
    });
  });
}

/** 释放: gives a call's whole hold back to 可用. 余额 is untouched; nothing is charged. */
export function release(
  db: Executor,
  clock: Clock,
  input: { accountId: number; callId: string },
): LedgerEntry {
  return writeTransaction(db, (tx) => {
    const { ref, heldE4, closing } = findCallHold(
      tx,
      input.accountId,
      input.callId,
    );
    if (closing) return closing;
    const before = getWallet(tx, input.accountId);
    return appendEntry(tx, clock, input.accountId, before, {
      action: "release",
      amountE4: heldE4,
      ref,
      after: {
        balanceE4: before.balanceE4,
        holdE4: subtractAmounts(before.holdE4, heldE4),
      },
    });
  });
}

/**
 * 退款: lowers 余额, but only by money that is not held. Refunding the same reference
 * again returns its first 流水.
 */
export function refund(
  db: Executor,
  clock: Clock,
  input: { accountId: number; amountE4: AmountE4; ref: LedgerRef },
): LedgerEntry {
  assertNotNegative(input.amountE4);
  return writeTransaction(db, (tx) => {
    const existing = findEntry(tx, input.accountId, input.ref, ["refund"]);
    if (existing) return existing;
    const before = getWallet(tx, input.accountId);
    if (availableOf(before) < input.amountE4) {
      throw new ApiProblem(
        409,
        "refund_exceeds_available",
        "可用余额不足以退款：已预占或已消费的资金不能退",
      );
    }
    return appendEntry(tx, clock, input.accountId, before, {
      action: "refund",
      amountE4: input.amountE4,
      ref: input.ref,
      after: {
        balanceE4: subtractAmounts(before.balanceE4, input.amountE4),
        holdE4: before.holdE4,
      },
    });
  });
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
    available: toMoney(availableOf(wallet)),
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
    ...(entry.action === "settle"
      ? { shortfall: toMoney(entry.shortfallE4) }
      : {}),
    ref: { type: entry.refType, id: entry.refId },
    createdAt: entry.createdAt.toISOString(),
  };
}
