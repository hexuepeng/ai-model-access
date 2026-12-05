import { randomInt } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
  MoneyError,
  formatYuan,
  parseYuan,
  toMoney,
  type AmountE4,
} from "@ama/money";
import type { Clock } from "./app";
import { writeTransaction, type Executor } from "./db";
import { ApiProblem } from "./http";
import { credit, refund } from "./ledger";
import { deliverMessage } from "./messages";
import { inAppNotificationsEnabled } from "./preferences";
import { topupOrders } from "./schema";

export type TopupOrder = typeof topupOrders.$inferSelect;

/** Per-order ceiling, so a typo cannot push a wallet toward amounts that stop being exact. */
export const MAX_TOPUP_E4: AmountE4 = parseYuan("1000000");

const ORDER_NO_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// 模拟充值单 numbers start with our own prefix, never a third party's.
function newOrderNo(clock: Clock): string {
  const day = clock.now().toISOString().slice(0, 10).replaceAll("-", "");
  let suffix = "";
  for (let i = 0; i < 8; i += 1)
    suffix += ORDER_NO_ALPHABET[randomInt(ORDER_NO_ALPHABET.length)];
  return `SIM${day}${suffix}`;
}

/** Turns a yuan string from a request into the amount of a 充值单, or rejects it. */
export function parseTopupAmount(input: unknown): AmountE4 {
  const problem = new ApiProblem(
    400,
    "invalid_amount",
    "充值金额必须大于 0 且不超过 1,000,000 元",
  );
  if (typeof input !== "string") throw problem;
  let amountE4: AmountE4;
  try {
    amountE4 = parseYuan(input);
  } catch (error) {
    if (error instanceof MoneyError) throw problem;
    throw error;
  }
  if (amountE4 <= 0 || amountE4 > MAX_TOPUP_E4) throw problem;
  return amountE4;
}

export function createTopupOrder(
  db: Executor,
  clock: Clock,
  input: { accountId: number; amountE4: AmountE4 },
): TopupOrder {
  return db
    .insert(topupOrders)
    .values({
      orderNo: newOrderNo(clock),
      accountId: input.accountId,
      amountE4: input.amountE4,
      status: "pending",
      createdAt: clock.now(),
    })
    .returning()
    .get();
}

/**
 * 模拟充值: marks the caller's 待支付 order 成功 and appends its 入账, together.
 * An order that already succeeded is returned unchanged, so it is credited at most once.
 */
export function confirmSimulatedPayment(
  db: Executor,
  clock: Clock,
  input: { accountId: number; orderNo: string; notify?: boolean },
): TopupOrder {
  return writeTransaction(db, (tx) => {
    const ownOrder = and(
      eq(topupOrders.orderNo, input.orderNo),
      eq(topupOrders.accountId, input.accountId),
    );
    const order = tx.select().from(topupOrders).where(ownOrder).get();
    if (!order)
      throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
    if (order.status === "succeeded") return order;
    if (order.status !== "pending") {
      throw new ApiProblem(
        409,
        "topup_order_not_payable",
        "该充值单当前状态不能支付",
      );
    }
    credit(tx, clock, {
      accountId: order.accountId,
      amountE4: order.amountE4,
      ref: { type: "topup_order", id: order.orderNo },
    });
    if (
      input.notify !== false &&
      inAppNotificationsEnabled(tx, order.accountId)
    ) {
      deliverMessage(tx, clock, {
        accountId: order.accountId,
        category: "account_funds",
        title: "模拟充值已到账",
        body: `练习充值 ¥${formatYuan(order.amountE4)} 已记入账本。`,
      });
    }
    return tx
      .update(topupOrders)
      .set({ status: "succeeded", paidAt: clock.now() })
      .where(ownOrder)
      .returning()
      .get();
  });
}

/**
 * Simulated refund of a 成功 order: 退款 of its full amount, then 已退款. Refused, leaving
 * the order 成功, when part of that money is held or already spent. Operator and fixture
 * use only; real payment refunds belong to 切片 B.
 */
export function refundTopupOrder(
  db: Executor,
  clock: Clock,
  input: { orderNo: string },
): TopupOrder {
  return writeTransaction(db, (tx) => {
    const order = tx
      .select()
      .from(topupOrders)
      .where(eq(topupOrders.orderNo, input.orderNo))
      .get();
    if (!order)
      throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
    if (order.status === "refunded") return order;
    if (order.status !== "succeeded") {
      throw new ApiProblem(
        409,
        "topup_order_not_refundable",
        "只有成功的充值单可以退款",
      );
    }
    refund(tx, clock, {
      accountId: order.accountId,
      amountE4: order.amountE4,
      ref: { type: "topup_order", id: order.orderNo },
    });
    return tx
      .update(topupOrders)
      .set({ status: "refunded" })
      .where(eq(topupOrders.id, order.id))
      .returning()
      .get();
  });
}

/**
 * Closes the caller's 待支付 order so it can no longer be paid. Closing an order that is
 * already 已关闭 changes nothing; any other state is refused.
 */
export function closeTopupOrder(
  db: Executor,
  input: { accountId: number; orderNo: string },
): TopupOrder {
  return writeTransaction(db, (tx) => {
    const ownOrder = and(
      eq(topupOrders.orderNo, input.orderNo),
      eq(topupOrders.accountId, input.accountId),
    );
    const order = tx.select().from(topupOrders).where(ownOrder).get();
    if (!order)
      throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
    if (order.status === "closed") return order;
    if (order.status !== "pending") {
      throw new ApiProblem(
        409,
        "topup_order_not_closable",
        "只有待支付的充值单可以关闭",
      );
    }
    return tx
      .update(topupOrders)
      .set({ status: "closed" })
      .where(ownOrder)
      .returning()
      .get();
  });
}

export function listTopupOrders(db: Executor, accountId: number): TopupOrder[] {
  return db
    .select()
    .from(topupOrders)
    .where(eq(topupOrders.accountId, accountId))
    .orderBy(asc(topupOrders.id))
    .all();
}

export function toTopupOrderView(order: TopupOrder) {
  return {
    orderNo: order.orderNo,
    amount: toMoney(order.amountE4),
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
  };
}
