import { expect, test } from "vitest";
import {
  ADMIN_EMAIL,
  EMPTY_EMAIL,
  FIXTURE_PASSWORD,
  developerWithKey,
  idempotencyKey,
  json,
  scriptedGateway,
  startTestApp,
} from "./helpers";

const HELLO = {
  model: "ama-chat-standard",
  messages: [{ role: "user", content: "hello" }],
};

test("simulated and sandbox payment routes are refused when HTTP payment mode is configured", async () => {
  const previous = {
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    REMITTANCE_PROVIDER: process.env.REMITTANCE_PROVIDER,
    PAYMENT_HTTP_URL: process.env.PAYMENT_HTTP_URL,
    REMITTANCE_HTTP_URL: process.env.REMITTANCE_HTTP_URL,
    PAYMENT_HTTP_TOKEN: process.env.PAYMENT_HTTP_TOKEN,
    REMITTANCE_HTTP_TOKEN: process.env.REMITTANCE_HTTP_TOKEN,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    REMITTANCE_WEBHOOK_SECRET: process.env.REMITTANCE_WEBHOOK_SECRET,
  };
  process.env.PAYMENT_PROVIDER = "http";
  process.env.REMITTANCE_PROVIDER = "http";
  process.env.PAYMENT_HTTP_URL = "http://127.0.0.1:9";
  process.env.REMITTANCE_HTTP_URL = "http://127.0.0.1:9";
  process.env.PAYMENT_HTTP_TOKEN = "connector-token";
  process.env.REMITTANCE_HTTP_TOKEN = "connector-token";
  process.env.PAYMENT_WEBHOOK_SECRET = "webhook-secret";
  process.env.REMITTANCE_WEBHOOK_SECRET = "webhook-secret";
  try {
    const app = startTestApp();
    const client = await app.loggedIn(EMPTY_EMAIL);
    const { order } = await json(
      await client.post(
        "/api/topup-orders",
        { amount: "100.00" },
        idempotencyKey(),
      ),
    );

    const confirm = await client.post(
      `/api/topup-orders/${order.orderNo}/confirm`,
      undefined,
      idempotencyKey(),
    );
    expect(confirm.status).toBe(403);
    expect((await json(confirm)).error.code).toBe("sandbox_disabled");

    const sandboxIntent = await client.post(
      `/api/topup-orders/${order.orderNo}/sandbox-payment`,
      undefined,
      idempotencyKey(),
    );
    expect(sandboxIntent.status).toBe(403);
    expect((await json(sandboxIntent)).error.code).toBe("sandbox_disabled");

    const sandboxWebhook = await app.request("/api/webhooks/payments/sandbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orderNo: order.orderNo,
        providerRef: "fake",
        status: "succeeded",
        amountE4: order.amount.amountE4,
        token: "fake",
      }),
    });
    expect(sandboxWebhook.status).toBe(403);
    expect((await json(sandboxWebhook)).error.code).toBe("sandbox_disabled");

    const remittance = await client.post(
      `/api/topup-orders/${order.orderNo}/sandbox-remittance`,
      undefined,
      idempotencyKey(),
    );
    expect(remittance.status).toBe(403);
    expect((await json(remittance)).error.code).toBe("sandbox_disabled");

    const remittanceWebhook = await app.request(
      "/api/webhooks/remittance/sandbox",
      {
        method: "POST",
      },
    );
    expect(remittanceWebhook.status).toBe(403);
    expect((await json(remittanceWebhook)).error.code).toBe("sandbox_disabled");

    const wallet = await json(await client.get("/api/wallet"));
    expect(wallet.balance.amountE4).toBe(0);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("an operator cannot suspend or modify an admin account or disable an admin key", async () => {
  const app = startTestApp();
  const admin = await app.loggedIn(ADMIN_EMAIL);

  const createdOp = await admin.post(
    "/api/admin/staff",
    {
      email: "operator@practice.example",
      displayName: "练习运营",
      password: FIXTURE_PASSWORD,
      role: "operator",
    },
    idempotencyKey(),
  );
  expect(createdOp.status).toBe(201);

  const createdAdmin2 = await admin.post(
    "/api/admin/staff",
    {
      email: "admin2@practice.example",
      displayName: "管理员二号",
      password: FIXTURE_PASSWORD,
      role: "admin",
    },
    idempotencyKey(),
  );
  expect(createdAdmin2.status).toBe(201);
  const admin2Uid = (await json(createdAdmin2)).staff.uid as string;

  const adminKey = await json(
    await admin.post("/api/keys", { name: "admin-key" }, idempotencyKey()),
  );

  const operator = await app.loggedIn("operator@practice.example");
  const suspendAdmin = await operator.send(
    "PATCH",
    `/api/admin/users/${admin2Uid}`,
    { governanceStatus: "suspended" },
    idempotencyKey(),
  );
  expect(suspendAdmin.status).toBe(403);
  expect((await json(suspendAdmin)).error.code).toBe("forbidden");

  const disableAdminKey = await operator.send(
    "PATCH",
    `/api/admin/keys/${adminKey.key.id}`,
    { enabled: false },
  );
  expect(disableAdminKey.status).toBe(403);
  expect((await json(disableAdminKey)).error.code).toBe("forbidden");
});

test("suspending an account immediately invalidates its existing sessions", async () => {
  const app = startTestApp();
  const dev = await app.loggedIn(EMPTY_EMAIL);
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const users = await json(await admin.get("/api/admin/users"));
  const uid = users.users.find(
    (user: { email: string }) => user.email === EMPTY_EMAIL,
  ).uid;

  expect(
    (
      await admin.send(
        "PATCH",
        `/api/admin/users/${uid}`,
        { governanceStatus: "suspended" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);

  expect((await dev.get("/api/account")).status).toBe(401);
});

test("chat forwards the public request fields and enforces one completion", async () => {
  const gateway = scriptedGateway();
  const app = startTestApp({ gateway });
  const { chat } = await developerWithKey(app, "100.00");
  const response = await chat({
    ...HELLO,
    temperature: 0.2,
    n: 1,
    privateOption: "ignored",
  });
  expect(response.status).toBe(200);
  expect(gateway.seen[0]).toMatchObject({
    temperature: 0.2,
    messages: HELLO.messages,
  });
  expect(gateway.seen[0]).not.toHaveProperty("privateOption");
  const multiple = await chat({ ...HELLO, n: 2 });
  expect(multiple.status).toBe(400);
  expect(gateway.seen).toHaveLength(1);
});
