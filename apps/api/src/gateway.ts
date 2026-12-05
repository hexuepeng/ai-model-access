import type { GatewayConnection } from "@ama/gateway";

/** The 推理网关 could not be reached or refused us. Callers decide what that means. */
export class GatewayUnavailableError extends Error {
  constructor(reason: string) {
    super(`inference gateway unavailable: ${reason}`);
    this.name = "GatewayUnavailableError";
  }
}

/**
 * The 推理网关 as the platform needs it. This is the system boundary tests replace;
 * the real one is LiteLLM Proxy (ADR-0001).
 */
export interface Gateway {
  /** 调用标识 the gateway can route right now. Rejects with `GatewayUnavailableError`. */
  listModelIds(): Promise<string[]>;
}

export function createLitellmGateway(connection: GatewayConnection): Gateway {
  return {
    async listModelIds() {
      let response: Response;
      try {
        response = await fetch(`${connection.baseUrl}/v1/models`, {
          headers: { authorization: `Bearer ${connection.masterKey() ?? ""}` },
          signal: AbortSignal.timeout(3_000),
        });
      } catch (error) {
        throw new GatewayUnavailableError((error as Error).message);
      }
      if (!response.ok)
        throw new GatewayUnavailableError(`HTTP ${response.status}`);
      const body = (await response.json()) as { data?: { id?: unknown }[] };
      return (body.data ?? []).flatMap((model) =>
        typeof model.id === "string" ? [model.id] : [],
      );
    },
  };
}
