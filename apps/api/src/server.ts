import { loadCatalog } from "@ama/catalog";
import { gatewayConnection } from "@ama/gateway";
import { serve } from "@hono/node-server";
import { createApp, systemClock } from "./app";
import { releaseStaleCalls } from "./calls";
import { APP_VERSION, loadConfig, loadDotEnv } from "./config";
import { openDatabase } from "./db";
import { createLitellmGateway } from "./gateway";
import { createSmtpMailer } from "./mailer";

loadDotEnv();
const config = loadConfig();
const connection = gatewayConnection();
const database = openDatabase(config.databasePath);
const app = createApp({
  database,
  forceSecureSessionCookie: config.forceSecureSessionCookie,
  gateway: createLitellmGateway(connection),
  catalog: loadCatalog(config.catalogPath),
  // Without SMTP settings the app keeps mail in the local outbox (see `pnpm ops outbox`).
  mailer: config.smtp ? createSmtpMailer(config.smtp) : undefined,
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API v${APP_VERSION} listening on http://localhost:${info.port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log(`Inference gateway: ${connection.baseUrl}`);
  console.log(
    `Mail: ${config.smtp ? "SMTP" : "local outbox, read it with: pnpm ops outbox <email>"}`,
  );
});

// A call that died mid-flight (a crash, a lost connection) must not keep its hold forever.
const releaseStale = () => releaseStaleCalls(database.db, systemClock);
releaseStale();
setInterval(releaseStale, 60_000).unref();
