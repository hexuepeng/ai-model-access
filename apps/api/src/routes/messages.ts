import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, type AppEnv } from "../http";
import {
  listMessages,
  markAllRead,
  openMessage,
  parseCategory,
  unreadCount,
} from "../messages";

export function messageRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) => {
    const accountId = c.get("account").id;
    const raw = c.req.query("category");
    const category = raw ? parseCategory(raw) : undefined;
    return c.json({
      messages: listMessages(database.db, accountId, category),
      unread: unreadCount(database.db, accountId),
    });
  });

  routes.post("/read-all", (c) => {
    const unread = markAllRead(database.db, clock, c.get("account").id);
    return c.json({ unread });
  });

  routes.post("/:id/open", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) {
      throw new ApiProblem(404, "message_not_found", "消息不存在");
    }
    return c.json(
      openMessage(database.db, clock, { accountId: c.get("account").id, id }),
    );
  });

  return routes;
}
