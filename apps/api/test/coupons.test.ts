import { expect, test } from "vitest";
import { findAccountByEmail } from "../src/accounts";
import { PRACTICE_COUPON, createCoupon } from "../src/coupons";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  startTestApp,
  type TestClient,
} from "./helpers";

const HOUR = 60 * 60 * 1000;

function redeem(client: TestClient, code: string, key = idempotencyKey()) {
  return client.post("/api/coupons/redeem", { code }, key);
}

test("the fixture publishes one unredeemed PRAC- code, and redeeming it shows the discount", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  expect((await json(await client.get("/api/coupons"))).redemptions).toEqual(
    [],
  );
  const response = await redeem(client, "prac-2026-demo90");

  expect(response.status).toBe(200);
  const { redemption } = await json(response);
  expect(redemption).toMatchObject({
    code: PRACTICE_COUPON.code,
    name: "练习九折",
    summary: "全部模型 9 折",
    rates: [{ modelId: null, payBps: 9000 }],
  });
  expect((await json(await client.get("/api/coupons"))).redemptions).toEqual([
    redemption,
  ]);
  expect(
    (await json(await client.get("/api/coupons/discounts"))).discounts,
  ).toEqual([redemption]);
});

test("a code can be redeemed once in total", async () => {
  const app = startTestApp();
  const first = await app.loggedIn(EMPTY_EMAIL);
  const second = await app.loggedIn(DEMO_EMAIL);
  expect((await redeem(first, PRACTICE_COUPON.code)).status).toBe(200);

  const again = await redeem(second, PRACTICE_COUPON.code);

  expect(again.status).toBe(400);
  expect((await json(again)).error).toMatchObject({
    code: "coupon_invalid",
    message: "兑换码已被兑换",
  });
  expect(
    (await json(await second.get("/api/coupons"))).redemptions.map(
      (item: { code: string }) => item.code,
    ),
  ).not.toContain(PRACTICE_COUPON.code);
});

test("an unknown code and an expired code are refused", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  createCoupon(app.database().db, {
    code: "PRAC-OLD",
    name: "过期券",
    expiresAt: new Date(app.clock.now().getTime() - 1000),
    rates: [{ modelId: null, payBps: 8000 }],
  });

  const unknown = await redeem(client, "PRAC-NOPE");
  const expired = await redeem(client, "PRAC-OLD");

  expect((await json(unknown)).error.message).toBe("兑换码无效");
  expect((await json(expired)).error.message).toBe("兑换码已过期");
});

test("a coupon can price models differently", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  createCoupon(app.database().db, {
    code: "PRAC-VIP",
    name: "练习 VIP",
    expiresAt: new Date(app.clock.now().getTime() + 86_400_000),
    rates: [
      { modelId: "ama-chat-standard", payBps: 8500 },
      { modelId: "ama-chat-lite", payBps: 7000 },
    ],
  });

  const { redemption } = await json(await redeem(client, "PRAC-VIP"));

  expect(redemption.summary).toBe(
    "ama-chat-lite 7 折，ama-chat-standard 8.5 折",
  );
  expect(redemption.rates).toEqual([
    { modelId: "ama-chat-lite", payBps: 7000 },
    { modelId: "ama-chat-standard", payBps: 8500 },
  ]);
});

test("three failures lock redemption for three hours, and three locks within a day ban it for 30 days", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  for (let attempt = 0; attempt < 3; attempt += 1)
    await redeem(client, "PRAC-NOPE");
  const locked = await redeem(client, PRACTICE_COUPON.code);
  expect(locked.status).toBe(423);
  expect((await json(locked)).error.message).toContain("兑换已锁定");
  expect((await json(await client.get("/api/coupons"))).redemptions).toEqual(
    [],
  );

  app.clock.advance(3 * HOUR);
  expect((await redeem(client, PRACTICE_COUPON.code)).status).toBe(200);

  const { clearCouponGuard } = await import("../src/coupons");
  clearCouponGuard(
    app.database().db,
    findAccountByEmail(app.database().db, EMPTY_EMAIL)!.id,
  );

  for (let round = 0; round < 2; round += 1) {
    for (let attempt = 0; attempt < 3; attempt += 1)
      await redeem(client, "PRAC-NOPE");
    app.clock.advance(3 * HOUR);
  }
  for (let attempt = 0; attempt < 3; attempt += 1)
    await redeem(client, "PRAC-NOPE");
  const banned = await redeem(client, "PRAC-FRESH");
  expect(banned.status).toBe(403);
  expect((await json(banned)).error.message).toContain("兑换已封禁");
  app.clock.advance(29 * 24 * HOUR);
  const stillBanned = await app.loggedIn(EMPTY_EMAIL);
  expect((await redeem(stillBanned, "PRAC-FRESH")).status).toBe(403);
  app.clock.advance(24 * HOUR);
  const later = await app.loggedIn(EMPTY_EMAIL);
  expect((await redeem(later, "PRAC-FRESH")).status).toBe(400);
});

test("replaying one Idempotency-Key does not redeem twice and does not count a second failure", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const key = idempotencyKey("coupon-1");

  const first = await redeem(client, "PRAC-NOPE", key);
  const replay = await redeem(client, "PRAC-NOPE", key);
  const second = await redeem(client, "PRAC-NOPE");

  expect(replay.status).toBe(first.status);
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  expect(await json(replay)).toEqual(await json(first));
  expect(second.status).toBe(400);
  expect((await redeem(client, PRACTICE_COUPON.code)).status).toBe(200);
});
