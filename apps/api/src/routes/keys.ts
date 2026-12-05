import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { idempotentWrite } from "../idempotency";
import {
  deletePlatformKey,
  issuePlatformKey,
  listPlatformKeys,
  parseKeyName,
  setPlatformKeyEnabled,
  toPlatformKeyView,
} from "../keys";

export function keyRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) => {
    const keys = listPlatformKeys(
      database.db,
      c.get("account").id,
      c.req.query("search"),
    );
    return c.json({ keys: keys.map(toPlatformKeyView) });
  });

  routes.post("/", async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => {
      const { key, secret } = issuePlatformKey(tx, clock, {
        accountId: c.get("account").id,
        name: parseKeyName(body.name),
      });
      const view = toPlatformKeyView(key);
      // A replay gets the same key but never the plaintext: it is shown once and not kept.
      return {
        status: 201,
        body: { key: view, secret },
        replayBody: { key: view },
      };
    });
  });

  routes.patch("/:id", async (c) => {
    const { enabled } = await readJsonObject(c);
    if (typeof enabled !== "boolean") {
      throw new ApiProblem(
        400,
        "invalid_request",
        "enabled 必须是 true 或 false",
      );
    }
    const key = setPlatformKeyEnabled(database.db, {
      accountId: c.get("account").id,
      publicId: c.req.param("id"),
      enabled,
    });
    return c.json({ key: toPlatformKeyView(key) });
  });

  routes.delete("/:id", (c) => {
    deletePlatformKey(database.db, clock, {
      accountId: c.get("account").id,
      publicId: c.req.param("id"),
    });
    return c.body(null, 204);
  });

  return routes;
}
