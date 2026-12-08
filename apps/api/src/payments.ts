import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { formatYuan, type AmountE4 } from "@ama/money";
import { and, desc, eq } from "drizzle-orm";
import { recordAudit } from "./audit";
import type { Clock } from "./app";
import { writeTransaction, type Executor } from "./db";
import { ApiProblem } from "./http";
import { credit } from "./ledger";
import { deliverMessage } from "./messages";
import { inAppNotificationsEnabled } from "./preferences";
import { paymentIntents, topupOrders } from "./schema";

export interface PaymentEvent {
  orderNo: string;
  providerRef: string;
  status: "succeeded" | "failed";
  amountE4: number;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface SandboxIntent {
  provider: string;
  providerRef: string;
  sandboxToken: string;
  amountE4: AmountE4;
  orderNo: string;
}

/**
 * Opens a sandbox intent for a pending top-up. The plaintext token is returned once;
 * only its hash is stored, and a replay of the idempotent request does not mint another.
 */
export function issueSandboxIntent(
  db: Executor,
  clock: Clock,
  input: { accountId: number; orderNo: string; provider: string },
): SandboxIntent {
  const order = db
    .select()
    .from(topupOrders)
    .where(
      and(
        eq(topupOrders.orderNo, input.orderNo),
        eq(topupOrders.accountId, input.accountId),
      ),
    )
    .get();
  if (!order)
    throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
  if (order.status !== "pending") {
    throw new ApiProblem(
      409,
      "topup_order_not_payable",
      "该充值单当前状态不能支付",
    );
  }
  const sandboxToken = randomBytes(32).toString("base64url");
  const providerRef = `${input.provider}_${randomBytes(8).toString("hex")}`;
  const now = clock.now();
  db.insert(paymentIntents)
    .values({
      orderNo: order.orderNo,
      provider: input.provider,
      providerRef,
      tokenHash: hashToken(sandboxToken),
      status: "pending",
      amountE4: order.amountE4,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return {
    provider: input.provider,
    providerRef,
    sandboxToken,
    amountE4: order.amountE4,
    orderNo: order.orderNo,
  };
}

export function parseSandboxWebhook(
  db: Executor,
  body: Record<string, unknown>,
  provider: string,
): PaymentEvent {
  const orderNo = typeof body.orderNo === "string" ? body.orderNo : "";
  const providerRef =
    typeof body.providerRef === "string" ? body.providerRef : "";
  const token = typeof body.token === "string" ? body.token : "";
  const status =
    body.status === "succeeded" || body.status === "failed" ? body.status : "";
  const amountE4 = body.amountE4;
  if (
    !orderNo ||
    !providerRef ||
    !token ||
    !status ||
    typeof amountE4 !== "number"
  ) {
    throw new ApiProblem(400, "invalid_webhook", "沙箱通知缺少必要字段");
  }
  const intent = db
    .select()
    .from(paymentIntents)
    .where(
      and(
        eq(paymentIntents.orderNo, orderNo),
        eq(paymentIntents.provider, provider),
        eq(paymentIntents.providerRef, providerRef),
      ),
    )
    .orderBy(desc(paymentIntents.id))
    .get();
  if (
    intent?.tokenHash?.length !== 64 ||
    !timingSafeEqual(
      Buffer.from(intent.tokenHash, "hex"),
      Buffer.from(hashToken(token), "hex"),
    )
  ) {
    throw new ApiProblem(401, "invalid_webhook_token", "沙箱通知无法核对");
  }
  if (intent.amountE4 !== amountE4) {
    throw new ApiProblem(
      409,
      "payment_amount_mismatch",
      "通知金额与充值单不一致",
    );
  }
  return { orderNo, providerRef, status, amountE4 };
}

/**
 * Ledger hook for any payment or remittance adapter. A succeeded event credits the
 * wallet at most once. A repeated notification returns the order unchanged.
 */
export function applyPaymentEvent(
  db: Executor,
  clock: Clock,
  input: PaymentEvent & { provider: string; notifyTitle: string },
): { orderNo: string; status: string; credited: boolean } {
  return writeTransaction(db, (tx) => {
    const order = tx
      .select()
      .from(topupOrders)
      .where(eq(topupOrders.orderNo, input.orderNo))
      .get();
    if (!order)
      throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
    const intentScope = and(
      eq(paymentIntents.orderNo, input.orderNo),
      eq(paymentIntents.provider, input.provider),
      eq(paymentIntents.providerRef, input.providerRef),
    );
    const intent = tx.select().from(paymentIntents).where(intentScope).get();
    if (!intent) {
      throw new ApiProblem(
        404,
        "payment_intent_not_found",
        "支付受理记录不存在",
      );
    }
    if (
      order.amountE4 !== input.amountE4 ||
      intent.amountE4 !== input.amountE4
    ) {
      throw new ApiProblem(
        409,
        "payment_amount_mismatch",
        "通知金额与充值单不一致",
      );
    }
    if (order.status === "succeeded") {
      return { orderNo: order.orderNo, status: order.status, credited: false };
    }
    if (order.status !== "pending") {
      throw new ApiProblem(
        409,
        "topup_order_not_payable",
        "该充值单当前状态不能入账",
      );
    }
    const now = clock.now();
    if (input.status === "failed") {
      tx.update(topupOrders)
        .set({ status: "failed" })
        .where(eq(topupOrders.id, order.id))
        .run();
      tx.update(paymentIntents)
        .set({ status: "failed", updatedAt: now })
        .where(intentScope)
        .run();
      recordAudit(tx, clock, {
        actorAccountId: null,
        action: "payment.failed",
        targetType: "topup_order",
        targetId: order.orderNo,
        summary: `${input.provider} 通知充值单失败，未入账`,
      });
      return { orderNo: order.orderNo, status: "failed", credited: false };
    }
    credit(tx, clock, {
      accountId: order.accountId,
      amountE4: order.amountE4,
      ref: { type: "topup_order", id: order.orderNo },
    });
    tx.update(topupOrders)
      .set({ status: "succeeded", paidAt: now })
      .where(eq(topupOrders.id, order.id))
      .run();
    tx.update(paymentIntents)
      .set({ status: "succeeded", updatedAt: now })
      .where(intentScope)
      .run();
    if (inAppNotificationsEnabled(tx, order.accountId)) {
      deliverMessage(tx, clock, {
        accountId: order.accountId,
        category: "account_funds",
        title: input.notifyTitle,
        body: `¥${formatYuan(order.amountE4)} 已记入账本。这是练习入账，没有发生真实扣款。`,
      });
    }
    recordAudit(tx, clock, {
      actorAccountId: null,
      action: "payment.credited",
      targetType: "topup_order",
      targetId: order.orderNo,
      summary: `${input.provider} 确认入账 ${formatYuan(order.amountE4)} 元`,
    });
    return { orderNo: order.orderNo, status: "succeeded", credited: true };
  });
}
