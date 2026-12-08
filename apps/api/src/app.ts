import type { Catalog } from "@ama/catalog";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { listCalls, toCallView } from "./calls";
import { ensureControlPlane } from "./control-plane";
import { exportableCalls, shanghaiDay, usageCsv } from "./usage-export";
import type { Database } from "./db";
import type { Gateway } from "./gateway";
import {
  ApiProblem,
  apiError,
  requireSession,
  toAccountView,
  type AppEnv,
} from "./http";
import { getWallet, listEntries, toEntryView, toWalletView } from "./ledger";
import { createOutboxMailer, type Mailer } from "./mailer";
import { accountRoutes } from "./routes/account";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { couponRoutes } from "./routes/coupons";
import { invoiceApplicationRoutes } from "./routes/invoice-applications";
import { invoiceHeaderRoutes } from "./routes/invoice-headers";
import { keyRoutes } from "./routes/keys";
import { messageRoutes } from "./routes/messages";
import { modelRoutes } from "./routes/models";
import { topupRoutes } from "./routes/topups";
import { v1Routes } from "./routes/v1";
import { webhookRoutes } from "./routes/webhooks";
import { createExternalServices, type ExternalServices } from "./services";
import { withSecurityHeaders } from "./security";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** System boundaries are passed in so tests can replace them; everything else is real. */
export interface AppDeps {
  database: Database;
  /** The 推理网关. */
  gateway: Gateway;
  /** 模型目录: data, not code. */
  catalog: Catalog;
  clock?: Clock;
  /** Outgoing email. Defaults to the local outbox, which sends nothing. */
  mailer?: Mailer;
  /** Payment, tax, KYC, SMS, and login connectors. Defaults to offline practice adapters. */
  services?: ExternalServices;
  /** Require Secure on session cookies when an HTTPS proxy terminates TLS. */
  forceSecureSessionCookie?: boolean;
}

export function createApp(options: AppDeps) {
  const clock = options.clock ?? systemClock;
  const deps: Required<AppDeps> = {
    ...options,
    clock,
    forceSecureSessionCookie: options.forceSecureSessionCookie ?? false,
    mailer: options.mailer ?? createOutboxMailer(options.database.db, clock),
    services:
      options.services ??
      createExternalServices(process.env, options.database, clock),
  };
  ensureControlPlane(deps.database.db, clock, deps.catalog);
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    await next();
    c.res = withSecurityHeaders(c.res);
    if (c.req.path !== "/healthz" && c.req.path !== "/api/catalog") {
      c.header("Cache-Control", "no-store");
    }
  });

  app.onError((error, c) => {
    if (error instanceof ApiProblem) {
      for (const [name, value] of Object.entries(error.headers))
        c.header(name, value);
      return apiError(c, error.status, error.code, error.message);
    }
    console.error(error);
    return apiError(c, 500, "internal_error", "服务器内部错误");
  });
  app.notFound((c) => apiError(c, 404, "not_found", "接口不存在"));

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) =>
        apiError(c, 413, "payload_too_large", "请求体超过大小限制"),
    }),
  );
  app.use("/api/*", async (c, next) => {
    const site = c.req.header("sec-fetch-site");
    const isWrite = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    if (
      isWrite &&
      !c.req.path.startsWith("/api/webhooks/") &&
      (site === "cross-site" || site === "same-site")
    ) {
      return apiError(c, 403, "cross_origin_write", "不允许跨来源写入");
    }
    await next();
  });

  // Version stays in the process log and package.json. This response is public.
  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.get("/api/catalog", (c) =>
    c.json({
      models: deps.catalog.models.map((model) => ({
        id: model.id,
        displayName: model.displayName,
        type: model.type,
      })),
    }),
  );
  app.route("/api/auth", authRoutes(deps));
  app.route("/api/webhooks", webhookRoutes(deps));
  app.route("/v1", v1Routes(deps));

  const authenticated = new Hono<AppEnv>();
  authenticated.use(requireSession(deps));
  authenticated.get("/account", (c) => c.json(toAccountView(c.get("account"))));
  authenticated.route("/account", accountRoutes(deps));
  authenticated.get("/wallet", (c) =>
    c.json(toWalletView(getWallet(deps.database.db, c.get("account").id))),
  );
  authenticated.get("/calls", (c) =>
    c.json({
      calls: listCalls(deps.database.db, c.get("account").id).map(toCallView),
    }),
  );
  authenticated.get("/calls/export", (c) => {
    const rows = exportableCalls(
      deps.database.db,
      deps.clock,
      c.get("account").id,
    );
    if (rows.length === 0) {
      throw new ApiProblem(
        409,
        "nothing_to_export",
        "近 30 天没有已结算的调用，无法导出",
      );
    }
    const day = shanghaiDay(deps.clock.now().getTime());
    return new Response(usageCsv(rows), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="usage-${day}.csv"`,
      },
    });
  });
  authenticated.get("/ledger/entries", (c) =>
    c.json({
      entries: listEntries(deps.database.db, c.get("account").id).map(
        toEntryView,
      ),
    }),
  );
  authenticated.route("/topup-orders", topupRoutes(deps));
  authenticated.route("/keys", keyRoutes(deps));
  authenticated.route("/coupons", couponRoutes(deps));
  authenticated.route("/invoice-headers", invoiceHeaderRoutes(deps));
  authenticated.route("/invoice-applications", invoiceApplicationRoutes(deps));
  authenticated.route("/messages", messageRoutes(deps));
  authenticated.route("/", modelRoutes(deps));
  authenticated.route("/admin", adminRoutes(deps));
  app.route("/api", authenticated);

  return app;
}
