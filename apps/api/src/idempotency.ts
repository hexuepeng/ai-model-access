import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppDeps } from "./app";
import type { Tx } from "./db";
import { ApiProblem, type AppEnv } from "./http";
import { idempotencyKeys } from "./schema";

/** How long a key is remembered. Documented in docs/api.md. */
export const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WriteResult {
  status: ContentfulStatusCode;
  body: unknown;
  /** What a replay returns, when it must differ from the first response (a one-time secret). */
  replayBody?: unknown;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Runs a non-repeatable write under the caller's `Idempotency-Key` (PRD §4.7.4).
 *
 * The write and the memory of its result commit in one transaction, so a key either
 * has taken effect and replays its first result, or has done nothing at all. A write
 * that is refused (it throws) leaves no memory, and the key can be retried.
 * The same key with a different operation or body is a conflict.
 */
/** The stored result for this key, if the same request was already completed. */
export function lookupReplay(
  c: Context<AppEnv>,
  { database, clock }: Pick<Required<AppDeps>, "database" | "clock">,
  requestBody: unknown,
): { status: ContentfulStatusCode; body: unknown } | undefined {
  const key = c.req.header("Idempotency-Key")?.trim();
  if (!key || key.length > 255) {
    throw new ApiProblem(
      400,
      "idempotency_key_required",
      "此请求必须携带 Idempotency-Key 请求头（不超过 255 个字符）",
    );
  }
  const fingerprint = createHash("sha256")
    .update(`${c.req.method} ${c.req.path}\n${canonicalJson(requestBody)}`)
    .digest("hex");
  const remembered = database.db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.accountId, c.get("account").id),
        eq(idempotencyKeys.key, key),
      ),
    )
    .get();
  if (
    !remembered ||
    clock.now().getTime() - remembered.createdAt.getTime() >=
      IDEMPOTENCY_WINDOW_MS
  ) {
    return undefined;
  }
  if (remembered.fingerprint !== fingerprint) {
    throw new ApiProblem(
      409,
      "idempotency_key_conflict",
      "这个 Idempotency-Key 已用于另一个内容不同的请求",
    );
  }
  return {
    status: remembered.responseStatus as ContentfulStatusCode,
    body: JSON.parse(remembered.responseBody) as unknown,
  };
}

export function idempotentWrite(
  c: Context<AppEnv>,
  { database, clock }: Required<AppDeps>,
  requestBody: unknown,
  write: (tx: Tx) => WriteResult,
): Response {
  const key = c.req.header("Idempotency-Key")?.trim();
  if (!key || key.length > 255) {
    throw new ApiProblem(
      400,
      "idempotency_key_required",
      "此请求必须携带 Idempotency-Key 请求头（不超过 255 个字符）",
    );
  }
  const accountId = c.get("account").id;
  const fingerprint = createHash("sha256")
    .update(`${c.req.method} ${c.req.path}\n${canonicalJson(requestBody)}`)
    .digest("hex");
  const now = clock.now();

  const outcome = database.db.transaction(
    (tx) => {
      const sameKey = and(
        eq(idempotencyKeys.accountId, accountId),
        eq(idempotencyKeys.key, key),
      );
      const remembered = tx.select().from(idempotencyKeys).where(sameKey).get();
      if (
        remembered &&
        now.getTime() - remembered.createdAt.getTime() < IDEMPOTENCY_WINDOW_MS
      ) {
        if (remembered.fingerprint !== fingerprint) {
          throw new ApiProblem(
            409,
            "idempotency_key_conflict",
            "这个 Idempotency-Key 已用于另一个内容不同的请求",
          );
        }
        return {
          status: remembered.responseStatus,
          body: JSON.parse(remembered.responseBody) as unknown,
          replayed: true,
        };
      }
      const result = write(tx);
      const memory = {
        fingerprint,
        responseStatus: result.status,
        responseBody: JSON.stringify(result.replayBody ?? result.body),
        createdAt: now,
      };
      tx.insert(idempotencyKeys)
        .values({ accountId, key, ...memory })
        .onConflictDoUpdate({
          target: [idempotencyKeys.accountId, idempotencyKeys.key],
          set: memory,
        })
        .run();
      return { status: result.status, body: result.body, replayed: false };
    },
    { behavior: "immediate" },
  );

  if (outcome.replayed) c.header("Idempotency-Replayed", "true");
  return c.json(outcome.body, outcome.status as ContentfulStatusCode);
}
