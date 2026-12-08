import { toMoney } from "@ama/money";
import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { idempotentWrite, runExternalEffect } from "../idempotency";
import { getWallet, toWalletView } from "../ledger";
import { issueSandboxIntent } from "../payments";
import { paymentIntents } from "../schema";
import {
  closeTopupOrder,
  confirmSimulatedPayment,
  createTopupOrder,
  listTopupOrders,
  parseTopupAmount,
  toTopupOrderView,
} from "../topups";

export function topupRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) =>
    c.json({
      orders: listTopupOrders(database.db, c.get("account").id).map(
        toTopupOrderView,
      ),
    }),
  );

  routes.post("/", async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const order = createTopupOrder(tx, clock, {
        accountId: c.get("account").id,
        amountE4: parseTopupAmount(body.amount),
      });
      return { status: 201, body: { order: toTopupOrderView(order) } };
    });
  });

  const requirePaymentSandbox = () => {
    if (deps.services.payments.mode() !== "sandbox") {
      throw new ApiProblem(
        403,
        "sandbox_disabled",
        "当前环境未启用练习沙箱支付",
      );
    }
  };

  const requireRemittanceSandbox = () => {
    if (deps.services.remittance.mode() !== "sandbox") {
      throw new ApiProblem(
        403,
        "sandbox_disabled",
        "当前环境未启用练习沙箱汇款",
      );
    }
  };

  routes.post("/:orderNo/confirm", (c) => {
    requirePaymentSandbox();
    return idempotentWrite(c, deps, {}, (tx) => {
      const accountId = c.get("account").id;
      const order = confirmSimulatedPayment(tx, clock, {
        accountId,
        orderNo: c.req.param("orderNo"),
      });
      return {
        status: 200,
        body: {
          order: toTopupOrderView(order),
          wallet: toWalletView(getWallet(tx, accountId)),
        },
      };
    });
  });

  routes.post("/:orderNo/sandbox-payment", (c) => {
    requirePaymentSandbox();
    return idempotentWrite(c, deps, { channel: "sandbox-payment" }, (tx) => {
      const intent = issueSandboxIntent(tx, clock, {
        accountId: c.get("account").id,
        orderNo: c.req.param("orderNo"),
        provider: "sandbox-payment",
      });
      const view = {
        provider: intent.provider,
        providerRef: intent.providerRef,
        orderNo: intent.orderNo,
        amount: toMoney(intent.amountE4),
        webhook: "/api/webhooks/payments/sandbox",
        note: "练习沙箱，不会发生真实扣款。携带 sandboxToken 通知 webhook 后才会入账。",
      };
      return {
        status: 201 as const,
        body: { ...view, sandboxToken: intent.sandboxToken },
        replayBody: view,
      };
    });
  });

  routes.post("/:orderNo/sandbox-remittance", (c) => {
    requireRemittanceSandbox();
    return idempotentWrite(c, deps, { channel: "remittance-sandbox" }, (tx) => {
      const intent = issueSandboxIntent(tx, clock, {
        accountId: c.get("account").id,
        orderNo: c.req.param("orderNo"),
        provider: "remittance-sandbox",
      });
      const view = {
        provider: intent.provider,
        providerRef: intent.providerRef,
        orderNo: intent.orderNo,
        amount: toMoney(intent.amountE4),
        webhook: "/api/webhooks/remittance/sandbox",
        note: "对公账户尚未确定。练习沙箱可凭回执入账，不会核对真实银行流水。",
      };
      return {
        status: 201 as const,
        body: { ...view, sandboxToken: intent.sandboxToken },
        replayBody: view,
      };
    });
  });

  routes.post("/:orderNo/provider-payment", async (c) => {
    if (deps.services.payments.mode() !== "http") {
      throw new ApiProblem(
        503,
        "payment_not_configured",
        "当前没有接通 HTTP 支付连接器。练习环境请使用沙箱支付。",
      );
    }
    const account = c.get("account");
    const orderNo = c.req.param("orderNo");
    const order = listTopupOrders(database.db, account.id).find(
      (item) => item.orderNo === orderNo,
    );
    if (!order)
      throw new ApiProblem(404, "topup_order_not_found", "充值单不存在");
    if (order.status !== "pending") {
      throw new ApiProblem(
        409,
        "topup_order_not_payable",
        "该充值单当前状态不能支付",
      );
    }
    return runExternalEffect(
      c,
      deps,
      { channel: "http-payment" },
      async (providerKey) => {
        const intent = await deps.services.payments.createIntent({
          orderNo,
          amountE4: order.amountE4,
          accountUid: account.uid,
          idempotencyKey: providerKey,
        });
        return {
          status: 201,
          apply(tx) {
            const now = clock.now();
            tx.insert(paymentIntents)
              .values({
                orderNo,
                provider: "payments-http",
                providerRef: intent.providerRef,
                tokenHash: null,
                status: "pending",
                amountE4: order.amountE4,
                createdAt: now,
                updatedAt: now,
              })
              .run();
          },
          body: {
            provider: "payments-http",
            providerRef: intent.providerRef,
            orderNo,
            amount: toMoney(order.amountE4),
            clientPayload: intent.clientPayload,
            note: "已交给 HTTP 支付连接器。入账以签名通知为准。",
          },
        };
      },
    );
  });

  routes.post("/:orderNo/close", (c) =>
    idempotentWrite(c, deps, {}, (tx) => {
      const order = closeTopupOrder(tx, {
        accountId: c.get("account").id,
        orderNo: c.req.param("orderNo"),
      });
      return { status: 200, body: { order: toTopupOrderView(order) } };
    }),
  );

  return routes;
}
