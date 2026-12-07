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

/** `0` means the key is claimed and the external call has not finished. */
const IN_PROGRESS_STATUS = 0;

/** A crashed claim can be taken over after this, using the same provider key. */
const CLAIM_STALE_MS = 30_000;

function requireIdempotencyKey(c: Context<AppEnv>): string {
  const key = c.req.header("Idempotency-Key")?.trim();
  if (!key || key.length > 255) {
    throw new ApiProblem(
      400,
      "idempotency_key_required",
      "此请求必须携带 Idempotency-Key 请求头（不超过 255 个字符）",
    );
  }
  return key;
}

function fingerprintOf(c: Context<AppEnv>, requestBody: unknown): string {
  return createHash("sha256")
    .update(`${c.req.method} ${c.req.path}\n${canonicalJson(requestBody)}`)
    .digest("hex");
}

function providerKeyFor(accountId: number, key: string): string {
  return createHash("sha256").update(`${accountId}\n${key}`).digest("hex");
}

function inProgress(): never {
  throw new ApiProblem(
    409,
    "idempotency_in_progress",
    "这个请求正在处理，请用同一个 Idempotency-Key 再试一次",
    { "retry-after": "1" },
  );
}

/** The stored result for this key, if the same request was already completed. */
export function lookupReplay(
  c: Context<AppEnv>,
  { database, clock }: Pick<Required<AppDeps>, "database" | "clock">,
  requestBody: unknown,
): { status: ContentfulStatusCode; body: unknown } | undefined {
  const key = requireIdempotencyKey(c);
  const fingerprint = fingerprintOf(c, requestBody);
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
  if (remembered.responseStatus === IN_PROGRESS_STATUS) return undefined;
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
  const key = requireIdempotencyKey(c);
  const accountId = c.get("account").id;
  const fingerprint = fingerprintOf(c, requestBody);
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
        if (remembered.responseStatus === IN_PROGRESS_STATUS) inProgress();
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

export interface ExternalEffect {
  status: ContentfulStatusCode;
  /**
   * Local writes. They run only for the request that still owns the claim.
   * A returned value becomes the response body.
   */
  apply?: (tx: Tx) => unknown;
  body: unknown;
  replayBody?: unknown;
}

/**
 * Claims the idempotency key before an external call, then forwards one stable
 * provider key. A second request with the same key does not start another call.
 * A thrown effect releases the claim so the key can be retried.
 */
export async function runExternalEffect(
  c: Context<AppEnv>,
  { database, clock }: Pick<Required<AppDeps>, "database" | "clock">,
  requestBody: unknown,
  effect: (providerKey: string) => Promise<ExternalEffect>,
): Promise<Response> {
  const key = requireIdempotencyKey(c);
  const accountId = c.get("account").id;
  const fingerprint = fingerprintOf(c, requestBody);
  const now = clock.now();
  const sameKey = and(
    eq(idempotencyKeys.accountId, accountId),
    eq(idempotencyKeys.key, key),
  );

  const claim = database.db.transaction(
    (tx) => {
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
        if (remembered.responseStatus !== IN_PROGRESS_STATUS) {
          return {
            run: false as const,
            status: remembered.responseStatus,
            body: JSON.parse(remembered.responseBody) as unknown,
          };
        }
        const age = now.getTime() - remembered.createdAt.getTime();
        if (age < CLAIM_STALE_MS) inProgress();
        tx.update(idempotencyKeys).set({ createdAt: now }).where(sameKey).run();
        return { run: true as const };
      }
      const memory = {
        fingerprint,
        responseStatus: IN_PROGRESS_STATUS,
        responseBody: "{}",
        createdAt: now,
      };
      tx.insert(idempotencyKeys)
        .values({ accountId, key, ...memory })
        .onConflictDoUpdate({
          target: [idempotencyKeys.accountId, idempotencyKeys.key],
          set: memory,
        })
        .run();
      return { run: true as const };
    },
    { behavior: "immediate" },
  );

  if (!claim.run) {
    c.header("Idempotency-Replayed", "true");
    return c.json(claim.body, claim.status as ContentfulStatusCode);
  }

  let result: ExternalEffect;
  try {
    result = await effect(providerKeyFor(accountId, key));
  } catch (error) {
    database.db.transaction(
      (tx) => {
        const row = tx.select().from(idempotencyKeys).where(sameKey).get();
        if (
          row?.responseStatus === IN_PROGRESS_STATUS &&
          row.fingerprint === fingerprint
        ) {
          tx.delete(idempotencyKeys).where(sameKey).run();
        }
      },
      { behavior: "immediate" },
    );
    throw error;
  }

  const outcome = database.db.transaction(
    (tx) => {
      const remembered = tx.select().from(idempotencyKeys).where(sameKey).get();
      if (
        remembered &&
        remembered.fingerprint === fingerprint &&
        remembered.responseStatus !== IN_PROGRESS_STATUS &&
        now.getTime() - remembered.createdAt.getTime() < IDEMPOTENCY_WINDOW_MS
      ) {
        return {
          status: remembered.responseStatus,
          body: JSON.parse(remembered.responseBody) as unknown,
          replayed: true,
        };
      }
      const produced = result.apply?.(tx);
      const body = produced === undefined ? result.body : produced;
      const memory = {
        fingerprint,
        responseStatus: result.status,
        responseBody: JSON.stringify(result.replayBody ?? body),
        createdAt: now,
      };
      tx.update(idempotencyKeys).set(memory).where(sameKey).run();
      return { status: result.status, body, replayed: false };
    },
    { behavior: "immediate" },
  );
  if (outcome.replayed) c.header("Idempotency-Replayed", "true");
  return c.json(outcome.body, outcome.status as ContentfulStatusCode);
}
