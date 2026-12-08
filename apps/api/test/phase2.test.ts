import { createHmac } from "node:crypto";
import { expect, test, vi } from "vitest";
import { GatewayUnavailableError } from "../src/gateway";
import { createExternalServices } from "../src/services";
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

test("an HTTP payment credits only the matching intent, and only once", async () => {
  const secret = "practice-webhook-secret";
  const app = startTestApp({
    services(database, clock) {
      const services = createExternalServices(
        {
          PAYMENT_PROVIDER: "http",
          PAYMENT_HTTP_URL: "https://payment.practice.example",
          PAYMENT_HTTP_TOKEN: "practice-token",
          PAYMENT_WEBHOOK_SECRET: secret,
        },
        database,
        clock,
      );
      return {
        ...services,
        payments: {
          ...services.payments,
          async createIntent() {
            return {
              provider: "payments-http",
              providerRef: "connector-1",
              clientPayload: {},
            };
          },
        },
      };
    },
  });
  const client = await app.loggedIn(EMPTY_EMAIL);
  const { order } = await json(
    await client.post(
      "/api/topup-orders",
      { amount: "3.00" },
      idempotencyKey(),
    ),
  );
  const { providerRef } = await json(
    await client.post(
      `/api/topup-orders/${order.orderNo}/provider-payment`,
      undefined,
      idempotencyKey(),
    ),
  );
  expect(providerRef).toBe("connector-1");
  const event = {
    orderNo: order.orderNo,
    providerRef,
    status: "succeeded",
    amountE4: order.amount.amountE4,
  };
  const notify = (
    raw: string,
    signature = createHmac("sha256", secret).update(raw).digest("hex"),
  ) =>
    app.request("/api/webhooks/payments/http", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ama-signature": signature,
      },
      body: raw,
    });
  expect((await notify(JSON.stringify(event), "00")).status).toBe(401);
  expect((await notify("null")).status).toBe(400);
  expect(
    (await notify(JSON.stringify({ ...event, providerRef: "unmatched" })))
      .status,
  ).toBe(404);
  expect((await json(await client.get("/api/wallet"))).balance.amountE4).toBe(
    0,
  );
  expect((await json(await notify(JSON.stringify(event)))).credited).toBe(true);
  expect((await json(await notify(JSON.stringify(event)))).credited).toBe(
    false,
  );
  expect((await json(await client.get("/api/wallet"))).balance.amountE4).toBe(
    event.amountE4,
  );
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
  expect(tax.application.taxLabel).toBe("未出票");
  expect(tax.message).toContain("练习/测试");
  expect(tax.message).toContain("未出具税务发票");
  expect(JSON.stringify(tax)).not.toContain("已开具");
  expect(JSON.stringify(tax)).not.toContain("税控已确认");

  const mine = await json(await demo.get("/api/invoice-applications"));
  expect(mine.applications[0]).toMatchObject({
    status: "accepted",
    statusLabel: "已受理",
    taxLabel: "未出票",
  });
});

test("practice KYC records an attempt without a formal conclusion, and a sandbox SMS is stored", async () => {
  const app = startTestApp();
  const empty = await app.loggedIn(EMPTY_EMAIL);
  const kyc = await json(await empty.post("/api/account/kyc"));
  expect(kyc).toMatchObject({ status: "pending", connected: false });
  expect(kyc.message).toContain("练习/测试");
  expect(kyc.message).toContain("不是正式实名结论");
  expect(kyc.status).not.toBe("verified");
  const again = await json(await empty.post("/api/account/kyc"));
  expect(again).toMatchObject({ status: "rejected", connected: false });
  expect(again.message).toContain("练习/测试");
  expect(again.message).toContain("不是正式实名结论");

  const demo = await app.loggedIn(DEMO_EMAIL);

  const wechat = await json(await app.client().post("/api/auth/wechat/start"));
  expect(wechat.status).toBe("not_connected");
  expect(wechat.authorizeUrl).toBeNull();

  const admin = await app.loggedIn(ADMIN_EMAIL);
  const smsKey = idempotencyKey("sms-once");
  const sms = await json(
    await admin.post(
      "/api/admin/messages/sms",
      {
        email: DEMO_EMAIL,
        body: "练习短信，不会真实发送",
      },
      smsKey,
    ),
  );
  expect(
    (
      await admin.post(
        "/api/admin/messages/sms",
        {
          email: DEMO_EMAIL,
          body: "练习短信，不会真实发送",
        },
        smsKey,
      )
    ).headers.get("idempotency-replayed"),
  ).toBe("true");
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

test("disabling every stored route stops the call instead of restoring the catalog hop", async () => {
  const app = startTestApp();
  const dev = await developerWithKey(app, "20");
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const routes = await json(await admin.get("/api/admin/routes"));
  const route = routes.models.find(
    (model: { id: string }) => model.id === "ama-chat-standard",
  ).routes[0];
  expect(
    (
      await admin.send("PATCH", `/api/admin/routes/${route.id}`, {
        enabled: false,
      })
    ).status,
  ).toBe(200);

  const refused = await dev.chat(HELLO);
  expect(refused.status).toBe(403);
  expect((await json(refused)).error.code).toBe("model_disabled");
});

test("invoice review cannot undo a tax result or exceed invoicing capacity", async () => {
  let submits = 0;
  const app = startTestApp({
    services: (database, clock) => {
      const base = createExternalServices(process.env, database, clock);
      return {
        ...base,
        taxInvoices: {
          ...base.taxInvoices,
          async submit(input) {
            submits += 1;
            expect(input.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
            return {
              taxStatus: "confirmed" as const,
              providerRef: "tax-1",
              message: "税控连接器确认已处理。平台不自行生成票面。",
            };
          },
        },
      };
    },
  });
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
  const applicationNo = created.application.applicationNo as string;

  const early = await admin.post(
    `/api/admin/invoices/${applicationNo}/tax-submit`,
    undefined,
    idempotencyKey(),
  );
  expect(early.status).toBe(409);
  expect(submits).toBe(0);

  expect(
    (
      await admin.post(
        `/api/admin/invoices/${applicationNo}/review`,
        { decision: "accepted", note: "受理" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);
  const taxKey = idempotencyKey("tax-once");
  expect(
    (
      await admin.post(
        `/api/admin/invoices/${applicationNo}/tax-submit`,
        undefined,
        taxKey,
      )
    ).status,
  ).toBe(200);
  expect(submits).toBe(1);
  expect(
    (
      await admin.post(
        `/api/admin/invoices/${applicationNo}/tax-submit`,
        undefined,
        taxKey,
      )
    ).headers.get("idempotency-replayed"),
  ).toBe("true");
  expect(submits).toBe(1);

  const locked = await admin.post(
    `/api/admin/invoices/${applicationNo}/review`,
    { decision: "rejected", note: "想退回" },
    idempotencyKey(),
  );
  expect(locked.status).toBe(409);
  expect((await json(locked)).error.code).toBe("invoice_tax_locked");

  const rest = (await json(await demo.get("/api/invoice-applications"))).summary
    .available.display as string;
  const second = await json(
    await demo.post(
      "/api/invoice-applications",
      { headerId: header.header.id, amount: rest },
      idempotencyKey(),
    ),
  );
  expect(
    (
      await admin.post(
        `/api/admin/invoices/${second.application.applicationNo}/review`,
        { decision: "rejected", note: "先退回" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);
  const third = await json(
    await demo.post(
      "/api/invoice-applications",
      { headerId: header.header.id, amount: rest },
      idempotencyKey(),
    ),
  );
  expect(third.application.applicationNo).toEqual(expect.any(String));
  const reopen = await admin.post(
    `/api/admin/invoices/${second.application.applicationNo}/review`,
    { decision: "accepted", note: "再受理" },
    idempotencyKey(),
  );
  expect(reopen.status).toBe(400);
  expect((await json(reopen)).error.code).toBe(
    "invoice_amount_exceeds_available",
  );
});

test("one idempotency key starts the payment connector once", async () => {
  const previous = {
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    PAYMENT_HTTP_URL: process.env.PAYMENT_HTTP_URL,
    PAYMENT_HTTP_TOKEN: process.env.PAYMENT_HTTP_TOKEN,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };
  process.env.PAYMENT_PROVIDER = "http";
  process.env.PAYMENT_HTTP_URL = "http://connector.test";
  process.env.PAYMENT_HTTP_TOKEN = "connector-token";
  process.env.PAYMENT_WEBHOOK_SECRET = "webhook-secret";
  const keys: string[] = [];
  let calls = 0;
  let releaseFirst: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("http://connector.test")) {
      calls += 1;
      keys.push(new Headers(init?.headers).get("idempotency-key") ?? "");
      if (calls === 1) await gate;
      return new Response(
        JSON.stringify({ providerRef: "ref-1", clientPayload: {} }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return original(input, init);
  };
  try {
    const app = startTestApp();
    const client = await app.loggedIn(EMPTY_EMAIL);
    const { order } = await json(
      await client.post(
        "/api/topup-orders",
        { amount: "8.00" },
        idempotencyKey(),
      ),
    );
    const key = idempotencyKey("provider-once");
    const path = `/api/topup-orders/${order.orderNo}/provider-payment`;
    const first = client.post(path, undefined, key);
    await vi.waitFor(() => expect(calls).toBe(1));
    const second = await client.post(path, undefined, key);
    expect(second.status).toBe(409);
    expect((await json(second)).error.code).toBe("idempotency_in_progress");
    expect(calls).toBe(1);
    releaseFirst();
    expect((await first).status).toBe(201);
    const replay = await client.post(path, undefined, key);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(calls).toBe(1);
    expect(keys).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/)]);
  } finally {
    globalThis.fetch = original;
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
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
