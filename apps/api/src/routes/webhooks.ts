import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, readJsonObject } from "../http";
import { applyPaymentEvent, parseSandboxWebhook } from "../payments";

/** Payment and remittance notifications. They do not use a session; the adapter checks the proof. */
export function webhookRoutes(deps: Required<AppDeps>) {
  const routes = new Hono();
  const { database, clock, services } = deps;

  const finish = async (
    provider: string,
    notifyTitle: string,
    event: ReturnType<typeof parseSandboxWebhook>,
  ) => {
    const result = applyPaymentEvent(database.db, clock, {
      ...event,
      provider,
      notifyTitle,
    });
    return result;
  };

  routes.post("/payments/sandbox", async (c) => {
    if (services.payments.mode() !== "sandbox") {
      throw new ApiProblem(
        403,
        "sandbox_disabled",
        "当前环境未启用练习沙箱支付",
      );
    }
    const body = await readJsonObject(c);
    const event = parseSandboxWebhook(database.db, body, "sandbox-payment");
    return c.json(await finish("sandbox-payment", "沙箱支付已入账", event));
  });

  routes.post("/remittance/sandbox", async (c) => {
    if (services.remittance.mode() !== "sandbox") {
      throw new ApiProblem(
        403,
        "sandbox_disabled",
        "当前环境未启用练习沙箱汇款",
      );
    }
    const body = await readJsonObject(c);
    const event = parseSandboxWebhook(database.db, body, "remittance-sandbox");
    return c.json(await finish("remittance-sandbox", "沙箱汇款已入账", event));
  });

  routes.post("/payments/http", async (c) => {
    if (services.payments.mode() !== "http") {
      throw new ApiProblem(503, "payment_not_configured", "HTTP 连接器未启用");
    }
    const raw = await c.req.text();
    const event = services.payments.parseWebhook(c.req.raw.headers, raw);
    return c.json(await finish("payments-http", "支付连接器已入账", event));
  });

  routes.post("/remittance/http", async (c) => {
    if (services.remittance.mode() !== "http") {
      throw new ApiProblem(
        503,
        "remittance_not_configured",
        "HTTP 连接器未启用",
      );
    }
    const raw = await c.req.text();
    const event = services.remittance.parseWebhook(c.req.raw.headers, raw);
    return c.json(await finish("remittance-http", "汇款连接器已入账", event));
  });

  return routes;
}
