import { Hono } from "hono";
import type { AppDeps } from "../app";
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
    const body = await c.req.json().catch(() => ({}));
    const event = parseSandboxWebhook(
      database.db,
      body as Record<string, unknown>,
      "sandbox-payment",
    );
    return c.json(await finish("sandbox-payment", "沙箱支付已入账", event));
  });

  routes.post("/remittance/sandbox", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const event = parseSandboxWebhook(
      database.db,
      body as Record<string, unknown>,
      "remittance-sandbox",
    );
    return c.json(await finish("remittance-sandbox", "沙箱汇款已入账", event));
  });

  routes.post("/payments/http", async (c) => {
    const raw = await c.req.text();
    const event = services.payments.parseWebhook(c.req.raw.headers, raw);
    return c.json(await finish("payments-http", "支付连接器已入账", event));
  });

  routes.post("/remittance/http", async (c) => {
    const raw = await c.req.text();
    const event = services.remittance.parseWebhook(c.req.raw.headers, raw);
    return c.json(await finish("remittance-http", "汇款连接器已入账", event));
  });

  return routes;
}
