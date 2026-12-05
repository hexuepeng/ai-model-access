import { existsSync, readFileSync } from "node:fs";
import { fromRepoRoot } from "@ama/env";

/** Environment variables the gateway side reads, besides each catalog model's upstream variables. */
export const GATEWAY_ENV_VARS = [
  "LITELLM_PROXY_BASE_URL",
  "LITELLM_MASTER_KEY",
  "MOCK_UPSTREAM_PORT",
] as const;

type Env = Record<string, string | undefined>;

export const DEFAULT_GATEWAY_URL = "http://127.0.0.1:4000";

/**
 * When no master key is configured, the launcher generates one per start and leaves it
 * here (git-ignored, owner-only) for the API process to pick up. No key is ever committed.
 */
export const GENERATED_MASTER_KEY_FILE = fromRepoRoot(
  "data/litellm-master-key",
);

export interface GatewayConnection {
  baseUrl: string;
  /** Resolved on every use, so the API finds a key the launcher generated after it booted. */
  masterKey(): string | undefined;
}

export function gatewayConnection(env: Env = process.env): GatewayConnection {
  return {
    baseUrl: (env.LITELLM_PROXY_BASE_URL || DEFAULT_GATEWAY_URL).replace(
      /\/+$/,
      "",
    ),
    masterKey: () => {
      if (env.LITELLM_MASTER_KEY) return env.LITELLM_MASTER_KEY;
      if (!existsSync(GENERATED_MASTER_KEY_FILE)) return undefined;
      return (
        readFileSync(GENERATED_MASTER_KEY_FILE, "utf8").trim() || undefined
      );
    },
  };
}
