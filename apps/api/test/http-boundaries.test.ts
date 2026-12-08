import { expect, test } from "vitest";
import { DEMO_EMAIL, FIXTURE_PASSWORD, json, startTestApp } from "./helpers";

test("browser account writes are same-origin and a rejected write does not end a session", async () => {
  const app = startTestApp();
  const client = app.client();
  expect(
    (
      await client.post(
        "/api/auth/login",
        { email: DEMO_EMAIL, password: FIXTURE_PASSWORD },
        { "sec-fetch-site": "same-origin" },
      )
    ).status,
  ).toBe(200);
  for (const site of ["cross-site", "same-site"]) {
    const denied = await client.post("/api/auth/logout", undefined, {
      "sec-fetch-site": site,
    });
    expect(denied.status).toBe(403);
    expect((await json(denied)).error.code).toBe("cross_origin_write");
    expect((await client.get("/api/account")).status).toBe(200);
  }
  expect((await client.post("/api/auth/logout")).status).toBe(204);
  expect((await client.get("/api/account")).status).toBe(401);
});

test.each([
  ["/api/auth/login", 256 * 1024, undefined],
  ["/v1/chat/completions", 2 * 1024 * 1024, "invalid_request_error"],
] as const)("bounds request bodies at %s", async (path, limit, type) => {
  const app = startTestApp({ fixtures: false });
  const client = app.client();
  const response = await client.post(path, { text: "a".repeat(limit) });
  expect(response.status).toBe(413);
  const { error } = await json(response);
  expect(error.code).toBe("payload_too_large");
  if (type) expect(error.type).toBe(type);
});
