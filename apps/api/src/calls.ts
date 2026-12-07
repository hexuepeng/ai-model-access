import { randomBytes } from "node:crypto";
import { and, asc, eq, lt } from "drizzle-orm";
import type { CatalogModel } from "@ama/catalog";
import {
  priceTokens,
  subtractAmounts,
  toMoney,
  type AmountE4,
} from "@ama/money";
import type { Clock } from "./app";
import { bestPay, payLabel } from "./coupons";
import { writeTransaction, type Executor } from "./db";
import { release, reserve, settle } from "./ledger";
import { calls, platformKeys } from "./schema";

export type Call = typeof calls.$inferSelect;

/** 用量 as the gateway reports it. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** Output tokens assumed, and enforced upstream, when a request does not set `max_tokens`. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

/** A hold older than this with no outcome belongs to a call that died; it is released. */
export const STALE_CALL_MS = 5 * 60_000;

/**
 * A deliberately high estimate of what a call can cost, used as its hold. Input is counted
 * as one token per UTF-8 byte of the serialized messages (a tokenizer never produces more
 * tokens than bytes); output is the `max_tokens` cap the platform enforces. Rounded up.
 */
export function estimateCharge(
  model: CatalogModel,
  messages: unknown,
  maxOutputTokens: number,
): AmountE4 {
  return priceTokens(
    {
      inputTokens: Buffer.byteLength(JSON.stringify(messages), "utf8"),
      outputTokens: maxOutputTokens,
      ...model.listPrice,
    },
    "up",
  );
}

/** Opens a 调用: records it as pending and places its 调用预占, together or not at all. */
export function beginCall(
  db: Executor,
  clock: Clock,
  input: {
    accountId: number;
    keyId: number;
    model: CatalogModel;
    estimateE4: AmountE4;
  },
): Call {
  return writeTransaction(db, (tx) => {
    const call = tx
      .insert(calls)
      .values({
        publicId: `call_${randomBytes(12).toString("hex")}`,
        accountId: input.accountId,
        keyId: input.keyId,
        modelId: input.model.id,
        modelName: input.model.displayName,
        status: "pending",
        reservedE4: input.estimateE4,
        inputPriceE4: input.model.listPrice.inputPerMillionE4,
        outputPriceE4: input.model.listPrice.outputPerMillionE4,
        startedAt: clock.now(),
      })
      .returning()
      .get();
    reserve(tx, clock, {
      accountId: call.accountId,
      callId: call.publicId,
      amountE4: input.estimateE4,
    });
    return call;
  });
}

/**
 * Closes a 调用 that answered: prices its 用量 at the 目录价 it started with and settles.
 * A call that is no longer pending (its hold was already released) is returned untouched
 * and is not charged.
 */
export function completeCall(
  db: Executor,
  clock: Clock,
  input: {
    callId: string;
    usage: Usage;
    servedModelId?: string;
    routeLabel?: string;
    attemptCount?: number;
    fallbackUsed?: boolean;
  },
): Call {
  return writeTransaction(db, (tx) => {
    const call = tx
      .select()
      .from(calls)
      .where(eq(calls.publicId, input.callId))
      .get();
    if (!call) throw new Error(`unknown call ${input.callId}`);
    if (call.status !== "pending") return call;
    const discount = bestPay(tx, clock, call.accountId, call.modelId);
    const payBps = discount?.payBps ?? 10000;
    const chargeE4 = priceTokens({
      ...input.usage,
      inputPerMillionE4: call.inputPriceE4,
      outputPerMillionE4: call.outputPriceE4,
      payBps,
    });
    const entry = settle(tx, clock, {
      accountId: call.accountId,
      callId: call.publicId,
      chargeE4,
    });
    return tx
      .update(calls)
      .set({
        status: "succeeded",
        inputTokens: input.usage.inputTokens,
        outputTokens: input.usage.outputTokens,
        chargeE4,
        settledE4: entry.amountE4,
        payBps,
        discountCode: discount?.code ?? null,
        finishedAt: clock.now(),
        servedModelId: input.servedModelId ?? call.modelId,
        routeLabel: input.routeLabel ?? null,
        attemptCount: input.attemptCount ?? 1,
        fallbackUsed: input.fallbackUsed ?? false,
        latencyMs: Math.max(
          0,
          clock.now().getTime() - call.startedAt.getTime(),
        ),
      })
      .where(eq(calls.id, call.id))
      .returning()
      .get();
  });
}

/** Closes a 调用 that produced nothing to pay for: releases its hold in full. */
export function failCall(
  db: Executor,
  clock: Clock,
  input: {
    callId: string;
    errorCode: string;
    servedModelId?: string;
    routeLabel?: string;
    attemptCount?: number;
    fallbackUsed?: boolean;
  },
): Call {
  return writeTransaction(db, (tx) => {
    const call = tx
      .select()
      .from(calls)
      .where(eq(calls.publicId, input.callId))
      .get();
    if (!call) throw new Error(`unknown call ${input.callId}`);
    if (call.status !== "pending") return call;
    release(tx, clock, { accountId: call.accountId, callId: call.publicId });
    return tx
      .update(calls)
      .set({
        status: "failed",
        errorCode: input.errorCode,
        finishedAt: clock.now(),
        servedModelId: input.servedModelId ?? call.servedModelId,
        routeLabel: input.routeLabel ?? call.routeLabel,
        attemptCount: input.attemptCount ?? call.attemptCount,
        fallbackUsed: input.fallbackUsed ?? call.fallbackUsed,
        latencyMs: Math.max(
          0,
          clock.now().getTime() - call.startedAt.getTime(),
        ),
      })
      .where(eq(calls.id, call.id))
      .returning()
      .get();
  });
}

/** Releases the holds of calls that have been pending longer than `STALE_CALL_MS`. */
export function releaseStaleCalls(db: Executor, clock: Clock): number {
  const cutoff = new Date(clock.now().getTime() - STALE_CALL_MS);
  const stale = db
    .select({ publicId: calls.publicId })
    .from(calls)
    .where(and(eq(calls.status, "pending"), lt(calls.startedAt, cutoff)))
    .all();
  for (const { publicId } of stale)
    failCall(db, clock, { callId: publicId, errorCode: "timed_out" });
  return stale.length;
}

export function listCalls(db: Executor, accountId: number) {
  return db
    .select({ call: calls, key: platformKeys })
    .from(calls)
    .innerJoin(platformKeys, eq(calls.keyId, platformKeys.id))
    .where(eq(calls.accountId, accountId))
    .orderBy(asc(calls.id))
    .all();
}

export function toCallView({
  call,
  key,
}: ReturnType<typeof listCalls>[number]) {
  return {
    id: call.publicId,
    status: call.status,
    model: { id: call.modelId, displayName: call.modelName },
    key: { id: key.publicId, name: key.name, mask: key.mask },
    inputTokens: call.inputTokens,
    outputTokens: call.outputTokens,
    listPrice: {
      unit: "per_million_tokens",
      input: toMoney(call.inputPriceE4),
      output: toMoney(call.outputPriceE4),
    },
    discount:
      call.discountCode && call.payBps < 10000
        ? `${payLabel(call.payBps)}（${call.discountCode}）`
        : null,
    /** 实际费用: what the 用量 costs. */
    charge: toMoney(call.chargeE4),
    /** What 结算 actually took from 余额; less than the charge only when there is a 缺口. */
    settled: toMoney(call.settledE4),
    shortfall: toMoney(subtractAmounts(call.chargeE4, call.settledE4)),
    errorCode: call.errorCode,
    startedAt: call.startedAt.toISOString(),
    finishedAt: call.finishedAt?.toISOString() ?? null,
    ledgerRef: { type: "call", id: call.publicId },
  };
}
