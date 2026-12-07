import { expect, test } from "vitest";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  startTestApp,
  type TestClient,
} from "./helpers";

const money = (amountE4: number, display: string) => ({ amountE4, display });

async function createOrder(client: TestClient, amount: string) {
  const response = await client.post(
    "/api/topup-orders",
    { amount },
    idempotencyKey(),
  );
  expect(response.status).toBe(201);
  return (await json(response)).order;
}

async function topUp(client: TestClient, amount: string) {
  const order = await createOrder(client, amount);
  const response = await client.post(
    `/api/topup-orders/${order.orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );
  expect(response.status).toBe(200);
  return (await json(response)).order;
}

const wallet = async (client: TestClient) =>
  json(await client.get("/api/wallet"));
const entries = async (client: TestClient) =>
  (await json(await client.get("/api/ledger/entries"))).entries;
const orders = async (client: TestClient) =>
  (await json(await client.get("/api/topup-orders"))).orders;

test("creating a 充值单 records the yuan amount as amount_e4 and leaves it 待支付", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);

  const order = await createOrder(client, "100.50");

  expect(order.orderNo).toMatch(/^SIM[0-9A-Z]+$/);
  expect(order).toMatchObject({
    amount: money(1_005_000, "100.50"),
    status: "pending",
    createdAt: "2026-12-05T00:00:00.000Z",
    paidAt: null,
  });
  expect(await orders(client)).toEqual([order]);
  expect((await wallet(client)).balance).toEqual(money(0, "0.00"));
  expect(await entries(client)).toEqual([]);
});

test("an amount with more than four decimals is rounded to the nearest amount_e4", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const order = await createOrder(client, "0.12345");

  expect(order.amount.amountE4).toBe(1235);
});

test.each([["0"], ["-5"], ["abc"], [""], [100], [null], ["1000000.01"]])(
  "the amount %j is refused and no 充值单 is stored",
  async (amount) => {
    const client = await startTestApp().loggedIn(EMPTY_EMAIL);

    const response = await client.post(
      "/api/topup-orders",
      { amount },
      idempotencyKey(),
    );

    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe("invalid_amount");
    expect(await orders(client)).toEqual([]);
  },
);

test("confirming the simulated payment appends one 入账 and raises 余额 and 可用", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const pending = await createOrder(client, "100.50");
  app.clock.advance(60_000);

  const response = await client.post(
    `/api/topup-orders/${pending.orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );

  expect(response.status).toBe(200);
  const body = await json(response);
  expect(body.order).toMatchObject({
    orderNo: pending.orderNo,
    status: "succeeded",
    paidAt: "2026-12-05T00:01:00.000Z",
  });
  expect(await wallet(client)).toEqual({
    currency: "CNY",
    balance: money(1_005_000, "100.50"),
    hold: money(0, "0.00"),
    available: money(1_005_000, "100.50"),
  });
  expect(body.wallet).toEqual(await wallet(client));
  expect(await entries(client)).toEqual([
    {
      id: expect.any(Number),
      action: "credit",
      amount: money(1_005_000, "100.50"),
      balanceBefore: money(0, "0.00"),
      balanceAfter: money(1_005_000, "100.50"),
      holdBefore: money(0, "0.00"),
      holdAfter: money(0, "0.00"),
      ref: { type: "topup_order", id: pending.orderNo },
      createdAt: "2026-12-05T00:01:00.000Z",
    },
  ]);
});

test("replaying the 流水 from zero gives the wallet the API reports", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  for (const amount of ["100", "0.0001", "2500.75"])
    await topUp(client, amount);

  const journal = await entries(client);
  const replayed = journal.reduce(
    (
      balance: number,
      entry: { action: string; amount: { amountE4: number } },
    ) =>
      entry.action === "credit" ? balance + entry.amount.amountE4 : balance,
    0,
  );

  expect(journal).toHaveLength(3);
  expect(replayed).toBe(26_007_501);
  expect((await wallet(client)).balance).toEqual(money(26_007_501, "2,600.75"));
});

test("orders, 流水 and the wallet survive a restart", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  await topUp(client, "500");
  const before = [
    await orders(client),
    await entries(client),
    await wallet(client),
  ];

  app.restart();

  expect([
    await orders(client),
    await entries(client),
    await wallet(client),
  ]).toEqual(before);
  expect(before[2].balance).toEqual(money(5_000_000, "500.00"));
});

test("confirming a 充值单 that already succeeded, with a new key, does not credit twice", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = await topUp(client, "100");

  const again = await client.post(
    `/api/topup-orders/${order.orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );

  expect(again.status).toBe(200);
  expect((await json(again)).order).toEqual(order);
  expect(await entries(client)).toHaveLength(1);
  expect((await wallet(client)).balance).toEqual(money(1_000_000, "100.00"));
});

test("a caller cannot see or confirm another account's 充值单 or 流水", async () => {
  const app = startTestApp();
  const owner = await app.loggedIn(EMPTY_EMAIL);
  const other = await app.loggedIn(DEMO_EMAIL);
  const othersBefore = [
    await orders(other),
    await entries(other),
    await wallet(other),
  ];
  const order = await createOrder(owner, "100");

  const confirm = await other.post(
    `/api/topup-orders/${order.orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );

  expect(confirm.status).toBe(404);
  expect((await json(confirm)).error.code).toBe("topup_order_not_found");
  expect([
    await orders(other),
    await entries(other),
    await wallet(other),
  ]).toEqual(othersBefore);
  expect((await orders(owner))[0].status).toBe("pending");
});

test("order and journal endpoints refuse callers without a session", async () => {
  const client = startTestApp().client();

  expect((await client.get("/api/topup-orders")).status).toBe(401);
  expect((await client.get("/api/ledger/entries")).status).toBe(401);
  expect(
    (await client.post("/api/topup-orders", { amount: "1" }, idempotencyKey()))
      .status,
  ).toBe(401);
});

test("the journal cannot be edited or deleted, over HTTP or in storage", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  await topUp(client, "100");
  const [entry] = await entries(client);

  for (const method of ["PUT", "PATCH", "DELETE"]) {
    const response = await client.send(
      method,
      `/api/ledger/entries/${entry.id}`,
      {},
    );
    expect(response.status).toBe(404);
  }
  const { sqlite } = app.database();
  expect(() =>
    sqlite.prepare("UPDATE ledger_entries SET amount_e4 = 1").run(),
  ).toThrow(/append-only/);
  expect(() => sqlite.prepare("DELETE FROM ledger_entries").run()).toThrow(
    /append-only/,
  );
  expect(await entries(client)).toEqual([entry]);
});

test("the 有数据账户's money comes from a real top-up a month ago; the 空态账户 starts empty", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);

  const [order] = await orders(demo);
  expect(order).toMatchObject({
    status: "succeeded",
    amount: money(10_000_000, "1,000.00"),
    paidAt: "2026-11-06T00:00:00.000Z",
  });
  expect((await entries(demo))[0]).toMatchObject({
    action: "credit",
    balanceAfter: money(10_000_000, "1,000.00"),
    ref: { type: "topup_order", id: order.orderNo },
  });
  expect(await orders(empty)).toEqual([]);
  expect(await entries(empty)).toEqual([]);
});

const close = (client: TestClient, orderNo: string, key = idempotencyKey()) =>
  client.post(`/api/topup-orders/${orderNo}/close`, undefined, key);
const confirm = (client: TestClient, orderNo: string) =>
  client.post(
    `/api/topup-orders/${orderNo}/confirm`,
    undefined,
    idempotencyKey(),
  );

test("closing a 待支付 order makes it 已关闭; a closed order can no longer be confirmed", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = await createOrder(client, "100");

  const closed = await close(client, order.orderNo);
  const confirmAfterClose = await confirm(client, order.orderNo);

  expect(closed.status).toBe(200);
  expect((await json(closed)).order).toMatchObject({
    orderNo: order.orderNo,
    status: "closed",
  });
  expect(confirmAfterClose.status).toBe(409);
  expect((await json(confirmAfterClose)).error.code).toBe(
    "topup_order_not_payable",
  );
  expect(await entries(client)).toEqual([]);
  expect((await wallet(client)).balance).toEqual(money(0, "0.00"));
  expect((await orders(client))[0].status).toBe("closed");
});

test("closing needs an Idempotency-Key, replays to the same result, and is harmless to repeat", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = await createOrder(client, "100");

  const withoutKey = await client.post(
    `/api/topup-orders/${order.orderNo}/close`,
  );
  const first = await close(client, order.orderNo, idempotencyKey("close-1"));
  const replay = await close(client, order.orderNo, idempotencyKey("close-1"));
  const again = await close(client, order.orderNo);

  expect(withoutKey.status).toBe(400);
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  expect(await json(replay)).toEqual(await json(first));
  expect((await json(again)).order.status).toBe("closed");
});

test("only a 待支付 order of the caller can be closed", async () => {
  const app = startTestApp();
  const owner = await app.loggedIn(EMPTY_EMAIL);
  const other = await app.loggedIn(DEMO_EMAIL);
  const paid = await topUp(owner, "100");
  const pending = await createOrder(owner, "50");

  const closePaid = await close(owner, paid.orderNo);
  const closeOthers = await close(other, pending.orderNo);

  expect(closePaid.status).toBe(409);
  expect((await json(closePaid)).error.code).toBe("topup_order_not_closable");
  expect(closeOthers.status).toBe(404);
  expect(
    (await orders(owner)).map((order: { status: string }) => order.status),
  ).toEqual(["succeeded", "pending"]);
});

test("the 有数据账户's history has a 成功, an 已退款, an 已关闭 and a 待支付 order, each made by a real action", async () => {
  const demo = await startTestApp().loggedIn(DEMO_EMAIL);

  const history = await orders(demo);

  expect(
    history.map((order: { status: string; amount: { display: string } }) => [
      order.status,
      order.amount.display,
    ]),
  ).toEqual([
    ["succeeded", "1,000.00"],
    ["refunded", "200.00"],
    ["closed", "100.00"],
    ["succeeded", "10.00"],
    ["failed", "8.00"],
    ["succeeded", "5.00"],
    ["failed", "6.00"],
    ["pending", "500.00"],
  ]);
  expect(
    (await entries(demo))
      .slice(0, 3)
      .map((entry: { action: string }) => entry.action),
  ).toEqual(["credit", "credit", "refund"]);
  expect((await wallet(demo)).balance).toEqual(money(9_976_400, "997.64"));
});
