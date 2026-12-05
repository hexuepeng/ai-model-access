import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { findAccountById, type Account } from "./accounts";
import type { Clock } from "./app";
import type { Db, Executor } from "./db";
import { sessions } from "./schema";

export const SESSION_COOKIE = "ama_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Only the hash is stored, so a leaked database cannot be replayed as cookies.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Starts a session and returns the opaque token to hand to the browser. */
export function startSession(db: Db, clock: Clock, accountId: number): string {
  const token = randomBytes(32).toString("base64url");
  const now = clock.now();
  db.insert(sessions)
    .values({
      tokenHash: hashToken(token),
      accountId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    })
    .run();
  return token;
}

export function findSessionAccount(
  db: Db,
  clock: Clock,
  token: string,
): Account | undefined {
  const session = db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .get();
  if (!session || session.expiresAt.getTime() <= clock.now().getTime())
    return undefined;
  return findAccountById(db, session.accountId);
}

export function endSession(db: Db, token: string): void {
  db.delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .run();
}

/** Ends every session of an account, so a changed password locks out whoever was logged in. */
export function endAllSessions(db: Executor, accountId: number): void {
  db.delete(sessions).where(eq(sessions.accountId, accountId)).run();
}
