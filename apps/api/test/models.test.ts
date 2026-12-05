import { parseCatalog, type Catalog } from "@ama/catalog";
import { expect, test } from "vitest";
import { GatewayUnavailableError, type Gateway } from "../src/gateway";
import { DEMO_EMAIL, json, practiceCatalog, startTestApp } from "./helpers";

const neverCalled = async () => {
  throw new Error("not used by these tests");
};
const gatewayListing = (...ids: string[]): Gateway => ({
  listModelIds: async () => ids,
  chatCompletion: neverCalled,
});
const gatewayDown: Gateway = {
  listModelIds: async () => {
    throw new GatewayUnavailableError("connection refused");
  },
  chatCompletion: neverCalled,
};

function catalogWith(extra: Record<string, unknown>): Catalog {
  const base = {
    id: "ama-embed-small",
    displayName: "练习向量 · 小型",
    provider: "练习上游丙",
    type: "embedding",
    typeLabel: "向量",
    capabilities: ["向量化"],
    contextWindow: 8000,
    supportsStreaming: false,
    billingSource: "平台目录价",
    listPrice: { inputPerMillionTokens: "0.50", outputPerMillionTokens: "0" },
    upstream: {
      envPrefix: "PRACTICE_MODEL_C_UPSTREAM",
      mockModel: "mock-embed",
    },
  };
  return parseCatalog({ models: [{ ...base, ...extra }] });
}

test("the 练习目录 offers at least two chat models under our own neutral names", async () => {
  const client = await startTestApp().loggedIn(DEMO_EMAIL);

  const response = await client.get("/api/models");

  expect(response.status).toBe(200);
  const { models } = await json(response);
  expect(models).toEqual([
    {
      id: "ama-chat-standard",
      displayName: "练习对话 · 标准",
      provider: "练习上游甲",
      type: "chat",
      typeLabel: "对话",
      capabilities: ["对话", "长上下文"],
      contextWindow: 128000,
      supportsStreaming: false,
      billingSource: "平台目录价",
      callable: true,
      discount: null,
      listPrice: {
        unit: "per_million_tokens",
        input: { amountE4: 40_000, display: "4.00" },
        output: { amountE4: 160_000, display: "16.00" },
      },
    },
    {
      id: "ama-chat-lite",
      displayName: "练习对话 · 轻量",
      provider: "练习上游乙",
      type: "chat",
      typeLabel: "对话",
      capabilities: ["对话", "低延迟"],
      contextWindow: 32000,
      supportsStreaming: false,
      billingSource: "平台目录价",
      callable: true,
      discount: null,
      listPrice: {
        unit: "per_million_tokens",
        input: { amountE4: 10_000, display: "1.00" },
        output: { amountE4: 20_000, display: "2.00" },
      },
    },
  ]);
  expect(JSON.stringify(models)).not.toMatch(
    /wolink|千帆|百度|openai|gpt|claude|gemini|通义|文心|deepseek|豆包|kimi|智谱|upstream|envPrefix/i,
  );
});

test("the catalog is data: a new type and provider appear without any code change", async () => {
  const catalog = catalogWith({});
  const client = await startTestApp({ catalog }).loggedIn(DEMO_EMAIL);

  const { models } = await json(await client.get("/api/models"));

  expect(models).toMatchObject([
    {
      id: "ama-embed-small",
      type: "embedding",
      typeLabel: "向量",
      provider: "练习上游丙",
      listPrice: { input: { display: "0.50" }, output: { display: "0.00" } },
    },
  ]);
});

test.each([
  [
    "a price nothing bills for",
    {
      listPrice: {
        inputPerMillionTokens: "1",
        outputPerMillionTokens: "2",
        cachedInputPerMillionTokens: "0.1",
      },
    },
  ],
  [
    "a negative price",
    { listPrice: { inputPerMillionTokens: "-1", outputPerMillionTokens: "2" } },
  ],
  [
    "a numeric price",
    { listPrice: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } },
  ],
  ["an unknown field", { peakHours: "9-18" }],
  [
    "streaming advertised before the platform can stream",
    { supportsStreaming: true },
  ],
  ["a 调用标识 with spaces", { id: "my model" }],
])("a catalog entry with %s is rejected when it is loaded", (_case, change) => {
  expect(() => catalogWith(change)).toThrow(/model catalog/);
});

test("a duplicated 调用标识 is rejected", () => {
  const [model] = practiceCatalog().models;
  const raw = JSON.parse(JSON.stringify(catalogSource(model!.id)));
  expect(() => parseCatalog({ models: [raw, raw] })).toThrow(/more than once/);
});

function catalogSource(id: string) {
  return {
    id,
    displayName: "x",
    provider: "x",
    type: "chat",
    typeLabel: "对话",
    capabilities: [],
    contextWindow: 1,
    supportsStreaming: false,
    billingSource: "x",
    listPrice: { inputPerMillionTokens: "1", outputPerMillionTokens: "1" },
    upstream: { envPrefix: "X", mockModel: "x" },
  };
}

test("a model the gateway cannot route right now is not shown as callable", async () => {
  const app = startTestApp({ gateway: gatewayListing("ama-chat-lite") });
  const client = await app.loggedIn(DEMO_EMAIL);

  const { models } = await json(await client.get("/api/models"));
  const status = await json(await client.get("/api/status"));

  expect(
    models.map((model: { id: string; callable: boolean }) => [
      model.id,
      model.callable,
    ]),
  ).toEqual([
    ["ama-chat-standard", false],
    ["ama-chat-lite", true],
  ]);
  expect(status).toEqual({
    status: "degraded",
    gateway: { reachable: true },
    models: [
      { id: "ama-chat-standard", callable: false },
      { id: "ama-chat-lite", callable: true },
    ],
    checkedAt: "2026-12-05T00:00:00.000Z",
  });
});

test("运行状态 is operational when the gateway routes every catalog model", async () => {
  const client = await startTestApp().loggedIn(DEMO_EMAIL);

  const status = await json(await client.get("/api/status"));

  expect(status.status).toBe("operational");
  expect(status.gateway).toEqual({ reachable: true });
  expect(
    status.models.every((model: { callable: boolean }) => model.callable),
  ).toBe(true);
});

test("an unreachable gateway is reported as down, never as normal", async () => {
  const client = await startTestApp({ gateway: gatewayDown }).loggedIn(
    DEMO_EMAIL,
  );

  const status = await json(await client.get("/api/status"));
  const { models } = await json(await client.get("/api/models"));

  expect(status.status).toBe("down");
  expect(status.gateway).toEqual({ reachable: false });
  expect(
    status.models.some((model: { callable: boolean }) => model.callable),
  ).toBe(false);
  expect(models.some((model: { callable: boolean }) => model.callable)).toBe(
    false,
  );
});

test("运行状态 is re-checked after a few seconds, so a recovery shows up", async () => {
  let up = false;
  const gateway: Gateway = {
    listModelIds: async () => {
      if (!up) throw new GatewayUnavailableError("starting");
      return ["ama-chat-standard", "ama-chat-lite"];
    },
    chatCompletion: neverCalled,
  };
  const app = startTestApp({ gateway });
  const client = await app.loggedIn(DEMO_EMAIL);
  expect((await json(await client.get("/api/status"))).status).toBe("down");

  up = true;
  app.clock.advance(5_001);

  const recovered = await json(await client.get("/api/status"));
  expect(recovered.status).toBe("operational");
  expect(recovered.checkedAt).toBe("2026-12-05T00:00:05.001Z");
});

test("models and 运行状态 need a session, and never expose gateway budget or spend figures", async () => {
  const app = startTestApp();
  const anonymous = app.client();
  expect((await anonymous.get("/api/models")).status).toBe(401);
  expect((await anonymous.get("/api/status")).status).toBe(401);

  const client = await app.loggedIn(DEMO_EMAIL);
  for (const path of [
    "/api/models",
    "/api/status",
    "/api/wallet",
    "/api/account",
  ]) {
    expect(await (await client.get(path)).text()).not.toMatch(/budget|spend/i);
  }
});
