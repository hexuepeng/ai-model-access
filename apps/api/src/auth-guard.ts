import { and, asc, count, eq, gte, lt } from "drizzle-orm";
import type { Clock } from "./app";
import { writeTransaction, type Db } from "./db";
import { ApiProblem } from "./http";
import { authAttempts } from "./schema";

/** Failed logins remembered for one email. The next failure is then refused. */
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** Verification emails one client address may ask for per hour. */
export const VERIFICATION_CLIENT_LIMIT = 30;
/** Registration submissions one client address may make per hour. */
export const REGISTER_CLIENT_LIMIT = 20;
export const CLIENT_WINDOW_MS = 60 * 60 * 1000;

const LOGIN_MESSAGE = "尝试次数过多，请稍后再试";
const CLIENT_MESSAGE = "操作过于频繁，请稍后再试";

function retryAfterSeconds(
  now: number,
  oldest: number,
  windowMs: number,
): string {
  return String(Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)));
}

function windowStart(now: number, windowMs: number): Date {
  return new Date(now - windowMs);
}

/** Refuses login when this email already used its failures for the window. */
export function assertLoginAllowed(db: Db, clock: Clock, email: string): void {
  const now = clock.now().getTime();
  const rows = db
    .select({ createdAt: authAttempts.createdAt })
    .from(authAttempts)
    .where(
      and(
        eq(authAttempts.scope, "login"),
        eq(authAttempts.subject, email),
        gte(authAttempts.createdAt, windowStart(now, LOGIN_FAILURE_WINDOW_MS)),
      ),
    )
    .orderBy(asc(authAttempts.createdAt))
    .all();
  if (rows.length >= LOGIN_FAILURE_LIMIT) {
    throw new ApiProblem(429, "login_rate_limited", LOGIN_MESSAGE, {
      "retry-after": retryAfterSeconds(
        now,
        rows[0]!.createdAt.getTime(),
        LOGIN_FAILURE_WINDOW_MS,
      ),
    });
  }
}

/**
 * Records one failed login. When the failure reaches the limit, the caller
 * refuses this attempt as well.
 */
export function recordLoginFailure(
  db: Db,
  clock: Clock,
  email: string,
): { locked: boolean; retryAfter: string } {
  const now = clock.now().getTime();
  return writeTransaction(db, (tx) => {
    const start = windowStart(now, LOGIN_FAILURE_WINDOW_MS);
    tx.delete(authAttempts)
      .where(
        and(
          eq(authAttempts.scope, "login"),
          eq(authAttempts.subject, email),
          lt(authAttempts.createdAt, start),
        ),
      )
      .run();
    tx.insert(authAttempts)
      .values({
        scope: "login",
        subject: email,
        createdAt: new Date(now),
      })
      .run();
    const rows = tx
      .select({ createdAt: authAttempts.createdAt })
      .from(authAttempts)
      .where(
        and(
          eq(authAttempts.scope, "login"),
          eq(authAttempts.subject, email),
          gte(authAttempts.createdAt, start),
        ),
      )
      .orderBy(asc(authAttempts.createdAt))
      .all();
    return {
      locked: rows.length >= LOGIN_FAILURE_LIMIT,
      retryAfter: retryAfterSeconds(
        now,
        rows[0]!.createdAt.getTime(),
        LOGIN_FAILURE_WINDOW_MS,
      ),
    };
  });
}

/** Forgets failed logins after a successful password check. */
export function clearLoginFailures(db: Db, email: string): void {
  db.delete(authAttempts)
    .where(
      and(eq(authAttempts.scope, "login"), eq(authAttempts.subject, email)),
    )
    .run();
}

/**
 * Counts one verification or registration attempt for a client address and
 * refuses when the hourly budget is already spent.
 */
export function takeClientAttempt(
  db: Db,
  clock: Clock,
  scope: "verification" | "register",
  subject: string,
  limit: number,
): void {
  const now = clock.now().getTime();
  writeTransaction(db, (tx) => {
    const start = windowStart(now, CLIENT_WINDOW_MS);
    tx.delete(authAttempts)
      .where(
        and(
          eq(authAttempts.scope, scope),
          eq(authAttempts.subject, subject),
          lt(authAttempts.createdAt, start),
        ),
      )
      .run();
    const used = tx
      .select({ n: count() })
      .from(authAttempts)
      .where(
        and(
          eq(authAttempts.scope, scope),
          eq(authAttempts.subject, subject),
          gte(authAttempts.createdAt, start),
        ),
      )
      .get();
    if ((used?.n ?? 0) >= limit) {
      const oldest = tx
        .select({ createdAt: authAttempts.createdAt })
        .from(authAttempts)
        .where(
          and(
            eq(authAttempts.scope, scope),
            eq(authAttempts.subject, subject),
            gte(authAttempts.createdAt, start),
          ),
        )
        .orderBy(asc(authAttempts.createdAt))
        .limit(1)
        .get();
      throw new ApiProblem(429, "rate_limited", CLIENT_MESSAGE, {
        "retry-after": retryAfterSeconds(
          now,
          oldest?.createdAt.getTime() ?? now,
          CLIENT_WINDOW_MS,
        ),
      });
    }
    tx.insert(authAttempts)
      .values({ scope, subject, createdAt: new Date(now) })
      .run();
  });
}
