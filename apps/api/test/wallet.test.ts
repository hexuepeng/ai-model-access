import { expect, test } from "vitest";
import { DEMO_EMAIL, EMPTY_EMAIL, json, startTestApp } from "./helpers";

const ZERO = { amountE4: 0, display: "0.00" };

test("the wallet endpoint refuses callers without a session", async () => {
  const response = await startTestApp().client().get("/api/wallet");

  expect(response.status).toBe(401);
  expect((await json(response)).error.code).toBe("unauthenticated");
});

test.each([DEMO_EMAIL, EMPTY_EMAIL])(
  "%s has an empty wallet: 余额, 预占 and 可用 are all 0.00 CNY",
  async (email) => {
    const client = await startTestApp().loggedIn(email);

    const response = await client.get("/api/wallet");

    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      currency: "CNY",
      balance: ZERO,
      hold: ZERO,
      available: ZERO,
    });
  },
);

test("the wallet reads the same after a restart", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);
  const before = await json(await client.get("/api/wallet"));

  app.restart();

  const after = await client.get("/api/wallet");
  expect(after.status).toBe(200);
  expect(await json(after)).toEqual(before);
});
