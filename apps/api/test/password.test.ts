import { expect, test } from "vitest";
import { DEMO_EMAIL, FIXTURE_PASSWORD, json, startTestApp } from "./helpers";

test("a wrong current password changes nothing, and the right one ends every session", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);
  const other = await app.loggedIn(DEMO_EMAIL);
  const next = "a-new-practice-password";

  const wrong = await client.post("/api/account/password", {
    currentPassword: "not-the-password",
    newPassword: next,
  });
  expect(wrong.status).toBe(400);
  expect((await json(wrong)).error).toMatchObject({
    code: "invalid_password",
    message: "当前密码不正确",
  });
  expect((await client.get("/api/account")).status).toBe(200);
  expect((await client.login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(200);

  const weak = await client.post("/api/account/password", {
    currentPassword: FIXTURE_PASSWORD,
    newPassword: "short",
  });
  expect(weak.status).toBe(400);
  expect((await json(weak)).error.code).toBe("weak_password");

  const changed = await client.post("/api/account/password", {
    currentPassword: FIXTURE_PASSWORD,
    newPassword: next,
  });
  expect(changed.status).toBe(200);
  expect(await json(changed)).toEqual({ message: "密码已修改，请重新登录" });
  expect((await client.get("/api/account")).status).toBe(401);
  expect((await other.get("/api/account")).status).toBe(401);
  expect((await client.login(DEMO_EMAIL, FIXTURE_PASSWORD)).status).toBe(401);
  expect((await client.login(DEMO_EMAIL, next)).status).toBe(200);
});
