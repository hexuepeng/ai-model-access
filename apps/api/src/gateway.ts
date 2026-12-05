import type { GatewayConnection } from "@ama/gateway";

/** The 推理网关 could not be reached or refused us. Callers decide what that means. */
export class GatewayUnavailableError extends Error {
  constructor(reason: string) {
    super(`inference gateway unavailable: ${reason}`);
    this.name = "GatewayUnavailableError";
  }
}

/** The gateway answered a chat request with an error status. `detail` is for logs only. */
export class GatewayRejectedError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`inference gateway answered HTTP ${status}: ${detail}`);
    this.name = "GatewayRejectedError";
  }
}

/**
 * The 推理网关 as the platform needs it. This is the system boundary tests replace;
 * the real one is LiteLLM Proxy (ADR-0001).
 */
export interface Gateway {
  /** 调用标识 the gateway can route right now. Rejects with `GatewayUnavailableError`. */
  listModelIds(): Promise<string[]>;
  /**
   * Sends one non-streaming chat completion and resolves with the upstream's JSON answer.
   * Rejects with `GatewayUnavailableError`, `GatewayRejectedError`, or the signal's reason.
   */
  chatCompletion(
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>>;
}

export function createLitellmGateway(connection: GatewayConnection): Gateway {
  const authorization = () => `Bearer ${connection.masterKey() ?? ""}`;
  return {
    async listModelIds() {
      let response: Response;
      try {
        response = await fetch(`${connection.baseUrl}/v1/models`, {
          headers: { authorization: authorization() },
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

    async chatCompletion(body, signal) {
      let response: Response;
      try {
        response = await fetch(`${connection.baseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: authorization(),
          },
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        throw new GatewayUnavailableError((error as Error).message);
      }
      if (!response.ok) {
        throw new GatewayRejectedError(
          response.status,
          (await response.text()).slice(0, 500),
        );
      }
      return (await response.json()) as Record<string, unknown>;
    },
  };
}
