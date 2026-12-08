import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  authenticate,
  createAccount,
  findAccountByEmail,
  parseEmail,
  setPassword,
} from "../accounts";
import type { AppDeps } from "../app";
import {
  REGISTER_CLIENT_LIMIT,
  VERIFICATION_CLIENT_LIMIT,
  assertLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
  takeClientAttempt,
} from "../auth-guard";
import { writeTransaction } from "../db";
import {
  ApiProblem,
  apiError,
  readJsonObject,
  toAccountView,
  type AppEnv,
} from "../http";
import { requestClientKey, requestIsHttps } from "../security";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  endAllSessions,
  endSession,
  startSession,
} from "../sessions";
import {
  CODE_COOLDOWN_SECONDS,
  CODE_TTL_MINUTES,
  consumeVerificationCode,
  invalidVerificationCode,
  sendVerificationCode,
} from "../verification";

function requireEmail(input: unknown): string {
  const email = parseEmail(input);
  if (!email)
    throw new ApiProblem(400, "invalid_email", "请填写有效的邮箱地址");
  return email;
}

function requirePassword(input: unknown): string {
  if (typeof input !== "string" || input.length < MIN_PASSWORD_LENGTH) {
    throw new ApiProblem(
      400,
      "weak_password",
      `密码至少 ${MIN_PASSWORD_LENGTH} 个字符`,
    );
  }
  if (input.length > MAX_PASSWORD_LENGTH) {
    throw new ApiProblem(
      400,
      "weak_password",
      `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符`,
    );
  }
  return input;
}

function sessionCookieOptions(c: Context, forceSecureSessionCookie: boolean) {
  return {
    httpOnly: true as const,
    sameSite: "Lax" as const,
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
    secure: forceSecureSessionCookie || requestIsHttps(c),
  };
}

export function authRoutes({
  database,
  clock,
  mailer,
  services,
  forceSecureSessionCookie,
}: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { db } = database;

  const logIn = (c: Context, accountId: number) =>
    setCookie(
      c,
      SESSION_COOKIE,
      startSession(db, clock, accountId),
      sessionCookieOptions(c, forceSecureSessionCookie),
    );

  routes.post("/login", async (c) => {
    const { email, password } = await readJsonObject(c);
    if (typeof email !== "string" || typeof password !== "string") {
      return apiError(c, 400, "invalid_request", "请填写邮箱和密码");
    }
    const subject = email.trim().toLowerCase().slice(0, 254);
    assertLoginAllowed(db, clock, subject);
    if (email.length > 254 || password.length > MAX_PASSWORD_LENGTH) {
      return apiError(c, 401, "invalid_credentials", "邮箱或密码不正确");
    }
    const account = authenticate(db, email, password);
    if (!account) {
      const failure = recordLoginFailure(db, clock, subject);
      if (failure.locked) {
        throw new ApiProblem(
          429,
          "login_rate_limited",
          "尝试次数过多，请稍后再试",
          { "retry-after": failure.retryAfter },
        );
      }
      return apiError(c, 401, "invalid_credentials", "邮箱或密码不正确");
    }
    clearLoginFailures(db, subject);
    if (account.governanceStatus === "suspended") {
      return apiError(c, 403, "account_suspended", "账户已停用，请联系运营");
    }
    logIn(c, account.id);
    return c.json({ account: toAccountView(account) });
  });

  routes.post("/logout", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) endSession(db, token);
    deleteCookie(c, SESSION_COOKIE, {
      path: "/",
      secure: forceSecureSessionCookie || requestIsHttps(c),
    });
    return c.body(null, 204);
  });

  routes.post("/wechat/start", (c) => {
    const result = services.wechatLogin.start();
    return c.json(result);
  });

  routes.post("/verification-codes", async (c) => {
    const body = await readJsonObject(c);
    const email = requireEmail(body.email);
    if (body.purpose !== "register" && body.purpose !== "reset") {
      throw new ApiProblem(
        400,
        "invalid_request",
        "purpose 必须是 register 或 reset",
      );
    }
    takeClientAttempt(
      db,
      clock,
      "verification",
      requestClientKey(c),
      VERIFICATION_CLIENT_LIMIT,
    );
    await sendVerificationCode(db, clock, mailer, {
      email,
      purpose: body.purpose,
    });
    return c.json({
      cooldownSeconds: CODE_COOLDOWN_SECONDS,
      expiresInMinutes: CODE_TTL_MINUTES,
    });
  });

  routes.post("/register", async (c) => {
    const body = await readJsonObject(c);
    const email = requireEmail(body.email);
    const password = requirePassword(body.password);
    takeClientAttempt(
      db,
      clock,
      "register",
      requestClientKey(c),
      REGISTER_CLIENT_LIMIT,
    );
    // Same refusal as a wrong code, so the response does not reveal the address.
    if (findAccountByEmail(db, email)) throw invalidVerificationCode();
    consumeVerificationCode(db, clock, {
      email,
      purpose: "register",
      code: body.code,
    });
    const account = createAccount(db, clock, {
      email,
      password,
      displayName: email.split("@")[0]!.slice(0, 24),
    });
    logIn(c, account.id);
    return c.json({ account: toAccountView(account) }, 201);
  });

  routes.post("/password-reset", async (c) => {
    const body = await readJsonObject(c);
    const email = requireEmail(body.email);
    const newPassword = requirePassword(body.newPassword);
    // An unknown address has no code to consume, so it fails exactly like a wrong code.
    consumeVerificationCode(db, clock, {
      email,
      purpose: "reset",
      code: body.code,
    });
    const account = findAccountByEmail(db, email)!;
    writeTransaction(db, (tx) => {
      setPassword(tx, account.id, newPassword);
      endAllSessions(tx, account.id);
    });
    return c.body(null, 204);
  });

  return routes;
}
