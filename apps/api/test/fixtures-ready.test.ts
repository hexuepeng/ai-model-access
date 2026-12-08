import { expect, test } from "vitest";
import { PRACTICE_COUPON } from "../src/coupons";
import { PRACTICE_REDEEMED_COUPON } from "../src/fixtures";
import { DEMO_EMAIL, EMPTY_EMAIL, json, startTestApp } from "./helpers";

test("loading the fixture twice is a no-op, and both accounts match the readiness table", async () => {
  const app = startTestApp();
  const { loadFixtures } = await import("../src/fixtures");
  const again = loadFixtures(app.database(), {
    password: "practice-password-1",
    clock: app.clock,
  });
  expect(again.created).toBe(false);
  expect(again.platformKeySecret).toBeUndefined();

  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const demoWallet = await json(await demo.get("/api/wallet"));
  expect(demoWallet.balance.amountE4).toBeGreaterThan(0);
  expect(demoWallet.available.amountE4).toBe(
    demoWallet.balance.amountE4 - demoWallet.hold.amountE4,
  );

  const orders = (await json(await demo.get("/api/topup-orders"))).orders.map(
    (order: { status: string }) => order.status,
  );
  expect(orders).toContain("succeeded");
  expect(orders).toContain("pending");

  const keys = (await json(await demo.get("/api/keys"))).keys;
  expect(keys.length).toBeGreaterThan(0);
  expect(keys[0].mask).toContain("********");
  expect(keys[0].secret).toBeUndefined();

  const calls = (await json(await demo.get("/api/calls"))).calls.filter(
    (call: { status: string }) => call.status === "succeeded",
  );
  expect(calls.length).toBeGreaterThan(0);
  expect(
    calls.some((call: { inputTokens: number }) => call.inputTokens > 0),
  ).toBe(true);

  const messages = await json(await demo.get("/api/messages"));
  expect(messages.unread).toBeGreaterThan(0);
  expect(
    messages.messages.some((message: { read: boolean }) => message.read),
  ).toBe(true);
  expect(
    messages.messages.some((message: { read: boolean }) => !message.read),
  ).toBe(true);

  const demoRedemptions = (await json(await demo.get("/api/coupons")))
    .redemptions as { code: string }[];
  expect(demoRedemptions.map((item) => item.code)).toEqual([
    PRACTICE_REDEEMED_COUPON.code,
  ]);
  expect(demoRedemptions.map((item) => item.code)).not.toContain(
    PRACTICE_COUPON.code,
  );
  expect(
    (await json(await demo.get("/api/invoice-applications"))).summary.available
      .amountE4,
  ).toBeGreaterThan(0);

  const emptyWallet = await json(await empty.get("/api/wallet"));
  expect(emptyWallet.balance).toEqual({ amountE4: 0, display: "0.00" });
  expect((await json(await empty.get("/api/keys"))).keys).toEqual([]);
  expect((await json(await empty.get("/api/messages"))).messages).toEqual([]);
  expect((await json(await empty.get("/api/coupons"))).redemptions).toEqual([]);
  expect(
    (await json(await empty.get("/api/invoice-applications"))).summary.available
      .amountE4,
  ).toBe(0);

  expect(PRACTICE_COUPON.code.startsWith("PRAC-")).toBe(true);
  expect(PRACTICE_COUPON.code.startsWith("WL")).toBe(false);
});
