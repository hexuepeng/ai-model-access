import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { authenticate } from "../accounts";
import type { AppDeps } from "../app";
import { apiError, readJsonObject, toAccountView, type AppEnv } from "../http";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  endSession,
  startSession,
} from "../sessions";

export function authRoutes({ database, clock }: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();

  routes.post("/login", async (c) => {
    const { email, password } = await readJsonObject(c);
    if (typeof email !== "string" || typeof password !== "string") {
      return apiError(c, 400, "invalid_request", "请填写邮箱和密码");
    }
    const account = authenticate(database.db, email, password);
    if (!account)
      return apiError(c, 401, "invalid_credentials", "邮箱或密码不正确");

    setCookie(c, SESSION_COOKIE, startSession(database.db, clock, account.id), {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_TTL_MS / 1000,
      secure: new URL(c.req.url).protocol === "https:",
    });
    return c.json({ account: toAccountView(account) });
  });

  routes.post("/logout", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) endSession(database.db, token);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  return routes;
}
