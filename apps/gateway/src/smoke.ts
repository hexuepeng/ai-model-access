import type { Catalog } from "@ama/catalog";
import type { GatewayConnection } from "./connection";

export interface SmokeResult {
  model: string;
  ok: boolean;
  detail: string;
}

/**
 * 运营冒烟: one chat request per catalog model, sent to the gateway with the master key,
 * the way the platform itself calls it. Passes when every model answers with content.
 */
export async function runSmoke(
  catalog: Catalog,
  connection: GatewayConnection,
): Promise<SmokeResult[]> {
  const results: SmokeResult[] = [];
  for (const model of catalog.models.filter((entry) => entry.type === "chat")) {
    try {
      const response = await fetch(
        `${connection.baseUrl}/v1/chat/completions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${connection.masterKey() ?? ""}`,
          },
          body: JSON.stringify({
            model: model.id,
            messages: [{ role: "user", content: "冒烟测试：请回复一句话。" }],
            max_tokens: 64,
          }),
          signal: AbortSignal.timeout(60_000),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        choices?: { message?: { content?: unknown } }[];
        error?: { message?: string };
      };
      const content = body.choices?.[0]?.message?.content;
      const ok =
        response.ok && typeof content === "string" && content.length > 0;
      results.push({
        model: model.id,
        ok,
        detail: ok
          ? String(content).slice(0, 60)
          : `HTTP ${response.status} ${body.error?.message ?? ""}`.trim(),
      });
    } catch (error) {
      results.push({
        model: model.id,
        ok: false,
        detail: `网关不可达：${(error as Error).message}`,
      });
    }
  }
  return results;
}
