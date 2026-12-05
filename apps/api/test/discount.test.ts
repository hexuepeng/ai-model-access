import { priceTokens } from "@ama/money";
import { expect, test } from "vitest";
import { createCoupon } from "../src/coupons";
import { PRACTICE_COUPON } from "../src/coupons";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  developerWithKey,
  idempotencyKey,
  json,
  scriptedGateway,
  startTestApp,
} from "./helpers";

const usage = { inputTokens: 1_000_000, outputTokens: 0 };

async function pricedCall(
  app: ReturnType<typeof startTestApp>,
  gateway: ReturnType<typeof scriptedGateway>,
  model: string,
) {
  const dev = await developerWithKey(app, "100");
  gateway.replyWith({
    prompt_tokens: usage.inputTokens,
    completion_tokens: usage.outputTokens,
  });
  const response = await dev.chat({
    model,
    messages: [{ role: "user", content: "你好" }],
  });
  expect(response.status).toBe(200);
  const call = (await dev.calls()).at(-1);
  const settled = (
    await json(await dev.client.get("/api/ledger/entries"))
  ).entries.filter((entry: { action: string }) => entry.action === "settle");
  return { dev, call, settled: settled.at(-1) };
}

test("settlement uses the single best discount, and the ledger records that charge", async () => {
  const gateway = scriptedGateway();
  const app = startTestApp({ gateway });
  const before = await pricedCall(app, gateway, "ama-chat-lite");
  expect(before.call.discount).toBeNull();
  const list = priceTokens({
    ...usage,
    inputPerMillionE4: before.call.listPrice.input.amountE4,
    outputPerMillionE4: before.call.listPrice.output.amountE4,
  });
  expect(before.call.charge.amountE4).toBe(list);
  expect(before.settled.amount.amountE4).toBe(list);

  const dev = before.dev;
  expect(
    (
      await dev.client.post(
        "/api/coupons/redeem",
        { code: PRACTICE_COUPON.code },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);
  createCoupon(app.database().db, {
    code: "PRAC-LITE70",
    name: "轻量七折",
    expiresAt: new Date(app.clock.now().getTime() + 86_400_000),
    rates: [{ modelId: "ama-chat-lite", payBps: 7000 }],
  });
  expect(
    (
      await dev.client.post(
        "/api/coupons/redeem",
        { code: "PRAC-LITE70" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);

  gateway.replyWith({ prompt_tokens: usage.inputTokens, completion_tokens: 0 });
  expect(
    (
      await dev.chat({
        model: "ama-chat-lite",
        messages: [{ role: "user", content: "你好" }],
      })
    ).status,
  ).toBe(200);
  const lite = (await dev.calls()).at(-1);
  const litePrice = priceTokens({
    ...usage,
    inputPerMillionE4: lite.listPrice.input.amountE4,
    outputPerMillionE4: lite.listPrice.output.amountE4,
    payBps: 7000,
  });
  expect(lite.charge.amountE4).toBe(litePrice);
  expect(lite.charge.amountE4).toBeLessThan(list);
  expect(lite.discount).toBe("7 折（PRAC-LITE70）");
  const settles = (
    await json(await dev.client.get("/api/ledger/entries"))
  ).entries.filter((entry: { action: string }) => entry.action === "settle");
  expect(settles.at(-1).amount.amountE4).toBe(litePrice);

  gateway.replyWith({ prompt_tokens: usage.inputTokens, completion_tokens: 0 });
  expect(
    (
      await dev.chat({
        model: "ama-chat-standard",
        messages: [{ role: "user", content: "你好" }],
      })
    ).status,
  ).toBe(200);
  const standard = (await dev.calls()).at(-1);
  expect(standard.discount).toBe("9 折（PRAC-2026-DEMO90）");

  const models = (await json(await dev.client.get("/api/models"))).models;
  expect(
    models.find((model: { id: string }) => model.id === "ama-chat-lite")
      .discount,
  ).toMatchObject({
    payBps: 7000,
    code: "PRAC-LITE70",
  });
  expect(
    models.find((model: { id: string }) => model.id === "ama-chat-standard")
      .discount,
  ).toMatchObject({
    payBps: 9000,
    code: PRACTICE_COUPON.code,
  });
});

test("a call after the coupon expires is charged at the catalog price", async () => {
  const gateway = scriptedGateway();
  const app = startTestApp({ gateway });
  const dev = await developerWithKey(app, "100");
  createCoupon(app.database().db, {
    code: "PRAC-SOON",
    name: "即将过期",
    expiresAt: new Date(app.clock.now().getTime() + 60 * 60 * 1000),
    rates: [{ modelId: null, payBps: 8000 }],
  });
  await dev.client.post(
    "/api/coupons/redeem",
    { code: "PRAC-SOON" },
    idempotencyKey(),
  );
  gateway.replyWith({ prompt_tokens: usage.inputTokens, completion_tokens: 0 });
  await dev.chat({
    model: "ama-chat-lite",
    messages: [{ role: "user", content: "你好" }],
  });
  expect((await dev.calls()).at(-1).discount).toBe("8 折（PRAC-SOON）");

  app.clock.advance(2 * 60 * 60 * 1000);
  gateway.replyWith({ prompt_tokens: usage.inputTokens, completion_tokens: 0 });
  await dev.chat({
    model: "ama-chat-lite",
    messages: [{ role: "user", content: "你好" }],
  });
  const later = (await dev.calls()).at(-1);
  expect(later.discount).toBeNull();
  expect(later.charge.amountE4).toBe(
    priceTokens({
      ...usage,
      inputPerMillionE4: later.listPrice.input.amountE4,
      outputPerMillionE4: later.listPrice.output.amountE4,
    }),
  );
  expect(
    (await json(await dev.client.get("/api/models"))).models.every(
      (model: { discount: unknown }) => model.discount === null,
    ),
  ).toBe(true);
});

test("an account with no coupon is unchanged, and does not see another account's discount", async () => {
  const gateway = scriptedGateway();
  const app = startTestApp({ gateway });
  const demo = await app.loggedIn(DEMO_EMAIL);
  await demo.post(
    "/api/coupons/redeem",
    { code: PRACTICE_COUPON.code },
    idempotencyKey(),
  );
  const other = await app.loggedIn(EMPTY_EMAIL);
  const models = (await json(await other.get("/api/models"))).models;
  expect(
    models.every((model: { discount: unknown }) => model.discount === null),
  ).toBe(true);
});
