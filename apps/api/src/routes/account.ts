import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { recordAudit } from "../audit";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  authenticate,
  setPassword,
} from "../accounts";
import type { AppDeps } from "../app";
import { writeTransaction } from "../db";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { kycCases } from "../schema";
import {
  inAppNotificationsEnabled,
  setInAppNotifications,
} from "../preferences";
import { requestIsHttps } from "../security";
import { SESSION_COOKIE, endAllSessions } from "../sessions";

export function accountRoutes({
  database,
  clock,
  services,
  forceSecureSessionCookie,
}: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();

  routes.get("/preferences", (c) =>
    c.json({
      inApp: inAppNotificationsEnabled(database.db, c.get("account").id),
    }),
  );

  routes.put("/preferences", async (c) => {
    const body = await readJsonObject(c);
    if (typeof body.inApp !== "boolean") {
      throw new ApiProblem(400, "invalid_request", "请设置站内消息开关");
    }
    const inApp = setInAppNotifications(
      database.db,
      c.get("account").id,
      body.inApp,
    );
    return c.json({ inApp });
  });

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
    if (next.length > MAX_PASSWORD_LENGTH) {
      throw new ApiProblem(
        400,
        "weak_password",
        `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符`,
      );
    }
    writeTransaction(database.db, (tx) => {
      setPassword(tx, account.id, next);
      endAllSessions(tx, account.id);
    });
    deleteCookie(c, SESSION_COOKIE, {
      path: "/",
      secure: forceSecureSessionCookie || requestIsHttps(c),
    });
    return c.json({ message: "密码已修改，请重新登录" });
  });

  routes.get("/kyc", (c) => {
    const account = c.get("account");
    const cases = database.db
      .select()
      .from(kycCases)
      .where(eq(kycCases.accountId, account.id))
      .orderBy(desc(kycCases.id))
      .all()
      .map((item) => ({
        status: item.status,
        message: item.message,
        createdAt: item.createdAt.toISOString(),
      }));
    return c.json({ connected: services.kyc.configured(), cases });
  });

  routes.post("/kyc", async (c) => {
    const account = c.get("account");
    const result = await services.kyc.start({ accountUid: account.uid });
    database.db
      .insert(kycCases)
      .values({
        accountId: account.id,
        status: result.status,
        provider: services.kyc.mode(),
        message: result.message,
        createdAt: clock.now(),
      })
      .run();
    recordAudit(database.db, clock, {
      actorAccountId: account.id,
      action: "kyc.start",
      targetType: "account",
      targetId: account.uid,
      summary: `实名核验：${result.message}`,
    });
    return c.json({
      status: result.status,
      connected: services.kyc.configured(),
      message: result.message,
    });
  });

  return routes;
}
