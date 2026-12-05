import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  GatewayUnavailableError,
  createApp,
  openDatabase,
  readOutbox,
  resetFixtures,
  type Gateway,
} from "@ama/api";
import { loadCatalog } from "@ama/catalog";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

/**
 * The API the browser tests run against: the real app on a throwaway SQLite file with the
 * practice fixture. The 推理网关 is the one stand-in, and tests can switch it off to see
 * how the console reports an outage.
 */
export const E2E_PASSWORD = "e2e-practice-password";

const catalog = loadCatalog(
  resolve(import.meta.dirname, "../../../catalog/practice.json"),
);
const database = openDatabase(
  join(mkdtempSync(join(tmpdir(), "ama-e2e-")), "app.sqlite"),
);
const practiceModels = [...catalog.models];
let gatewayUp = true;

/** Catalog variants a test can switch to, to prove the console follows the data. */
const CATALOG_VARIANTS: Record<string, () => typeof practiceModels> = {
  practice: () => practiceModels,
  empty: () => [],
  "with-embedding": () => [
    ...practiceModels,
    {
      ...practiceModels[0]!,
      id: "ama-embed-small",
      displayName: "练习向量 · 小型",
      provider: "练习上游丙",
      type: "embedding",
      typeLabel: "向量",
      capabilities: ["向量化"],
      contextWindow: 8000,
    },
  ],
};

const defaultUsage = {
  prompt_tokens: 1200,
  completion_tokens: 800,
  total_tokens: 2000,
};
let scriptedUsage = { ...defaultUsage };

const gateway: Gateway = {
  listModelIds: async () => {
    if (!gatewayUp) {
      throw new GatewayUnavailableError("switched off by a test");
    }
    return catalog.models.map((model) => model.id);
  },
  chatCompletion: async (body) => ({
    id: "e2e-completion",
    object: "chat.completion",
    model: body.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "（浏览器测试的模拟回复）" },
        finish_reason: "stop",
      },
    ],
    usage: scriptedUsage,
  }),
};

let app = createApp({ database, gateway, catalog });
const reset = () => {
  const loaded = resetFixtures(database, { password: E2E_PASSWORD, catalog });
  app = createApp({ database, gateway, catalog });
  return loaded;
};
reset();

const server = new Hono();
server.post("/__e2e/reset", (c) => {
  gatewayUp = true;
  scriptedUsage = { ...defaultUsage };
  catalog.models = practiceModels;
  const loaded = reset();
  return c.json({ platformKeySecret: loaded.platformKeySecret ?? null });
});
server.post("/__e2e/gateway/:state", (c) => {
  gatewayUp = c.req.param("state") === "up";
  return c.body(null, 204);
});
// 切片 A has no way for an order to fail (that needs a real payment channel), so the test of
// how 失败 is displayed puts one order in that state directly.
server.post("/__e2e/fail-order/:orderNo", (c) => {
  database.sqlite
    .prepare("UPDATE topup_orders SET status = 'failed' WHERE order_no = ?")
    .run(c.req.param("orderNo"));
  return c.body(null, 204);
});
// The practice mailer keeps messages in a local outbox; tests read verification codes from it.
server.get("/__e2e/outbox/:email", (c) =>
  c.json({ messages: readOutbox(database.db, c.req.param("email")) }),
);
server.post("/__e2e/usage", async (c) => {
  const body = await c.req.json();
  scriptedUsage = {
    prompt_tokens: Number(body.prompt_tokens),
    completion_tokens: Number(body.completion_tokens),
    total_tokens: Number(body.prompt_tokens) + Number(body.completion_tokens),
  };
  return c.body(null, 204);
});
server.post("/__e2e/catalog/:variant", (c) => {
  catalog.models = CATALOG_VARIANTS[c.req.param("variant")]!();
  return c.body(null, 204);
});
// Everything else is the real app. It is rebuilt on reset so nothing it caches (the
// 运行状态 it read a moment ago) leaks from one test into the next.
server.all("*", (c) => app.fetch(c.req.raw));

serve({
  fetch: server.fetch,
  port: Number(process.env.E2E_API_PORT ?? 8799),
  hostname: "127.0.0.1",
});
