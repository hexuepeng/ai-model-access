import { Hono } from "hono";
import type { AppDeps } from "../app";
import { readJsonObject, type AppEnv } from "../http";
import { idempotentWrite } from "../idempotency";
import { getWallet, toWalletView } from "../ledger";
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

  routes.post("/:orderNo/confirm", (c) =>
    idempotentWrite(c, deps, {}, (tx) => {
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
    }),
  );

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
