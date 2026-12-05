import { expect, test } from "vitest";
import { findAccountByEmail } from "../src/accounts";
import { credit, reserve } from "../src/ledger";
import { DEMO_EMAIL, EMPTY_EMAIL, json, startTestApp } from "./helpers";

const ZERO = { amountE4: 0, display: "0.00" };

test("the wallet endpoint refuses callers without a session", async () => {
  const response = await startTestApp().client().get("/api/wallet");

  expect(response.status).toBe(401);
  expect((await json(response)).error.code).toBe("unauthenticated");
});

test("an account with no 流水 has an empty wallet: 余额, 预占 and 可用 are all 0.00 CNY", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const response = await client.get("/api/wallet");

  expect(response.status).toBe(200);
  expect(await json(response)).toEqual({
    currency: "CNY",
    balance: ZERO,
    hold: ZERO,
    available: ZERO,
  });
});

test("displayed 可用 equals displayed 余额 minus displayed 预占, while amount_e4 stays exact", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const { db } = app.database();
  const accountId = findAccountByEmail(db, EMPTY_EMAIL)!.id;
  // Rounded alone these are 983.44, 1.02 and 982.41; 983.44 − 1.02 is 982.42.
  credit(db, app.clock, {
    accountId,
    amountE4: 9_834_350,
    ref: { type: "topup_order", id: "SIM-display" },
  });
  reserve(db, app.clock, {
    accountId,
    callId: "call-display",
    amountE4: 10_249,
  });

  const wallet = await json(await client.get("/api/wallet"));

  expect(wallet.balance).toEqual({ amountE4: 9_834_350, display: "983.44" });
  expect(wallet.hold).toEqual({ amountE4: 10_249, display: "1.02" });
  expect(wallet.available).toEqual({ amountE4: 9_824_101, display: "982.42" });
});

test("the wallet reads the same after a restart", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(DEMO_EMAIL);
  const before = await json(await client.get("/api/wallet"));

  app.restart();

  const after = await client.get("/api/wallet");
  expect(after.status).toBe(200);
  expect(await json(after)).toEqual(before);
});
