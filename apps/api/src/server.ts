import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { APP_VERSION, loadConfig, loadDotEnv } from "./config";
import { openDatabase } from "./db";

loadDotEnv();
const config = loadConfig();
const database = openDatabase(config.databasePath);
const app = createApp({ database });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API v${APP_VERSION} listening on http://localhost:${info.port}`);
  console.log(`Database: ${config.databasePath}`);
});
