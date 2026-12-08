import { expect, test } from "vitest";
import { createApp } from "../src/app";
import { readOutbox } from "../src/mailer";
import {
  DEMO_EMAIL,
  FIXTURE_PASSWORD,
  json,
  practiceCatalog,
  scriptedGateway,
  startTestApp,
  type TestApp,
} from "./helpers";

const NEW_EMAIL = "newcomer@practice.example";
const MINUTE = 60_000;

const sendCode = (app: TestApp, email: string, purpose: "register" | "reset") =>
  app.client().post("/api/auth/verification-codes", { email, purpose });

async function codeFor(
  app: TestApp,
  email: string,
  purpose: "register" | "reset",
) {
  expect((await sendCode(app, email, purpose)).status).toBe(200);
  return app.mailer.codeFor(email);
}

const register = (
  app: TestApp,
  body: Record<string, unknown>,
  client = app.client(),
) => client.post("/api/auth/register", body);
const reset = (app: TestApp, body: Record<string, unknown>) =>
  app.client().post("/api/auth/password-reset", body);

test("asking for a registration code mails a six-digit code and says how long it lasts", async () => {
  const app = startTestApp();

  const response = await sendCode(app, NEW_EMAIL, "register");

  expect(response.status).toBe(200);
  expect(await json(response)).toEqual({
    cooldownSeconds: 60,
    expiresInMinutes: 10,
  });
  expect(app.mailer.sent).toHaveLength(1);
  expect(app.mailer.sent[0]).toMatchObject({
    to: NEW_EMAIL,
    subject: "FDE-AI大模型平台验证码",
  });
  expect(app.mailer.sent[0]!.text).toMatch(/\b\d{6}\b/);
  expect(app.mailer.sent[0]!.text).toContain("10 分钟");
});

test("the server enforces a 60-second cooldown between codes for the same address", async () => {
  const app = startTestApp();
  await sendCode(app, NEW_EMAIL, "register");

  app.clock.advance(59_000);
  const tooSoon = await sendCode(app, NEW_EMAIL, "register");
  app.clock.advance(1_000);
  const afterCooldown = await sendCode(app, NEW_EMAIL, "register");

  expect(tooSoon.status).toBe(429);
  expect((await json(tooSoon)).error).toMatchObject({
    code: "verification_code_cooldown",
  });
  expect(tooSoon.headers.get("retry-after")).toBe("1");
  expect(afterCooldown.status).toBe(200);
  expect(app.mailer.sent).toHaveLength(2);
});

test("registering with the mailed code creates an empty account and logs it in", async () => {
  const app = startTestApp();
  const client = app.client();
  const code = await codeFor(app, NEW_EMAIL, "register");

  const response = await register(
    app,
    { email: NEW_EMAIL, password: "a-new-password", code },
    client,
  );

  expect(response.status).toBe(201);
  expect((await json(response)).account).toMatchObject({
    email: NEW_EMAIL,
    displayName: "newcomer",
    status: "active",
  });
  expect((await json(await client.get("/api/wallet"))).balance.display).toBe(
    "0.00",
  );
  expect((await json(await client.get("/api/keys"))).keys).toEqual([]);
  expect((await json(await client.get("/api/topup-orders"))).orders).toEqual(
    [],
  );
  expect((await app.client().login(NEW_EMAIL, "a-new-password")).status).toBe(
    200,
  );
});

test("a wrong, expired or already used code does not register anyone", async () => {
  const app = startTestApp();
  const code = await codeFor(app, NEW_EMAIL, "register");
  const wrong = code === "000000" ? "000001" : "000000";

  const withWrong = await register(app, {
    email: NEW_EMAIL,
    password: "a-new-password",
    code: wrong,
  });
  app.clock.advance(10 * MINUTE + 1);
  const expired = await register(app, {
    email: NEW_EMAIL,
    password: "a-new-password",
    code,
  });

  for (const response of [withWrong, expired]) {
    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe("invalid_verification_code");
  }
  expect((await app.client().login(NEW_EMAIL, "a-new-password")).status).toBe(
    401,
  );

  const fresh = await codeFor(app, NEW_EMAIL, "register");
  expect(
    (
      await register(app, {
        email: NEW_EMAIL,
        password: "a-new-password",
        code: fresh,
      })
    ).status,
  ).toBe(201);
});

test("after five wrong attempts the code is dead, even when the right one is finally entered", async () => {
  const app = startTestApp();
  const code = await codeFor(app, NEW_EMAIL, "register");
  const wrong = code === "000000" ? "000001" : "000000";

  for (let attempt = 0; attempt < 5; attempt += 1) {
    await register(app, {
      email: NEW_EMAIL,
      password: "a-new-password",
      code: wrong,
    });
  }
  const tooLate = await register(app, {
    email: NEW_EMAIL,
    password: "a-new-password",
    code,
  });

  expect(tooLate.status).toBe(400);
  expect((await json(tooLate)).error.code).toBe("invalid_verification_code");
});

test("an address that is already registered gets the same responses and cannot sign up", async () => {
  const app = startTestApp();

  const fresh = await sendCode(app, NEW_EMAIL, "register");
  const existing = await sendCode(app, DEMO_EMAIL, "register");

  expect(existing.status).toBe(fresh.status);
  expect(await json(existing)).toEqual(await json(fresh));
  const notice = app.mailer.sent.find((message) => message.to === DEMO_EMAIL);
  expect(notice?.text).toContain("已经注册");
  expect(notice?.text).not.toMatch(/\d/);
  app.clock.advance(1_000);
  expect((await sendCode(app, DEMO_EMAIL, "register")).status).toBe(429);

  const atForm = await register(app, {
    email: DEMO_EMAIL,
    password: "a-new-password",
    code: "123456",
  });
  const unknown = await register(app, {
    email: "nobody-else@practice.example",
    password: "a-new-password",
    code: "123456",
  });

  const atFormBody = await json(atForm);
  const unknownBody = await json(unknown);
  expect(atForm.status).toBe(unknown.status);
  expect(atFormBody).toEqual(unknownBody);
  expect(atFormBody.error.code).toBe("invalid_verification_code");
  expect((await app.client().login(DEMO_EMAIL, "a-new-password")).status).toBe(
    401,
  );
});

test.each([
  [
    "a password shorter than 8 characters",
    { email: NEW_EMAIL, password: "short", code: "123456" },
    "weak_password",
  ],
  [
    "something that is not an email address",
    { email: "not-an-email", password: "a-new-password", code: "123456" },
    "invalid_email",
  ],
])(
  "registration with %s is refused with a clear reason",
  async (_case, body, code) => {
    const response = await register(startTestApp(), body);

    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe(code);
  },
);

test("resetting the password with a mailed code makes the new password work, the old one fail, and ends open sessions", async () => {
  const app = startTestApp();
  const loggedIn = await app.loggedIn(DEMO_EMAIL);
  const code = await codeFor(app, DEMO_EMAIL, "reset");

  const response = await reset(app, {
    email: DEMO_EMAIL,
    code,
    newPassword: "a-reset-password",
  });
  const reuse = await reset(app, {
    email: DEMO_EMAIL,
    code,
    newPassword: "another-password",
  });

  expect(response.status).toBe(204);
  expect(
    (await app.client().login(DEMO_EMAIL, "a-reset-password")).status,
  ).toBe(200);
  expect((await app.client().login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(
    401,
  );
  expect((await loggedIn.get("/api/account")).status).toBe(401);
  expect(reuse.status).toBe(400);
  expect(
    (await app.client().login(DEMO_EMAIL, "another-password")).status,
  ).toBe(401);
});

test("a reset for an address nobody registered sends nothing and cannot succeed, without saying why", async () => {
  const app = startTestApp();

  const send = await sendCode(app, NEW_EMAIL, "reset");
  const attempt = await reset(app, {
    email: NEW_EMAIL,
    code: "123456",
    newPassword: "a-reset-password",
  });

  expect(send.status).toBe(200);
  expect(await json(send)).toEqual({
    cooldownSeconds: 60,
    expiresInMinutes: 10,
  });
  expect(app.mailer.sent).toEqual([]);
  const repeat = await sendCode(app, NEW_EMAIL, "reset");
  expect(repeat.status).toBe(429);
  expect(repeat.headers.get("retry-after")).toBe("60");
  expect(attempt.status).toBe(400);
  expect((await json(attempt)).error.code).toBe("invalid_verification_code");
});

test("a reset needs a new password of at least 8 characters", async () => {
  const app = startTestApp();
  const code = await codeFor(app, DEMO_EMAIL, "reset");

  const response = await reset(app, {
    email: DEMO_EMAIL,
    code,
    newPassword: "short",
  });

  expect(response.status).toBe(400);
  expect((await json(response)).error.code).toBe("weak_password");
  expect((await app.client().login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(
    200,
  );
});

test("with no mail service configured, messages go to the local outbox where an operator can read the code", async () => {
  const testApp = startTestApp();
  const database = testApp.database();
  const app = createApp({
    database,
    clock: testApp.clock,
    gateway: scriptedGateway(),
    catalog: practiceCatalog(),
  });

  const response = await app.request("/api/auth/verification-codes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: NEW_EMAIL, purpose: "register" }),
  });

  expect(response.status).toBe(200);
  const [message] = readOutbox(database.db, NEW_EMAIL);
  expect(message).toMatchObject({
    to: NEW_EMAIL,
    subject: "FDE-AI大模型平台验证码",
  });
  expect(message!.text).toMatch(/\b\d{6}\b/);
  expect(readOutbox(database.db, "someone-else@practice.example")).toEqual([]);
});
