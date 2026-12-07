import { createHmac } from "node:crypto";
import { expect, test, vi } from "vitest";
import { GatewayUnavailableError } from "../src/gateway";
import {
  ADMIN_EMAIL,
  DEMO_EMAIL,
  FIXTURE_PASSWORD,
  developerWithKey,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  scriptedGateway,
  startTestApp,
} from "./helpers";

const HELLO = {
  model: "ama-chat-standard",
  messages: [{ role: "user", content: "hello" }],
};

async function adminClient() {
  const app = startTestApp();
  const admin = await app.loggedIn(ADMIN_EMAIL);
  return { app, admin };
}

test("a developer cannot open the admin API, and an admin can read a real overview", async () => {
  const app = startTestApp();
  const developer = await app.loggedIn(DEMO_EMAIL);
  const refused = await developer.get("/api/admin/overview");
  expect(refused.status).toBe(403);
  expect((await json(refused)).error.code).toBe("forbidden");

  const admin = await app.loggedIn(ADMIN_EMAIL);
  const overview = await json(await admin.get("/api/admin/overview"));
  expect(overview.developers).toBe(2);
  expect(overview.settled.amountE4).toBeGreaterThan(0);
  expect(overview.margin.display).toMatch(/\d/);
  expect(overview.costNote).toContain("估算");
  expect(overview.adapters.map((item: { id: string }) => item.id)).toContain(
    "payments",
  );
  expect(overview.gateway.status).toBe("operational");
});

test("sales can issue a coupon but cannot change users or read the audit trail", async () => {
  const { app, admin } = await adminClient();
  const created = await admin.post(
    "/api/admin/staff",
    {
      email: "sales@practice.example",
      displayName: "练习销售",
      password: FIXTURE_PASSWORD,
      role: "sales",
    },
    idempotencyKey(),
  );
  expect(created.status).toBe(201);

  const sales = await app.loggedIn("sales@practice.example");
  expect((await sales.get("/api/admin/overview")).status).toBe(200);
  const users = await json(await sales.get("/api/admin/users"));
  expect(
    users.users.some((user: { email: string }) => user.email === DEMO_EMAIL),
  ).toBe(true);
  const patch = await sales.send(
    "PATCH",
    users.users.find((user: { email: string }) => user.email === EMPTY_EMAIL)
      .uid
      ? `/api/admin/users/${users.users.find((user: { email: string }) => user.email === EMPTY_EMAIL).uid}`
      : "/api/admin/users/missing",
    { governanceStatus: "suspended" },
    idempotencyKey(),
  );
  expect(patch.status).toBe(403);
  expect((await sales.get("/api/admin/audit")).status).toBe(403);

  const coupon = await sales.post(
    "/api/admin/coupons",
    { code: "PRAC-SALES-85", name: "销售八五折", payBps: 8500 },
    idempotencyKey(),
  );
  expect(coupon.status).toBe(201);
  expect((await json(coupon)).code).toBe("PRAC-SALES-85");
});

test("suspending an account blocks login and calls, and the audit trail records it", async () => {
  const app = startTestApp();
  const dev = await developerWithKey(app, "10");
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const users = await json(await admin.get("/api/admin/users"));
  const uid = users.users.find(
    (user: { email: string }) => user.email === EMPTY_EMAIL,
  ).uid;

  const suspended = await admin.send(
    "PATCH",
    `/api/admin/users/${uid}`,
    { governanceStatus: "suspended" },
    idempotencyKey(),
  );
  expect(suspended.status).toBe(200);

  const call = await dev.chat(HELLO);
  expect(call.status).toBe(403);
  expect((await json(call)).error.code).toBe("account_suspended");
  expect((await app.client().login(EMPTY_EMAIL)).status).toBe(403);

  const audit = await json(await admin.get("/api/admin/audit"));
  expect(
    audit.events.some(
      (event: { action: string }) => event.action === "user.update",
    ),
  ).toBe(true);
  const errors = await json(await admin.get("/api/admin/error-logs"));
  expect(
    errors.logs.some(
      (log: { code: string }) => log.code === "account_suspended",
    ),
  ).toBe(true);
});

test("a monthly quota and a per-minute cap are enforced before a hold is taken", async () => {
  const app = startTestApp();
  const dev = await developerWithKey(app, "50");
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const users = await json(await admin.get("/api/admin/users"));
  const uid = users.users.find(
    (user: { email: string }) => user.email === EMPTY_EMAIL,
  ).uid;

  const capped = await admin.send(
    "PATCH",
    `/api/admin/users/${uid}`,
    { monthlyQuota: "0.00", rpmLimit: 1 },
    idempotencyKey(),
  );
  expect(capped.status).toBe(200);
  const quota = await dev.chat(HELLO);
  expect(quota.status).toBe(402);
  expect((await json(quota)).error.code).toBe("quota_exceeded");
  expect(await dev.wallet()).toEqual([500_000, 0, 500_000]);

  await admin.send(
    "PATCH",
    `/api/admin/users/${uid}`,
    { monthlyQuota: null },
    idempotencyKey(),
  );
  expect((await dev.chat(HELLO)).status).toBe(200);
  const limited = await dev.chat(HELLO);
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("60");
});

test("the control plane falls back to the next route and keeps the call log", async () => {
  const gateway = scriptedGateway();
  const primary = gateway.chatCompletion;
  gateway.chatCompletion = async (body, signal) => {
    if (body.model === "ama-chat-standard") {
      throw new GatewayUnavailableError("primary down");
    }
    return primary(body, signal);
  };
  const app = startTestApp({ gateway });
  const dev = await developerWithKey(app, "20");
  const admin = await app.loggedIn(ADMIN_EMAIL);
  vi.spyOn(console, "error").mockImplementation(() => {});

  const added = await admin.post(
    "/api/admin/routes",
    {
      modelId: "ama-chat-standard",
      upstreamModelId: "ama-chat-lite",
      label: "轻量降级",
      tier: "standard",
      priority: 10,
      enabled: true,
    },
    idempotencyKey(),
  );
  expect(added.status).toBe(201);

  const response = await dev.chat(HELLO);
  vi.restoreAllMocks();
  expect(response.status).toBe(200);
  expect(gateway.seen.map((body) => body.model)).toEqual(["ama-chat-lite"]);

  const logs = await json(await admin.get("/api/admin/calls"));
  const call = logs.calls.find(
    (item: { status: string; fallbackUsed: boolean }) => item.fallbackUsed,
  );
  expect(call).toMatchObject({
    status: "succeeded",
    servedModelId: "ama-chat-lite",
    attemptCount: 2,
  });
  const errors = await json(await admin.get("/api/admin/error-logs"));
  expect(
    errors.logs.some((log: { message: string }) =>
      log.message.includes("下一条路由"),
    ),
  ).toBe(true);
});

test("a sandbox payment and a sandbox remittance each credit the ledger once", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  const pay = async (
    path: "sandbox-payment" | "sandbox-remittance",
    webhook: string,
  ) => {
    const created = await client.post(
      "/api/topup-orders",
      { amount: "12.50" },
      idempotencyKey(),
    );
    const { order } = await json(created);
    const intent = await json(
      await client.post(
        `/api/topup-orders/${order.orderNo}/${path}`,
        undefined,
        idempotencyKey(),
      ),
    );
    expect(intent.sandboxToken).toEqual(expect.any(String));
    const notify = () =>
      app.request(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderNo: order.orderNo,
          providerRef: intent.providerRef,
          status: "succeeded",
          amountE4: order.amount.amountE4,
          token: intent.sandboxToken,
        }),
      });
    expect((await json(await notify())).credited).toBe(true);
    expect((await json(await notify())).credited).toBe(false);
    return order.amount.amountE4 as number;
  };

  const first = await pay("sandbox-payment", "/api/webhooks/payments/sandbox");
  const second = await pay(
    "sandbox-remittance",
    "/api/webhooks/remittance/sandbox",
  );
  const wallet = await json(await client.get("/api/wallet"));
  expect(wallet.balance.amountE4).toBe(first + second);

  const forged = await app.request("/api/webhooks/payments/sandbox", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      orderNo: "SIM-missing",
      providerRef: "nope",
      status: "succeeded",
      amountE4: 1,
      token: "nope",
    }),
  });
  expect(forged.status).toBe(401);
});

test("an HTTP payment webhook credits the ledger when the signature matches", async () => {
  const previous = {
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    PAYMENT_HTTP_URL: process.env.PAYMENT_HTTP_URL,
    PAYMENT_HTTP_TOKEN: process.env.PAYMENT_HTTP_TOKEN,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };
  process.env.PAYMENT_PROVIDER = "http";
  process.env.PAYMENT_HTTP_URL = "http://127.0.0.1:9";
  process.env.PAYMENT_HTTP_TOKEN = "connector-token";
  process.env.PAYMENT_WEBHOOK_SECRET = "webhook-secret";
  try {
    const app = startTestApp();
    const client = await app.loggedIn(EMPTY_EMAIL);
    const { order } = await json(
      await client.post(
        "/api/topup-orders",
        { amount: "3.00" },
        idempotencyKey(),
      ),
    );
    const raw = JSON.stringify({
      orderNo: order.orderNo,
      providerRef: "connector-1",
      status: "succeeded",
      amountE4: order.amount.amountE4,
    });
    const signature = createHmac("sha256", "webhook-secret")
      .update(raw)
      .digest("hex");
    const bad = await app.request("/api/webhooks/payments/http", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ama-signature": "00" },
      body: raw,
    });
    expect(bad.status).toBe(401);
    const good = await app.request("/api/webhooks/payments/http", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ama-signature": signature,
      },
      body: raw,
    });
    expect((await json(good)).credited).toBe(true);
    const wallet = await json(await client.get("/api/wallet"));
    expect(wallet.balance.amountE4).toBe(order.amount.amountE4);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("tax submission stays unissued, and the developer sees the review", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const header = await json(
    await demo.post(
      "/api/invoice-headers",
      {
        kind: "personal",
        title: "练习个人",
        email: "billing@practice.example",
        isDefault: true,
      },
      idempotencyKey(),
    ),
  );
  const created = await json(
    await demo.post(
      "/api/invoice-applications",
      { headerId: header.header.id, amount: "1.00" },
      idempotencyKey(),
    ),
  );
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const listed = await json(await admin.get("/api/admin/invoices"));
  expect(
    listed.applications.some(
      (item: { applicationNo: string }) =>
        item.applicationNo === created.application.applicationNo,
    ),
  ).toBe(true);

  const accepted = await admin.post(
    `/api/admin/invoices/${created.application.applicationNo}/review`,
    { decision: "accepted", note: "练习受理" },
    idempotencyKey(),
  );
  expect(accepted.status).toBe(200);
  const tax = await json(
    await admin.post(
      `/api/admin/invoices/${created.application.applicationNo}/tax-submit`,
      undefined,
      idempotencyKey(),
    ),
  );
  expect(tax.application.taxStatus).toBe("not_issued");
  expect(tax.message).toContain("未接通");
  expect(JSON.stringify(tax)).not.toContain("已开具");

  const mine = await json(await demo.get("/api/invoice-applications"));
  expect(mine.applications[0]).toMatchObject({
    status: "accepted",
    statusLabel: "已受理",
    taxLabel: "未出票",
  });
});

test("KYC and WeChat login stay disconnected, and a sandbox SMS is stored", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const kyc = await json(await demo.post("/api/account/kyc"));
  expect(kyc).toMatchObject({ status: "not_connected", connected: false });
  expect(kyc.message).toContain("尚未启用");

  const wechat = await json(await app.client().post("/api/auth/wechat/start"));
  expect(wechat.status).toBe("not_connected");
  expect(wechat.authorizeUrl).toBeNull();

  const admin = await app.loggedIn(ADMIN_EMAIL);
  const sms = await json(
    await admin.post("/api/admin/messages/sms", {
      email: DEMO_EMAIL,
      body: "练习短信，不会真实发送",
    }),
  );
  expect(sms.delivered).toBe("sandbox");
  const box = await json(await admin.get("/api/admin/messages"));
  expect(box.sms[0].body).toBe("练习短信，不会真实发送");

  const sent = await admin.post(
    "/api/admin/messages",
    {
      accountUid: (await json(await demo.get("/api/account"))).uid,
      category: "announcement",
      title: "运营通知",
      body: "这是一条真实写入的站内消息。",
    },
    idempotencyKey(),
  );
  expect(sent.status).toBe(201);
  const messages = await json(await demo.get("/api/messages"));
  expect(
    messages.messages.some(
      (item: { title: string }) => item.title === "运营通知",
    ),
  ).toBe(true);
});

test("billing rows are computed from settled calls and upstream presence hides secrets", async () => {
  const app = startTestApp();
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const billing = await json(await admin.get("/api/admin/billing"));
  expect(billing.rows.length).toBeGreaterThan(0);
  expect(
    billing.rows.every(
      (row: { costSource: string }) => row.costSource === "estimate",
    ),
  ).toBe(true);
  expect(billing.totals.revenue.amountE4).toBeGreaterThan(0);

  const routes = await json(await admin.get("/api/admin/routes"));
  const upstream = routes.models[0].upstream;
  expect(upstream.mode).toBe("mock");
  expect(JSON.stringify(upstream)).not.toMatch(/sk-|api_key/i);

  const monitoring = await json(await admin.get("/api/admin/monitoring"));
  expect(monitoring.upstreams).toHaveLength(2);
  expect(monitoring.gateway.gateway.reachable).toBe(true);
});
