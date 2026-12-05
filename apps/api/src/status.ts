import type { AppDeps } from "./app";
import { GatewayUnavailableError } from "./gateway";

export interface PlatformStatus {
  /** operational: every catalog model is routable. degraded: some are not. down: the gateway is unreachable. */
  status: "operational" | "degraded" | "down";
  gateway: { reachable: boolean };
  models: { id: string; callable: boolean }[];
  checkedAt: string;
}

const STATUS_TTL_MS = 5_000;

/**
 * 运行状态 from the gateway itself, re-checked at most every few seconds. It reports what
 * was observed: an unreachable gateway is "down", never assumed healthy.
 */
export function createStatusReader({
  gateway,
  catalog,
  clock,
}: Required<AppDeps>) {
  let cached: { at: number; status: PlatformStatus } | undefined;

  return async function readStatus(): Promise<PlatformStatus> {
    const now = clock.now();
    if (cached && now.getTime() - cached.at < STATUS_TTL_MS)
      return cached.status;

    let routable: Set<string> | undefined;
    try {
      routable = new Set(await gateway.listModelIds());
    } catch (error) {
      if (!(error instanceof GatewayUnavailableError)) throw error;
    }
    const models = catalog.models.map((model) => ({
      id: model.id,
      callable: routable?.has(model.id) ?? false,
    }));
    const status: PlatformStatus = {
      status: !routable
        ? "down"
        : models.every((model) => model.callable)
          ? "operational"
          : "degraded",
      gateway: { reachable: routable !== undefined },
      models,
      checkedAt: now.toISOString(),
    };
    cached = { at: now.getTime(), status };
    return status;
  };
}
