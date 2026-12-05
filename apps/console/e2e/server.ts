import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  GatewayUnavailableError,
  createApp,
  openDatabase,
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
let gatewayUp = true;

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
    usage: { prompt_tokens: 1200, completion_tokens: 800, total_tokens: 2000 },
  }),
};

const reset = () =>
  resetFixtures(database, { password: E2E_PASSWORD, catalog });
reset();

const server = new Hono();
server.post("/__e2e/reset", (c) => {
  gatewayUp = true;
  reset();
  return c.body(null, 204);
});
server.post("/__e2e/gateway/:state", (c) => {
  gatewayUp = c.req.param("state") === "up";
  return c.body(null, 204);
});
server.route("/", createApp({ database, gateway, catalog }));

serve({
  fetch: server.fetch,
  port: Number(process.env.E2E_API_PORT ?? 8799),
  hostname: "127.0.0.1",
});
