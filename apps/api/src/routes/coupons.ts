import { Hono } from "hono";
import type { AppDeps } from "../app";
import { activeDiscounts, listRedemptions, redeemCoupon } from "../coupons";
import { readJsonObject, type AppEnv } from "../http";
import { idempotentWrite } from "../idempotency";

export function couponRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) =>
    c.json({ redemptions: listRedemptions(database.db, c.get("account").id) }),
  );

  routes.get("/discounts", (c) =>
    c.json({
      discounts: activeDiscounts(database.db, clock, c.get("account").id),
    }),
  );

  routes.post("/redeem", async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const result = redeemCoupon(tx, clock, {
        accountId: c.get("account").id,
        code: typeof body.code === "string" ? body.code : "",
      });
      if (!result.ok) {
        return {
          status: result.problem.status,
          body: {
            error: {
              code: result.problem.code,
              message: result.problem.message,
            },
          },
        };
      }
      return { status: 200, body: { redemption: result.redemption } };
    });
  });

  return routes;
}
