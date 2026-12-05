import { expect, test } from "vitest";
import { findAccountByEmail } from "../src/accounts";
import { deliverMessage } from "../src/messages";
import { EMPTY_EMAIL, idempotencyKey, json, startTestApp } from "./helpers";

async function topUp(
  client: Awaited<ReturnType<ReturnType<typeof startTestApp>["loggedIn"]>>,
  amount: string,
) {
  const created = await json(
    await client.post("/api/topup-orders", { amount }, idempotencyKey()),
  );
  const confirmed = await client.post(
    `/api/topup-orders/${created.order.orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );
  expect(confirmed.status).toBe(200);
}

test("in-app notices follow the switch, and turning them off still credits the wallet", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  expect((await json(await client.get("/api/account/preferences"))).inApp).toBe(
    true,
  );

  await topUp(client, "10.00");
  const first = await json(await client.get("/api/messages"));
  expect(first.unread).toBe(1);
  expect(first.messages[0]).toMatchObject({
    title: "模拟充值已到账",
    category: "account_funds",
    read: false,
  });
  expect(first.messages[0].body).toBeUndefined();

  const saved = await json(
    await client.send("PUT", "/api/account/preferences", { inApp: false }),
  );
  expect(saved).toEqual({ inApp: false });
  const again = await app.loggedIn(EMPTY_EMAIL);
  expect((await json(await again.get("/api/account/preferences"))).inApp).toBe(
    false,
  );

  const before = (await json(await again.get("/api/wallet"))).balance.amountE4;
  await topUp(again, "20.00");
  expect((await json(await again.get("/api/wallet"))).balance.amountE4).toBe(
    before + 200_000,
  );
  expect((await json(await again.get("/api/messages"))).unread).toBe(1);

  deliverMessage(app.database().db, app.clock, {
    accountId: findAccountByEmail(app.database().db, EMPTY_EMAIL)!.id,
    category: "announcement",
    title: "不受开关影响",
    body: "系统公告仍然送达。",
  });
  const after = await json(await again.get("/api/messages"));
  expect(
    after.messages.map((message: { title: string }) => message.title),
  ).toContain("不受开关影响");
  expect(after.unread).toBe(2);
});
