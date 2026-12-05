import { Hono } from "hono";
import { APP_VERSION } from "./config";
import type { Database } from "./db";
import {
  ApiProblem,
  apiError,
  requireSession,
  toAccountView,
  type AppEnv,
} from "./http";
import { getWallet, listEntries, toEntryView, toWalletView } from "./ledger";
import { authRoutes } from "./routes/auth";
import { keyRoutes } from "./routes/keys";
import { topupRoutes } from "./routes/topups";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** System boundaries are passed in so tests can replace them; everything else is real. */
export interface AppDeps {
  database: Database;
  clock?: Clock;
}

export function createApp(options: AppDeps) {
  const deps: Required<AppDeps> = { clock: systemClock, ...options };
  const app = new Hono<AppEnv>();

  app.onError((error, c) => {
    if (error instanceof ApiProblem)
      return apiError(c, error.status, error.code, error.message);
    console.error(error);
    return apiError(c, 500, "internal_error", "服务器内部错误");
  });
  app.notFound((c) => apiError(c, 404, "not_found", "接口不存在"));

  app.get("/healthz", (c) => c.json({ status: "ok", version: APP_VERSION }));
  app.route("/api/auth", authRoutes(deps));

  const authenticated = new Hono<AppEnv>();
  authenticated.use(requireSession(deps));
  authenticated.get("/account", (c) => c.json(toAccountView(c.get("account"))));
  authenticated.get("/wallet", (c) =>
    c.json(toWalletView(getWallet(deps.database.db, c.get("account").id))),
  );
  authenticated.get("/ledger/entries", (c) =>
    c.json({
      entries: listEntries(deps.database.db, c.get("account").id).map(
        toEntryView,
      ),
    }),
  );
  authenticated.route("/topup-orders", topupRoutes(deps));
  authenticated.route("/keys", keyRoutes(deps));
  app.route("/api", authenticated);

  return app;
}
