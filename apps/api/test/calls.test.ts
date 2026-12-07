import { expect, test, vi } from "vitest";
import { releaseStaleCalls } from "../src/calls";
import { GatewayRejectedError, GatewayUnavailableError } from "../src/gateway";
import {
  DEMO_EMAIL,
  developerWithKey,
  json,
  scriptedGateway,
  startTestApp,
} from "./helpers";

const HELLO = {
  model: "ama-chat-standard",
  messages: [{ role: "user", content: "你好" }],
};
const money = (amountE4: number, display: string) => ({ amountE4, display });

test("a 平台密钥 calls each practice model through the gateway and gets the model's answer", async () => {
  const gateway = scriptedGateway();
  const dev = await developerWithKey(startTestApp({ gateway }), "100");

  for (const model of ["ama-chat-standard", "ama-chat-lite"]) {
    const response = await dev.chat({ ...HELLO, model, temperature: 0.2 });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-call-id")).toMatch(/^call_[0-9a-f]{24}$/);
    const body = await json(response);
    expect(body.choices[0].message.content).toBe("你好，我是练习模型。");
    expect(body.usage).toEqual({
      prompt_tokens: 10,
      completion_tokens: 20,
      total_tokens: 30,
    });
  }
  expect(gateway.seen).toEqual([
    {
      ...HELLO,
      model: "ama-chat-standard",
      temperature: 0.2,
      max_tokens: 4096,
      stream: false,
    },
    {
      ...HELLO,
      model: "ama-chat-lite",
      temperature: 0.2,
      max_tokens: 4096,
      stream: false,
    },
  ]);
});

test("a successful 调用 is reserved, then settled at 目录价 × 用量, and recorded", async () => {
  const gateway = scriptedGateway();
  gateway.replyWith({ prompt_tokens: 250_000, completion_tokens: 60_000 });
  const app = startTestApp({ gateway });
  const dev = await developerWithKey(app, "100");

  const response = await dev.chat({ ...HELLO, max_tokens: 1000 });
  app.restart();

  expect(response.status).toBe(200);
  expect(await dev.wallet()).toEqual([980_400, 0, 980_400]);
  expect(await dev.actions()).toEqual(["credit", "reserve", "settle"]);
  const callId = response.headers.get("x-call-id");
  expect(await dev.calls()).toEqual([
    {
      id: callId,
      status: "succeeded",
      model: { id: "ama-chat-standard", displayName: "练习对话 · 标准" },
      key: {
        id: dev.keyId,
        name: "calls",
        mask: expect.stringMatching(/^sk-ama-/),
      },
      inputTokens: 250_000,
      outputTokens: 60_000,
      listPrice: {
        unit: "per_million_tokens",
        input: money(40_000, "4.00"),
        output: money(160_000, "16.00"),
      },
      discount: null,
      charge: money(19_600, "1.96"),
      settled: money(19_600, "1.96"),
      shortfall: money(0, "0.00"),
      errorCode: null,
      startedAt: "2026-12-05T00:00:00.000Z",
      finishedAt: "2026-12-05T00:00:00.000Z",
      ledgerRef: { type: "call", id: callId },
    },
  ]);
});

test("while a 调用 is in flight its estimate is held; when it completes the hold is gone", async () => {
  const gateway = scriptedGateway();
  const slow = gateway.hold({ prompt_tokens: 30, completion_tokens: 500 });
  const dev = await developerWithKey(startTestApp({ gateway }), "100");

  const pending = dev.chat({ ...HELLO, max_tokens: 1000 });
  await vi.waitFor(() => expect(gateway.seen).toHaveLength(1));
  // Estimate: 35 bytes of messages as input tokens, max_tokens as output, rounded up.
  expect(await dev.wallet()).toEqual([1_000_000, 162, 999_838]);
  expect((await dev.calls())[0]).toMatchObject({
    status: "pending",
    finishedAt: null,
  });

  slow.finish();
  expect((await pending).status).toBe(200);
  // 30 × ¥4/M + 500 × ¥16/M = ¥0.00812 → 81 amount_e4.
  expect(await dev.wallet()).toEqual([999_919, 0, 999_919]);
});

test.each([
  [
    "an unknown key",
    (secret: string) => secret.slice(0, -1) + "x",
    "invalid_api_key",
  ],
  ["no key", () => "", "invalid_api_key"],
])(
  "%s is refused before anything is held or forwarded",
  async (_case, change, code) => {
    const gateway = scriptedGateway();
    const dev = await developerWithKey(startTestApp({ gateway }), "100");

    const response = await dev.chat(HELLO, { secret: change(dev.secret) });

    expect(response.status).toBe(401);
    expect((await json(response)).error).toMatchObject({
      code,
      type: "authentication_error",
    });
    expect(gateway.seen).toEqual([]);
    expect(await dev.actions()).toEqual(["credit"]);
  },
);

test("a disabled key is refused, works again when enabled, and is refused for good once deleted", async () => {
  const gateway = scriptedGateway();
  const dev = await developerWithKey(startTestApp({ gateway }), "100");

  await dev.client.send("PATCH", `/api/keys/${dev.keyId}`, { enabled: false });
  const disabled = await dev.chat(HELLO);
  await dev.client.send("PATCH", `/api/keys/${dev.keyId}`, { enabled: true });
  const enabled = await dev.chat(HELLO);
  await dev.client.send("DELETE", `/api/keys/${dev.keyId}`);
  const deleted = await dev.chat(HELLO);

  expect([disabled.status, enabled.status, deleted.status]).toEqual([
    401, 200, 401,
  ]);
  expect((await json(disabled)).error.code).toBe("api_key_disabled");
  expect((await json(deleted)).error.code).toBe("invalid_api_key");
  expect(gateway.seen).toHaveLength(1);
});

test.each([
  [
    "a 调用标识 that is not in the 模型目录",
    { ...HELLO, model: "no-such-model" },
    404,
    "model_not_found",
  ],
  [
    "a streaming request to a model that does not stream",
    { ...HELLO, stream: true },
    400,
    "streaming_not_supported",
  ],
  [
    "a request without messages",
    { model: "ama-chat-standard" },
    400,
    "invalid_request",
  ],
  [
    "a negative max_tokens",
    { ...HELLO, max_tokens: -5 },
    400,
    "invalid_request",
  ],
])(
  "%s is refused before anything is held or forwarded",
  async (_case, body, status, code) => {
    const gateway = scriptedGateway();
    const dev = await developerWithKey(startTestApp({ gateway }), "100");

    const response = await dev.chat(body);

    expect(response.status).toBe(status);
    expect((await json(response)).error.code).toBe(code);
    expect(gateway.seen).toEqual([]);
    expect(await dev.actions()).toEqual(["credit"]);
    expect(await dev.calls()).toEqual([]);
  },
);

test.each([
  ["an empty wallet", "0"],
  ["a wallet whose 可用 is below the estimate", "0.01"],
])(
  "with %s the 调用 is refused as 可用余额不足, without a hold or a forward",
  async (_case, balance) => {
    const gateway = scriptedGateway();
    const dev = await developerWithKey(startTestApp({ gateway }), balance);
    const before = await dev.wallet();

    const response = await dev.chat(HELLO);

    expect(response.status).toBe(402);
    expect((await json(response)).error).toMatchObject({
      code: "insufficient_available",
      message: expect.stringContaining("可用余额不足"),
    });
    expect(gateway.seen).toEqual([]);
    expect(await dev.wallet()).toEqual(before);
    expect((await dev.actions()).includes("reserve")).toBe(false);
  },
);

test("a smaller max_tokens lowers the estimate enough for a small 可用 to cover it", async () => {
  const gateway = scriptedGateway();
  const dev = await developerWithKey(startTestApp({ gateway }), "0.01");

  const response = await dev.chat({ ...HELLO, max_tokens: 10 });

  expect(response.status).toBe(200);
  expect(gateway.seen[0]).toMatchObject({ max_tokens: 10 });
});

test.each([
  [
    "the gateway cannot be reached",
    new GatewayUnavailableError("ECONNREFUSED sk-upstream-secret"),
    502,
    "upstream_error",
  ],
  [
    "the upstream fails",
    new GatewayRejectedError(
      500,
      "provider said: key sk-upstream-secret is invalid",
    ),
    502,
    "upstream_error",
  ],
  [
    "the upstream times out",
    new DOMException("timed out", "TimeoutError"),
    504,
    "upstream_timeout",
  ],
])(
  "when %s the hold is released in full, nothing is charged, and no secret leaks",
  async (_case, failure, status, code) => {
    const gateway = scriptedGateway();
    gateway.failWith(failure);
    const dev = await developerWithKey(startTestApp({ gateway }), "100");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await dev.chat(HELLO);
    vi.restoreAllMocks();

    expect(response.status).toBe(status);
    const text = await response.text();
    expect(JSON.parse(text).error.code).toBe(code);
    expect(text).not.toContain("sk-upstream-secret");
    expect(text).not.toContain(dev.secret);
    expect(await dev.wallet()).toEqual([1_000_000, 0, 1_000_000]);
    expect(await dev.actions()).toEqual(["credit", "reserve", "release"]);
    expect(await dev.calls()).toMatchObject([
      {
        status: "failed",
        errorCode: code,
        charge: money(0, "0.00"),
        settled: money(0, "0.00"),
        inputTokens: 0,
        outputTokens: 0,
      },
    ]);
  },
);

test("an answer without usage cannot be billed: the hold is released and the call fails", async () => {
  const gateway = scriptedGateway();
  gateway.replyWithBody({
    choices: [{ message: { role: "assistant", content: "hi" } }],
  });
  const dev = await developerWithKey(startTestApp({ gateway }), "100");

  const response = await dev.chat(HELLO);

  expect(response.status).toBe(502);
  expect((await json(response)).error.code).toBe("upstream_usage_missing");
  expect(await dev.wallet()).toEqual([1_000_000, 0, 1_000_000]);
});

test("when the client gives up mid-call the hold is released", async () => {
  const gateway = scriptedGateway();
  gateway.hold();
  const dev = await developerWithKey(startTestApp({ gateway }), "100");
  const client = new AbortController();

  const pending = dev.chat(HELLO, { signal: client.signal });
  await vi.waitFor(() => expect(gateway.seen).toHaveLength(1));
  client.abort();
  await pending.catch(() => undefined);

  await vi.waitFor(async () =>
    expect(await dev.wallet()).toEqual([1_000_000, 0, 1_000_000]),
  );
  expect(await dev.calls()).toMatchObject([
    { status: "failed", errorCode: "client_cancelled" },
  ]);
});

test("a hold left open past the timeout is released automatically, and a late answer is not charged", async () => {
  const gateway = scriptedGateway();
  const stuck = gateway.hold({
    prompt_tokens: 250_000,
    completion_tokens: 60_000,
  });
  const app = startTestApp({ gateway });
  const dev = await developerWithKey(app, "100");
  const pending = dev.chat(HELLO);
  await vi.waitFor(() => expect(gateway.seen).toHaveLength(1));

  app.clock.advance(5 * 60_000);
  expect(releaseStaleCalls(app.database().db, app.clock)).toBe(0);
  app.clock.advance(1);
  expect(releaseStaleCalls(app.database().db, app.clock)).toBe(1);

  expect(await dev.wallet()).toEqual([1_000_000, 0, 1_000_000]);
  expect(await dev.calls()).toMatchObject([
    { status: "failed", errorCode: "timed_out" },
  ]);

  stuck.finish();
  const late = await pending;
  expect(late.status).toBe(504);
  expect(await dev.wallet()).toEqual([1_000_000, 0, 1_000_000]);
  expect(await dev.actions()).toEqual(["credit", "reserve", "release"]);
});

test("a 实际费用 above the hold follows the ledger rule: 可用 is taken to zero and the rest is the 缺口", async () => {
  const gateway = scriptedGateway();
  gateway.replyWith({ prompt_tokens: 250_000, completion_tokens: 60_000 });
  const dev = await developerWithKey(startTestApp({ gateway }), "0.02");

  const response = await dev.chat({ ...HELLO, max_tokens: 1000 });

  expect(response.status).toBe(200);
  expect(await dev.wallet()).toEqual([0, 0, 0]);
  expect(await dev.calls()).toMatchObject([
    {
      status: "succeeded",
      charge: money(19_600, "1.96"),
      settled: money(200, "0.02"),
      shortfall: money(19_400, "1.94"),
    },
  ]);
  expect((await dev.chat({ ...HELLO, max_tokens: 1 })).status).toBe(402);
});

test.each([
  [49, 0, "0.00"],
  [50, 1, "0.00"],
  [1_500_000, 15_000, "1.50"],
])(
  "%d input tokens on the ¥1/M model cost %d amount_e4: rounded once, half up",
  async (prompt, amountE4, display) => {
    const gateway = scriptedGateway();
    gateway.replyWith({ prompt_tokens: prompt, completion_tokens: 0 });
    const dev = await developerWithKey(startTestApp({ gateway }), "100");

    await dev.chat({ ...HELLO, model: "ama-chat-lite" });

    expect((await dev.calls())[0].charge).toEqual(money(amountE4, display));
    expect((await dev.wallet())[0]).toBe(1_000_000 - amountE4);
  },
);

test("a caller sees only their own 调用 records, and needs a session to list them", async () => {
  const gateway = scriptedGateway();
  const app = startTestApp({ gateway });
  const dev = await developerWithKey(app, "100");
  const other = await app.loggedIn(DEMO_EMAIL);
  const othersBefore = (await json(await other.get("/api/calls"))).calls;

  await dev.chat(HELLO);

  expect(await dev.calls()).toHaveLength(1);
  expect((await json(await other.get("/api/calls"))).calls).toEqual(
    othersBefore,
  );
  expect((await app.client().get("/api/calls")).status).toBe(401);
});

test("the 有数据账户 fixture has settled 调用 on both models across the last 30 days, all through 账本动作", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);

  const { calls } = await json(await client.get("/api/calls"));
  const { entries } = await json(await client.get("/api/ledger/entries"));
  const wallet = await json(await client.get("/api/wallet"));

  expect(calls).toHaveLength(14);
  expect(
    calls.filter((call: { status: string }) => call.status === "succeeded"),
  ).toHaveLength(13);
  expect(
    calls.filter((call: { status: string }) => call.status === "failed"),
  ).toHaveLength(1);
  expect(
    new Set(calls.map((call: { model: { id: string } }) => call.model.id)),
  ).toEqual(new Set(["ama-chat-standard", "ama-chat-lite"]));
  const days = calls.map((call: { startedAt: string }) =>
    call.startedAt.slice(0, 10),
  );
  expect(new Set(days).size).toBe(12);
  expect(days[0]).toBe("2026-11-07");
  expect(days.at(-1)).toBe("2026-12-05");
  expect(calls[2]).toMatchObject({
    inputTokens: 250_000,
    outputTokens: 60_000,
    charge: money(19_600, "1.96"),
    settled: money(19_600, "1.96"),
    key: { name: "production-api" },
  });
  const settledTotal = calls.reduce(
    (sum: number, call: { settled: { amountE4: number } }) =>
      sum + call.settled.amountE4,
    0,
  );
  expect(settledTotal).toBe(173_600);
  expect(entries.map((entry: { action: string }) => entry.action)).toEqual([
    "credit",
    "credit",
    "refund",
    ...Array.from({ length: 12 }, () => ["reserve", "settle"]).flat(),
    "reserve",
    "settle",
    "reserve",
    "release",
    "credit",
    "credit",
  ]);
  expect([wallet.balance, wallet.hold, wallet.available]).toEqual([
    money(9_976_400, "997.64"),
    money(0, "0.00"),
    money(9_976_400, "997.64"),
  ]);
});
