import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  enterprisePackageInstalled,
  runSmoke,
  startGateway,
  startMockUpstream,
  type RunningGateway,
} from "@ama/gateway";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createLitellmGateway } from "../src/gateway";
import {
  DEMO_EMAIL,
  developerWithKey,
  json,
  practiceCatalog,
  startTestApp,
} from "./helpers";

/**
 * These run the real LiteLLM Proxy (installed on first use) against the local mock
 * upstream: the one place the gateway itself, not a stand-in, is under test.
 */
const catalog = practiceCatalog();
const scratch = mkdtempSync(join(tmpdir(), "ama-gateway-"));
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME };
let gateway: RunningGateway;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

async function launch(
  name: string,
  env: Record<string, string | undefined> = {},
) {
  return startGateway({
    catalog,
    port: await freePort(),
    env: { ...cleanEnv, ...env },
    masterKeyFile: join(scratch, `${name}-master-key`),
    configFile: join(scratch, `${name}-config.json`),
    log: () => {},
  });
}

const connectionTo = (
  running: RunningGateway,
  masterKey = running.masterKey,
) => ({
  baseUrl: running.baseUrl,
  masterKey: () => masterKey,
});

beforeAll(async () => {
  gateway = await launch("default");
}, 600_000);

afterAll(async () => {
  await gateway?.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test("with no 供应商密钥 at all, both practice models answer through LiteLLM Proxy", async () => {
  const results = await runSmoke(catalog, connectionTo(gateway));

  expect(gateway.mockedModels).toEqual(["ama-chat-standard", "ama-chat-lite"]);
  expect(results.map((result) => [result.model, result.ok])).toEqual([
    ["ama-chat-standard", true],
    ["ama-chat-lite", true],
  ]);
  expect(results[0]!.detail).toContain("模拟上游回复");
}, 60_000);

test("against the real gateway the API reports operational and both models callable", async () => {
  const app = startTestApp({
    gateway: createLitellmGateway(connectionTo(gateway)),
  });
  const client = await app.loggedIn(DEMO_EMAIL);

  const status = await json(await client.get("/api/status"));
  const { models } = await json(await client.get("/api/models"));

  expect(status).toMatchObject({
    status: "operational",
    gateway: { reachable: true },
  });
  expect(
    models.map((model: { id: string; callable: boolean }) => [
      model.id,
      model.callable,
    ]),
  ).toEqual([
    ["ama-chat-standard", true],
    ["ama-chat-lite", true],
  ]);
}, 60_000);

test("the gateway only serves the platform: without the master key it refuses, and we report down", async () => {
  const anonymous = await fetch(`${gateway.baseUrl}/v1/models`);
  const app = startTestApp({
    gateway: createLitellmGateway(connectionTo(gateway, "sk-wrong")),
  });
  const client = await app.loggedIn(DEMO_EMAIL);

  expect(anonymous.status).toBe(401);
  expect((await json(await client.get("/api/status"))).status).toBe("down");
}, 60_000);

test("only MIT-licensed LiteLLM is installed: the enterprise package is absent", () => {
  expect(enterprisePackageInstalled()).toBe(false);
});

test("the generated config holds no secret, only references to environment variables", () => {
  const config = readFileSync(join(scratch, "default-config.json"), "utf8");

  expect(config).toContain("os.environ/LITELLM_MASTER_KEY");
  expect(config).toContain("os.environ/PRACTICE_MODEL_A_UPSTREAM_API_KEY");
  expect(config).not.toContain(gateway.masterKey);
});

test("an operator points one model at a real upstream with environment variables only; stopping the gateway shows as down", async () => {
  const operatorUpstream = await startMockUpstream();
  const configured = await launch("configured", {
    LITELLM_MASTER_KEY: "sk-operator-chosen-master-key",
    PRACTICE_MODEL_A_UPSTREAM_BASE_URL: operatorUpstream.url,
    PRACTICE_MODEL_A_UPSTREAM_API_KEY: "upstream-key-from-env",
    PRACTICE_MODEL_A_UPSTREAM_MODEL: "vendor-model-name",
  });
  const app = startTestApp({
    gateway: createLitellmGateway(connectionTo(configured)),
  });
  const client = await app.loggedIn(DEMO_EMAIL);

  try {
    const results = await runSmoke(catalog, connectionTo(configured));

    expect(configured.masterKey).toBe("sk-operator-chosen-master-key");
    expect(configured.mockedModels).toEqual(["ama-chat-lite"]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(operatorUpstream.seen).toEqual([
      {
        model: "vendor-model-name",
        authorization: "Bearer upstream-key-from-env",
      },
    ]);
    expect((await json(await client.get("/api/status"))).status).toBe(
      "operational",
    );
  } finally {
    await configured.stop();
    await operatorUpstream.close();
  }

  app.clock.advance(5_001);
  expect(await json(await client.get("/api/status"))).toMatchObject({
    status: "down",
    gateway: { reachable: false },
  });
}, 180_000);

test("end to end: a 平台密钥 calls a practice model through the real gateway and pays for the reported 用量", async () => {
  const app = startTestApp({
    gateway: createLitellmGateway(connectionTo(gateway)),
  });
  const dev = await developerWithKey(app, "100");
  const prompt = "测".repeat(3000);

  const response = await dev.chat({
    model: "ama-chat-standard",
    messages: [{ role: "user", content: prompt }],
  });

  expect(response.status).toBe(200);
  const body = await json(response);
  expect(body.choices[0].message.content).toContain("模拟上游回复");
  // The mock upstream counts one token per character: 3000 in, 12 + 200 echoed out.
  expect(body.usage).toMatchObject({
    prompt_tokens: 3000,
    completion_tokens: 212,
  });
  // 3000 × ¥4/M + 212 × ¥16/M = ¥0.015392 → 154 amount_e4.
  expect(await dev.wallet()).toEqual([999_846, 0, 999_846]);
  expect(await dev.calls()).toMatchObject([
    {
      status: "succeeded",
      inputTokens: 3000,
      outputTokens: 212,
      charge: { amountE4: 154 },
    },
  ]);

  const lite = await dev.chat({
    model: "ama-chat-lite",
    messages: [{ role: "user", content: "你好" }],
  });
  expect(lite.status).toBe(200);
  expect((await json(lite)).choices[0].message.content).toContain(
    "模拟上游回复",
  );

  const realGateway = createLitellmGateway(connectionTo(gateway));
  const broke = await developerWithKey(
    startTestApp({ gateway: realGateway }),
    "0",
  );
  const refused = await broke.chat({
    model: "ama-chat-standard",
    messages: [{ role: "user", content: "你好" }],
  });
  expect(refused.status).toBe(402);
  expect(await broke.calls()).toEqual([]);
}, 60_000);
