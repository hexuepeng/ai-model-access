import { eq } from "drizzle-orm";
import type { Clock } from "./app";
import { writeTransaction, type Executor } from "./db";
import { ApiProblem } from "./http";
import {
  couponGuards,
  couponRates,
  couponRedemptions,
  coupons,
} from "./schema";

const ALL_MODELS = "*";
const LOCK_MS = 3 * 60 * 60 * 1000;
const BAN_MS = 30 * 24 * 60 * 60 * 1000;
const LOCK_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface CouponRate {
  modelId: string | null;
  payBps: number;
}

export interface CouponDraft {
  code: string;
  name: string;
  expiresAt: Date;
  rates: CouponRate[];
}

export const PRACTICE_COUPON = {
  code: "PRAC-2026-DEMO90",
  name: "练习九折",
  payBps: 9000,
} as const;

function when(date: Date): string {
  return date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
}

function fold(code: string): string {
  return code.trim().toUpperCase();
}

function ratesOf(db: Executor, code: string): CouponRate[] {
  return db
    .select()
    .from(couponRates)
    .where(eq(couponRates.code, code))
    .all()
    .map((rate) => ({
      modelId: rate.modelId === ALL_MODELS ? null : rate.modelId,
      payBps: rate.payBps,
    }))
    .sort((a, b) => (a.modelId ?? "").localeCompare(b.modelId ?? ""));
}

function describe(rate: CouponRate): string {
  const fold = rate.payBps / 1000;
  const label = `${Number.isInteger(fold) ? String(fold) : fold.toFixed(1)} 折`;
  return rate.modelId ? `${rate.modelId} ${label}` : `全部模型 ${label}`;
}

export function describeRates(rates: CouponRate[]): string {
  return rates.map(describe).join("，");
}

interface Guard {
  failStreak: number;
  lockedUntil: Date | null;
  bannedUntil: Date | null;
  lockTimes: number[];
}

function readGuard(db: Executor, accountId: number): Guard {
  const row = db
    .select()
    .from(couponGuards)
    .where(eq(couponGuards.accountId, accountId))
    .get();
  if (!row)
    return {
      failStreak: 0,
      lockedUntil: null,
      bannedUntil: null,
      lockTimes: [],
    };
  return {
    failStreak: row.failStreak,
    lockedUntil: row.lockedUntil,
    bannedUntil: row.bannedUntil,
    lockTimes: JSON.parse(row.lockTimes) as number[],
  };
}

function writeGuard(db: Executor, accountId: number, guard: Guard): void {
  const values = {
    accountId,
    failStreak: guard.failStreak,
    lockedUntil: guard.lockedUntil,
    bannedUntil: guard.bannedUntil,
    lockTimes: JSON.stringify(guard.lockTimes),
  };
  db.insert(couponGuards)
    .values(values)
    .onConflictDoUpdate({ target: couponGuards.accountId, set: values })
    .run();
}

function refusal(guard: Guard, now: number): ApiProblem | undefined {
  if (guard.bannedUntil && guard.bannedUntil.getTime() > now) {
    return new ApiProblem(
      403,
      "coupon_banned",
      `兑换已封禁，${when(guard.bannedUntil)}（北京时间）后恢复`,
    );
  }
  if (guard.lockedUntil && guard.lockedUntil.getTime() > now) {
    return new ApiProblem(
      423,
      "coupon_locked",
      `兑换已锁定，${when(guard.lockedUntil)}（北京时间）后可再试`,
    );
  }
  return undefined;
}

function noteFailure(
  db: Executor,
  accountId: number,
  now: number,
  reason: string,
): ApiProblem {
  const guard = readGuard(db, accountId);
  guard.failStreak += 1;
  if (guard.failStreak >= 3) {
    guard.failStreak = 0;
    guard.lockTimes = [...guard.lockTimes, now].filter(
      (time) => now - time < LOCK_WINDOW_MS,
    );
    if (guard.lockTimes.length >= 3) {
      guard.bannedUntil = new Date(now + BAN_MS);
      guard.lockedUntil = null;
    } else {
      guard.lockedUntil = new Date(now + LOCK_MS);
    }
  }
  writeGuard(db, accountId, guard);
  return refusal(guard, now) ?? new ApiProblem(400, "coupon_invalid", reason);
}

/** Creates a coupon. `rates` with a null modelId is one rate for every model. */
export function createCoupon(db: Executor, draft: CouponDraft): void {
  const code = fold(draft.code);
  if (!code.startsWith("PRAC-"))
    throw new ApiProblem(400, "invalid_coupon_code", "兑换码必须以 PRAC- 开头");
  if (draft.rates.length === 0)
    throw new ApiProblem(400, "invalid_coupon_code", "请设置折扣");
  db.insert(coupons)
    .values({ code, name: draft.name, expiresAt: draft.expiresAt })
    .run();
  db.insert(couponRates)
    .values(
      draft.rates.map((rate) => ({
        code,
        modelId: rate.modelId ?? ALL_MODELS,
        payBps: rate.payBps,
      })),
    )
    .run();
}

export interface RedemptionView {
  code: string;
  name: string;
  redeemedAt: string;
  summary: string;
  rates: CouponRate[];
}

function view(
  db: Executor,
  code: string,
  name: string,
  redeemedAt: Date,
): RedemptionView {
  const rates = ratesOf(db, code);
  return {
    code,
    name,
    redeemedAt: redeemedAt.toISOString(),
    summary: describeRates(rates),
    rates,
  };
}

/**
 * Redeems a code for an account. A countable failure is returned, not thrown, so the
 * guard update commits with it. A code can be redeemed once in total.
 */
export type RedeemResult =
  { ok: true; redemption: RedemptionView } | { ok: false; problem: ApiProblem };

export function redeemCoupon(
  db: Executor,
  clock: Clock,
  input: { accountId: number; code: string },
): RedeemResult {
  return writeTransaction(db, (tx) => {
    const now = clock.now().getTime();
    const guard = readGuard(tx, input.accountId);
    const blocked = refusal(guard, now);
    if (blocked) return { ok: false as const, problem: blocked };

    const code = fold(input.code);
    const coupon = tx
      .select()
      .from(coupons)
      .where(eq(coupons.code, code))
      .get();
    const redemption = coupon
      ? tx
          .select()
          .from(couponRedemptions)
          .where(eq(couponRedemptions.code, code))
          .get()
      : undefined;
    if (!coupon || coupon.expiresAt.getTime() <= now || redemption) {
      const reason = !coupon
        ? "兑换码无效"
        : redemption
          ? "兑换码已被兑换"
          : "兑换码已过期";
      return {
        ok: false as const,
        problem: noteFailure(tx, input.accountId, now, reason),
      };
    }
    tx.insert(couponRedemptions)
      .values({ code, accountId: input.accountId, redeemedAt: new Date(now) })
      .run();
    writeGuard(tx, input.accountId, { ...guard, failStreak: 0 });
    return {
      ok: true as const,
      redemption: view(tx, code, coupon.name, new Date(now)),
    };
  });
}

export function listRedemptions(
  db: Executor,
  accountId: number,
): RedemptionView[] {
  return db
    .select({
      code: couponRedemptions.code,
      name: coupons.name,
      redeemedAt: couponRedemptions.redeemedAt,
    })
    .from(couponRedemptions)
    .innerJoin(coupons, eq(coupons.code, couponRedemptions.code))
    .where(eq(couponRedemptions.accountId, accountId))
    .all()
    .map((row) => view(db, row.code, row.name, row.redeemedAt));
}

/** Discounts still in force: redeemed and not past the coupon's expiry. */
export function activeDiscounts(
  db: Executor,
  clock: Clock,
  accountId: number,
): RedemptionView[] {
  const now = clock.now().getTime();
  return listRedemptions(db, accountId).filter((redemption) => {
    const coupon = db
      .select()
      .from(coupons)
      .where(eq(coupons.code, redemption.code))
      .get();
    return coupon !== undefined && coupon.expiresAt.getTime() > now;
  });
}

export function payLabel(payBps: number): string {
  const fold = payBps / 1000;
  return `${Number.isInteger(fold) ? String(fold) : fold.toFixed(1)} 折`;
}

/** The single best rate that applies to this model. Rates do not stack. */
export function bestPay(
  db: Executor,
  clock: Clock,
  accountId: number,
  modelId: string,
): { payBps: number; code: string; label: string } | undefined {
  let best: { payBps: number; code: string } | undefined;
  for (const redemption of activeDiscounts(db, clock, accountId)) {
    for (const rate of redemption.rates) {
      if (rate.modelId !== null && rate.modelId !== modelId) continue;
      if (!best || rate.payBps < best.payBps) {
        best = { payBps: rate.payBps, code: redemption.code };
      }
    }
  }
  return best ? { ...best, label: payLabel(best.payBps) } : undefined;
}

export function clearCouponGuard(db: Executor, accountId: number): void {
  db.delete(couponGuards).where(eq(couponGuards.accountId, accountId)).run();
}

export function couponExists(db: Executor, code: string): boolean {
  return (
    db
      .select({ code: coupons.code })
      .from(coupons)
      .where(eq(coupons.code, fold(code)))
      .get() !== undefined
  );
}
