import { expect, test } from "vitest";
import { DEMO_EMAIL, EMPTY_EMAIL, startTestApp } from "./helpers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

test("a practice account logs in with the right password and gets a session", async () => {
  const client = startTestApp().client();

  const login = await client.login(DEMO_EMAIL);

  expect(login.status).toBe(200);
  const { account } = await login.json();
  expect(account).toMatchObject({
    email: DEMO_EMAIL,
    displayName: "练习开发者",
    status: "active",
  });
  expect(account.uid).toMatch(UUID);
  const setCookie = login.headers.get("set-cookie") ?? "";
  expect(setCookie).toMatch(/^ama_session=[^;]+;/);
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Lax");

  const current = await client.get("/api/account");
  expect(current.status).toBe(200);
  expect(await current.json()).toEqual(account);
});

test.each([
  ["a wrong password", DEMO_EMAIL, "not-the-password"],
  ["an unknown email", "nobody@practice.example", "practice-password-1"],
])("%s is refused and creates no session", async (_case, email, password) => {
  const client = startTestApp().client();

  const login = await client.login(email, password);

  expect(login.status).toBe(401);
  expect(await login.json()).toEqual({
    error: { code: "invalid_credentials", message: "邮箱或密码不正确" },
  });
  expect(login.headers.get("set-cookie")).toBeNull();
  expect((await client.get("/api/account")).status).toBe(401);
});

test("a malformed login request is rejected", async () => {
  const client = startTestApp().client();

  const response = await client.post("/api/auth/login", { email: DEMO_EMAIL });

  expect(response.status).toBe(400);
  expect((await response.json()).error.code).toBe("invalid_request");
});

test("the account endpoint refuses callers without a valid session", async () => {
  const client = startTestApp().client();

  const anonymous = await client.get("/api/account");
  expect(anonymous.status).toBe(401);
  expect((await anonymous.json()).error.code).toBe("unauthenticated");

  client.cookie = "ama_session=forged-token";
  expect((await client.get("/api/account")).status).toBe(401);
});

test("logging out ends the session", async () => {
  const client = await startTestApp().loggedIn(DEMO_EMAIL);
  const sessionCookie = client.cookie;

  const logout = await client.post("/api/auth/logout");

  expect(logout.status).toBe(204);
  client.cookie = sessionCookie;
  expect((await client.get("/api/account")).status).toBe(401);
});

test("each caller sees only their own account", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const demoAccount = await (await demo.get("/api/account")).json();
  const emptyAccount = await (await empty.get("/api/account")).json();

  expect(demoAccount.email).toBe(DEMO_EMAIL);
  expect(emptyAccount).toMatchObject({
    email: EMPTY_EMAIL,
    displayName: "空态开发者",
  });
  expect(emptyAccount.uid).not.toBe(demoAccount.uid);
});

test("a session expires after seven days", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);

  app.clock.advance(SEVEN_DAYS - 1);
  expect((await client.get("/api/account")).status).toBe(200);

  app.clock.advance(2);
  expect((await client.get("/api/account")).status).toBe(401);
});

test("accounts and sessions survive a restart", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);
  const before = await (await client.get("/api/account")).json();

  app.restart();

  const after = await client.get("/api/account");
  expect(after.status).toBe(200);
  expect(await after.json()).toEqual(before);
  expect((await app.client().login(EMPTY_EMAIL)).status).toBe(200);
});

test("the health endpoint reports the running version", async () => {
  const response = await startTestApp().client().get("/healthz");

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.status).toBe("ok");
  expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
});
