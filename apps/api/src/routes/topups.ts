import { Hono } from "hono";
import type { AppDeps } from "../app";
import { readJsonObject, type AppEnv } from "../http";
import { getWallet, toWalletView } from "../ledger";
import {
  confirmSimulatedPayment,
  createTopupOrder,
  listTopupOrders,
  parseTopupAmount,
  toTopupOrderView,
} from "../topups";

export function topupRoutes({ database, clock }: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { db } = database;

  routes.get("/", (c) =>
    c.json({
      orders: listTopupOrders(db, c.get("account").id).map(toTopupOrderView),
    }),
  );

  routes.post("/", async (c) => {
    const { amount } = await readJsonObject(c);
    const amountE4 = parseTopupAmount(amount);
    const order = createTopupOrder(db, clock, {
      accountId: c.get("account").id,
      amountE4,
    });
    return c.json({ order: toTopupOrderView(order) }, 201);
  });

  routes.post("/:orderNo/confirm", (c) => {
    const accountId = c.get("account").id;
    const order = confirmSimulatedPayment(db, clock, {
      accountId,
      orderNo: c.req.param("orderNo"),
    });
    return c.json({
      order: toTopupOrderView(order),
      wallet: toWalletView(getWallet(db, accountId)),
    });
  });

  return routes;
}
