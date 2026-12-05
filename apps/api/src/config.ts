import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

/** Every environment variable the app reads. `.env.example` lists exactly these. */
export const ENV_VARS = [
  "PORT",
  "DATABASE_PATH",
  "FIXTURE_ACCOUNT_PASSWORD",
] as const;

type Env = Partial<Record<(typeof ENV_VARS)[number], string>>;

export interface Config {
  port: number;
  databasePath: string;
  fixtureAccountPassword: string | undefined;
}

export const APP_VERSION: string = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"),
).version;

export function loadDotEnv(): void {
  const path = resolve(REPO_ROOT, ".env");
  if (existsSync(path)) process.loadEnvFile(path);
}

export function loadConfig(env: Env = process.env): Config {
  const databasePath = env.DATABASE_PATH || "./data/app.sqlite";
  return {
    port: Number(env.PORT || 8787),
    databasePath: isAbsolute(databasePath)
      ? databasePath
      : resolve(REPO_ROOT, databasePath),
    fixtureAccountPassword: env.FIXTURE_ACCOUNT_PASSWORD || undefined,
  };
}
