import { loadCatalog } from "@ama/catalog";
import { gatewayConnection } from "@ama/gateway";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { APP_VERSION, loadConfig, loadDotEnv } from "./config";
import { openDatabase } from "./db";
import { createLitellmGateway } from "./gateway";

loadDotEnv();
const config = loadConfig();
const connection = gatewayConnection();
const app = createApp({
  database: openDatabase(config.databasePath),
  gateway: createLitellmGateway(connection),
  catalog: loadCatalog(config.catalogPath),
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API v${APP_VERSION} listening on http://localhost:${info.port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log(`Inference gateway: ${connection.baseUrl}`);
});
