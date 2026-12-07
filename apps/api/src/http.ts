import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Account } from "./accounts";
import type { AppDeps } from "./app";
import { SESSION_COOKIE, findSessionAccount } from "./sessions";

export type AppEnv = { Variables: { account: Account } };

/** A refusal with a definite HTTP answer. Thrown from business code; it also rolls back the transaction it leaves. */
export class ApiProblem extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    /** Extra response headers, such as Retry-After. */
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiProblem";
  }
}

export function apiError(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message } }, status);
}

/** Parses a JSON object body; anything else comes back as an empty object for validation to reject. */
export async function readJsonObject(
  c: Context,
): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return body !== null && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/** Lets the request through only with a live session, and exposes its 开发者账户 as `account`. */
export function requireSession({ database, clock }: Required<AppDeps>) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const account = token
      ? findSessionAccount(database.db, clock, token)
      : undefined;
    if (!account) return apiError(c, 401, "unauthenticated", "请先登录");
    if (account.governanceStatus === "suspended") {
      return apiError(c, 403, "account_suspended", "账户已停用，请联系运营");
    }
    c.set("account", account);
    await next();
  });
}

export function toAccountView(account: Account) {
  const { uid, email, displayName, governanceStatus, role } = account;
  return { uid, email, displayName, status: governanceStatus, role };
}
