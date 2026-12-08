import { expect, test } from "vitest";
import {
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_MS,
  REGISTER_CLIENT_LIMIT,
  VERIFICATION_CLIENT_LIMIT,
} from "../src/auth-guard";
import { API_SECURITY_HEADERS } from "../src/security";
import {
  ADMIN_EMAIL,
  DEMO_EMAIL,
  EMPTY_EMAIL,
  FIXTURE_PASSWORD,
  json,
  startTestApp,
} from "./helpers";

const LONG_PASSWORD = "a".repeat(129);

function expectSecurityHeaders(headers: Headers) {
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    expect(headers.get(name)).toBe(value);
  }
}

test("public and refused responses carry the security headers", async () => {
  const client = startTestApp().client();

  const health = await client.get("/healthz");
  const catalog = await client.get("/api/catalog");
  const anonymous = await client.get("/api/account");
  const missing = await client.get("/does-not-exist");
  const admin = await client.get("/api/admin/overview");

  expect(health.status).toBe(200);
  expect(await json(health)).toEqual({ status: "ok" });
  expect(catalog.status).toBe(200);
  const models = (await json(catalog)).models as { id: string }[];
  expect(models.map((model) => model.id)).toEqual([
    "ama-chat-standard",
    "ama-chat-lite",
  ]);
  expect(JSON.stringify(models)).not.toMatch(/apiKey|upstream|secret/i);
  expect(anonymous.status).toBe(401);
  expect(missing.status).toBe(404);
  expect(admin.status).toBe(401);
  expect((await json(admin)).error.code).toBe("unauthenticated");
  for (const response of [health, catalog, anonymous, missing, admin]) {
    expectSecurityHeaders(response.headers);
  }
});

function postFrom(
  app: ReturnType<typeof startTestApp>,
  peer: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.requestFrom(peer, path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("the session cookie is Secure only for https or a trusted proxy", async () => {
  const app = startTestApp();
  const plain = await app.client().login(DEMO_EMAIL);
  expect(plain.headers.get("set-cookie")).not.toContain("Secure");

  const spoofed = await postFrom(
    app,
    "198.51.100.8",
    "/api/auth/login",
    { email: EMPTY_EMAIL, password: FIXTURE_PASSWORD },
    { "x-forwarded-proto": "https" },
  );
  expect(spoofed.status).toBe(200);
  expect(spoofed.headers.get("set-cookie")).not.toContain("Secure");

  const appendedHttp = await postFrom(
    app,
    "127.0.0.1",
    "/api/auth/login",
    { email: EMPTY_EMAIL, password: FIXTURE_PASSWORD },
    { "x-forwarded-proto": "https, http" },
  );
  expect(appendedHttp.headers.get("set-cookie")).not.toContain("Secure");

  const forwarded = await postFrom(
    app,
    "127.0.0.1",
    "/api/auth/login",
    { email: ADMIN_EMAIL, password: FIXTURE_PASSWORD },
    { "x-forwarded-proto": "http, https" },
  );
  expect(forwarded.status).toBe(200);
  expect(forwarded.headers.get("set-cookie")).toContain("Secure");
  expect(forwarded.headers.get("set-cookie")).toContain("HttpOnly");

  const logout = await postFrom(
    app,
    "127.0.0.1",
    "/api/auth/logout",
    undefined,
    { "x-forwarded-proto": "https" },
  );
  expect(logout.status).toBe(204);
  expect(logout.headers.get("set-cookie") ?? "").toContain("Secure");

  const direct = await app.request("https://practice.example/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: ADMIN_EMAIL,
      password: FIXTURE_PASSWORD,
    }),
  });
  expect(direct.headers.get("set-cookie")).toContain("Secure");
  expectSecurityHeaders(direct.headers);
});

test("five failed logins are refused until the window passes, for an unknown address too", async () => {
  const app = startTestApp();
  const client = app.client();

  for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT - 1; attempt += 1) {
    expect((await client.login(DEMO_EMAIL, "not-the-password")).status).toBe(
      401,
    );
  }
  const blocked = await client.login(DEMO_EMAIL, "not-the-password");
  expect(blocked.status).toBe(429);
  expect((await json(blocked)).error.code).toBe("login_rate_limited");
  expect(blocked.headers.get("retry-after")).toBeTruthy();
  expectSecurityHeaders(blocked.headers);
  expect((await client.login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(429);

  app.clock.advance(LOGIN_FAILURE_WINDOW_MS);
  expect((await client.login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(429);
  app.clock.advance(1);
  expect((await client.login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(200);
  expect((await client.login(DEMO_EMAIL, "not-the-password")).status).toBe(401);

  const unknown = "nobody@practice.example";
  for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT - 1; attempt += 1) {
    expect((await app.client().login(unknown, "not-the-password")).status).toBe(
      401,
    );
  }
  const unknownBlocked = await app.client().login(unknown, "not-the-password");
  expect(unknownBlocked.status).toBe(429);
  expect((await json(unknownBlocked)).error.code).toBe("login_rate_limited");
});

test("an overlong password is refused without counting toward the login limit", async () => {
  const client = startTestApp().client();

  for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT; attempt += 1) {
    const response = await client.login(DEMO_EMAIL, LONG_PASSWORD);
    expect(response.status).toBe(401);
    expect((await json(response)).error.code).toBe("invalid_credentials");
  }
  expect((await client.login(DEMO_EMAIL, "not-the-password")).status).toBe(401);

  const registered = await client.post("/api/auth/register", {
    email: "long-password@practice.example",
    password: LONG_PASSWORD,
    code: "123456",
  });
  expect(registered.status).toBe(400);
  expect((await json(registered)).error.code).toBe("weak_password");
});

test("verification and registration are limited per client address behind a trusted proxy", async () => {
  const app = startTestApp();
  const send = (forwardedFor: string, email: string) =>
    postFrom(
      app,
      "127.0.0.1",
      "/api/auth/verification-codes",
      { email, purpose: "register" },
      { "x-forwarded-for": forwardedFor },
    );

  for (let attempt = 0; attempt < VERIFICATION_CLIENT_LIMIT; attempt += 1) {
    const response = await send(
      "203.0.113.9, 203.0.113.10",
      `code-${attempt}@practice.example`,
    );
    expect(response.status).toBe(200);
  }
  const blocked = await send("203.0.113.10", "code-extra@practice.example");
  expect(blocked.status).toBe(429);
  expect((await json(blocked)).error.code).toBe("rate_limited");
  expect(blocked.headers.get("retry-after")).toBeTruthy();
  const spared = await send(
    "203.0.113.99, 203.0.113.11",
    "code-other@practice.example",
  );
  expect(spared.status).toBe(200);

  const register = (email: string) =>
    postFrom(
      app,
      "127.0.0.1",
      "/api/auth/register",
      { email, password: "a-new-password", code: "123456" },
      { "x-forwarded-for": "203.0.113.10" },
    );
  for (let attempt = 0; attempt < REGISTER_CLIENT_LIMIT; attempt += 1) {
    expect((await register("limited@practice.example")).status).toBe(400);
  }
  const registerBlocked = await register("limited@practice.example");
  expect(registerBlocked.status).toBe(429);
  expect((await json(registerBlocked)).error.code).toBe("rate_limited");
});

test("a direct caller cannot choose a fresh rate-limit bucket with X-Forwarded-For", async () => {
  const app = startTestApp();
  const send = (peer: string, forwardedFor: string, email: string) =>
    postFrom(
      app,
      peer,
      "/api/auth/verification-codes",
      { email, purpose: "register" },
      { "x-forwarded-for": forwardedFor },
    );

  for (let attempt = 0; attempt < VERIFICATION_CLIENT_LIMIT; attempt += 1) {
    const response = await send(
      "198.51.100.20",
      String(attempt),
      `direct-${attempt}@practice.example`,
    );
    expect(response.status).toBe(200);
  }
  const stillSamePeer = await send(
    "198.51.100.20",
    "203.0.113.77",
    "direct-extra@practice.example",
  );
  expect(stillSamePeer.status).toBe(429);
  const otherPeer = await send(
    "198.51.100.21",
    "203.0.113.77",
    "direct-other@practice.example",
  );
  expect(otherPeer.status).toBe(200);
});
