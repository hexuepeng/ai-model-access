import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { ApiProblem } from "./http";
import { platformKeys } from "./schema";

export type PlatformKey = typeof platformKeys.$inferSelect;

const SECRET_PREFIX = "sk-ama-";
const MAX_NAME_LENGTH = 64;

// The plaintext is 256 random bits, so a plain SHA-256 is an irreversible digest of it.
function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function maskSecret(secret: string): string {
  const random = secret.slice(SECRET_PREFIX.length);
  return `${SECRET_PREFIX}${random.slice(0, 4)}${"*".repeat(8)}${random.slice(-4)}`;
}

/** Turns the name from a request into a key name, or rejects it. */
export function parseKeyName(input: unknown): string {
  const name = typeof input === "string" ? input.trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH) {
    throw new ApiProblem(
      400,
      "invalid_key_name",
      `请填写密钥名称（不超过 ${MAX_NAME_LENGTH} 个字符）`,
    );
  }
  return name;
}

function ownLiveKey(accountId: number, publicId: string) {
  return and(
    eq(platformKeys.accountId, accountId),
    eq(platformKeys.publicId, publicId),
    isNull(platformKeys.deletedAt),
  );
}

/**
 * Issues a 平台密钥. The returned `secret` is the only time the plaintext exists outside
 * the caller's hands: nothing derived from it but its hash and mask is kept.
 */
export function issuePlatformKey(
  db: Executor,
  clock: Clock,
  input: { accountId: number; name: string },
): { key: PlatformKey; secret: string } {
  const secret = SECRET_PREFIX + randomBytes(32).toString("base64url");
  const key = db
    .insert(platformKeys)
    .values({
      publicId: `key_${randomBytes(8).toString("hex")}`,
      accountId: input.accountId,
      name: input.name,
      keyHash: hashSecret(secret),
      mask: maskSecret(secret),
      createdAt: clock.now(),
    })
    .returning()
    .get();
  return { key, secret };
}

export function listPlatformKeys(
  db: Executor,
  accountId: number,
  search?: string,
): PlatformKey[] {
  const pattern = `%${(search ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
  return db
    .select()
    .from(platformKeys)
    .where(
      and(
        eq(platformKeys.accountId, accountId),
        isNull(platformKeys.deletedAt),
        like(platformKeys.name, pattern),
      ),
    )
    .orderBy(asc(platformKeys.id))
    .all();
}

export function setPlatformKeyEnabled(
  db: Executor,
  input: { accountId: number; publicId: string; enabled: boolean },
): PlatformKey {
  const key = db
    .update(platformKeys)
    .set({ enabled: input.enabled })
    .where(ownLiveKey(input.accountId, input.publicId))
    .returning()
    .get();
  if (!key) throw new ApiProblem(404, "key_not_found", "密钥不存在");
  return key;
}

/** Deletes for good: the key leaves the list and its hash is erased, so it can never identify again. */
export function deletePlatformKey(
  db: Executor,
  clock: Clock,
  input: { accountId: number; publicId: string },
): void {
  const key = db
    .update(platformKeys)
    .set({ deletedAt: clock.now(), keyHash: null, enabled: false })
    .where(ownLiveKey(input.accountId, input.publicId))
    .returning({ id: platformKeys.id })
    .get();
  if (!key) throw new ApiProblem(404, "key_not_found", "密钥不存在");
}

export type PlatformKeyIdentity =
  | { status: "active" | "disabled"; accountId: number; key: PlatformKey }
  | { status: "invalid" };

/** Says whose key a plaintext is and whether it may be used. Unknown or deleted keys are invalid. */
export function identifyPlatformKey(
  db: Executor,
  secret: string,
): PlatformKeyIdentity {
  if (!secret.startsWith(SECRET_PREFIX)) return { status: "invalid" };
  const key = db
    .select()
    .from(platformKeys)
    .where(
      and(
        eq(platformKeys.keyHash, hashSecret(secret)),
        isNull(platformKeys.deletedAt),
      ),
    )
    .get();
  if (!key) return { status: "invalid" };
  return {
    status: key.enabled ? "active" : "disabled",
    accountId: key.accountId,
    key,
  };
}

export function toPlatformKeyView(key: PlatformKey) {
  return {
    id: key.publicId,
    name: key.name,
    mask: key.mask,
    status: key.enabled ? "enabled" : "disabled",
    createdAt: key.createdAt.toISOString(),
    // 切片 A applies no per-key limits. These say so instead of showing numbers nothing enforces.
    modelScope: "platform_default",
    rateLimit: "platform_default",
    expiresAt: null,
  };
}
