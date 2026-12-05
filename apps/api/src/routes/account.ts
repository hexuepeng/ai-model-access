import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { MIN_PASSWORD_LENGTH, authenticate, setPassword } from "../accounts";
import type { AppDeps } from "../app";
import { writeTransaction } from "../db";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { SESSION_COOKIE, endAllSessions } from "../sessions";

export function accountRoutes({ database, clock }: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();

  routes.post("/password", async (c) => {
    const body = await readJsonObject(c);
    const account = c.get("account");
    const current =
      typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (!authenticate(database.db, account.email, current)) {
      throw new ApiProblem(400, "invalid_password", "当前密码不正确");
    }
    const next = typeof body.newPassword === "string" ? body.newPassword : "";
    if (next.length < MIN_PASSWORD_LENGTH) {
      throw new ApiProblem(
        400,
        "weak_password",
        `密码至少 ${MIN_PASSWORD_LENGTH} 个字符`,
      );
    }
    writeTransaction(database.db, (tx) => {
      setPassword(tx, account.id, next);
      endAllSessions(tx, account.id);
    });
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ message: "密码已修改，请重新登录" });
  });

  return routes;
}
