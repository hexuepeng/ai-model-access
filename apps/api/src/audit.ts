import type { Clock } from "./app";
import type { Executor } from "./db";
import { auditEvents, errorLogs } from "./schema";

const SECRET_KEY = /secret|password|token|apikey|api_key|authorization/i;

function safeSummary(summary: string): string {
  return summary.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Appends one audit row. Callers must not put secrets, passwords, or key material in `summary`. */
export function recordAudit(
  db: Executor,
  clock: Clock,
  input: {
    actorAccountId: number | null;
    action: string;
    targetType: string;
    targetId: string;
    summary: string;
  },
): void {
  if (SECRET_KEY.test(input.summary)) {
    throw new Error("audit summary must not carry credential material");
  }
  db.insert(auditEvents)
    .values({
      createdAt: clock.now(),
      actorAccountId: input.actorAccountId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      summary: safeSummary(input.summary),
    })
    .run();
}

/** A call, gateway, or adapter failure an operator can read. `message` is our wording, never an upstream body. */
export function recordError(
  db: Executor,
  clock: Clock,
  input: {
    source: string;
    code: string;
    message: string;
    callPublicId?: string | null;
    accountId?: number | null;
    httpStatus?: number | null;
  },
): void {
  db.insert(errorLogs)
    .values({
      createdAt: clock.now(),
      source: input.source,
      code: input.code,
      message: safeSummary(input.message),
      callPublicId: input.callPublicId ?? null,
      accountId: input.accountId ?? null,
      httpStatus: input.httpStatus ?? null,
    })
    .run();
}
