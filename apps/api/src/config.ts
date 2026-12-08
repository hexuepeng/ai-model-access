import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT, fromRepoRoot, loadDotEnv } from "@ama/env";
import { ADAPTER_ENV_VARS } from "./services";

export { REPO_ROOT, loadDotEnv };

/**
 * Every environment variable the API process reads. `.env.example` lists exactly these plus
 * the gateway's (`GATEWAY_ENV_VARS` and each catalog model's upstream variables).
 */
export const ENV_VARS = [
  "PORT",
  "SESSION_COOKIE_SECURE",
  "TRUSTED_PROXIES",
  "DATABASE_PATH",
  "FIXTURE_ACCOUNT_PASSWORD",
  "MODEL_CATALOG_PATH",
  "SMTP_URL",
  "MAIL_FROM",
  ...ADAPTER_ENV_VARS,
] as const;

type Env = Partial<Record<(typeof ENV_VARS)[number], string>>;

export interface Config {
  port: number;
  forceSecureSessionCookie: boolean;
  databasePath: string;
  fixtureAccountPassword: string | undefined;
  catalogPath: string;
  /** Set only when an operator configured real mail delivery. */
  smtp: { url: string; from: string } | undefined;
}

export const APP_VERSION: string = JSON.parse(
  readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"),
).version;

export function loadConfig(env: Env = process.env): Config {
  return {
    port: Number(env.PORT || 8787),
    forceSecureSessionCookie: env.SESSION_COOKIE_SECURE === "true",
    databasePath: fromRepoRoot(env.DATABASE_PATH || "./data/app.sqlite"),
    fixtureAccountPassword: env.FIXTURE_ACCOUNT_PASSWORD || undefined,
    catalogPath: fromRepoRoot(
      env.MODEL_CATALOG_PATH || "./catalog/practice.json",
    ),
    smtp: env.SMTP_URL
      ? { url: env.SMTP_URL, from: env.MAIL_FROM || "no-reply@localhost" }
      : undefined,
  };
}
