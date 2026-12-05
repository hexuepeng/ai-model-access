import { expect, test } from "vitest";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  startTestApp,
  type TestClient,
} from "./helpers";

const orders = async (client: TestClient) =>
  (await json(await client.get("/api/topup-orders"))).orders;
const entries = async (client: TestClient) =>
  (await json(await client.get("/api/ledger/entries"))).entries;
const balance = async (client: TestClient) =>
  (await json(await client.get("/api/wallet"))).balance.display;

const create = (client: TestClient, key: string, amount = "100") =>
  client.post("/api/topup-orders", { amount }, idempotencyKey(key));
const confirm = (client: TestClient, key: string, orderNo: string) =>
  client.post(
    `/api/topup-orders/${orderNo}/confirm`,
    undefined,
    idempotencyKey(key),
  );

async function pendingOrder(client: TestClient) {
  return (await json(await create(client, crypto.randomUUID()))).order;
}

test("ledger-changing writes without an Idempotency-Key are refused and do nothing", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = await pendingOrder(client);

  const createWithoutKey = await client.post("/api/topup-orders", {
    amount: "100",
  });
  const confirmWithoutKey = await client.post(
    `/api/topup-orders/${order.orderNo}/confirm`,
  );

  for (const response of [createWithoutKey, confirmWithoutKey]) {
    expect(response.status).toBe(400);
    expect((await json(response)).error.code).toBe("idempotency_key_required");
  }
  expect(await orders(client)).toEqual([order]);
  expect(await entries(client)).toEqual([]);
});

test("replaying a create with the same key returns the first 充值单 and creates no second one", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const first = await create(client, "key-1");
  const replay = await create(client, "key-1");

  expect(first.status).toBe(201);
  expect(first.headers.get("idempotency-replayed")).toBeNull();
  expect(replay.status).toBe(201);
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  expect(await json(replay)).toEqual(await json(first));
  expect(await orders(client)).toHaveLength(1);
});

test("replaying a confirm with the same key credits once and returns the first result", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = await pendingOrder(client);

  const first = await json(await confirm(client, "key-1", order.orderNo));
  const replay = await json(await confirm(client, "key-1", order.orderNo));

  expect(replay).toEqual(first);
  expect(first.order.status).toBe("succeeded");
  expect(await entries(client)).toHaveLength(1);
  expect(await balance(client)).toBe("100.00");
});

test("the same key with a different request body is a conflict and is not executed", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  await create(client, "key-1", "100");

  const conflict = await create(client, "key-1", "200");

  expect(conflict.status).toBe(409);
  expect((await json(conflict)).error.code).toBe("idempotency_key_conflict");
  expect(
    (await orders(client)).map(
      (order: { amount: { display: string } }) => order.amount.display,
    ),
  ).toEqual(["100.00"]);
});

test("the same key on a different operation is a conflict too", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);
  const order = (await json(await create(client, "key-1"))).order;

  const conflict = await confirm(client, "key-1", order.orderNo);

  expect(conflict.status).toBe(409);
  expect(await entries(client)).toEqual([]);
});

test("different callers may use the same key without affecting each other", async () => {
  const app = startTestApp();
  const one = await app.loggedIn(EMPTY_EMAIL);
  const two = await app.loggedIn(DEMO_EMAIL);

  const first = (await json(await create(one, "shared-key", "100"))).order;
  const second = (await json(await create(two, "shared-key", "200"))).order;

  expect(second.orderNo).not.toBe(first.orderNo);
  expect(second.amount.display).toBe("200.00");
  expect(await orders(one)).toEqual([first]);
});

test("concurrent replays of one key take effect once", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const created = await Promise.all(
    Array.from({ length: 10 }, () => create(client, "key-create")),
  );
  const createdOrders = await Promise.all(
    created.map(async (response) => (await json(response)).order),
  );
  const orderNo = createdOrders[0].orderNo;
  const confirmed = await Promise.all(
    Array.from({ length: 10 }, () => confirm(client, "key-confirm", orderNo)),
  );

  expect(new Set(createdOrders.map((order) => order.orderNo)).size).toBe(1);
  expect(confirmed.map((response) => response.status)).toEqual(
    Array(10).fill(200),
  );
  expect(await orders(client)).toHaveLength(1);
  expect(await entries(client)).toHaveLength(1);
  expect(await balance(client)).toBe("100.00");
});

test("a key is remembered for at least 24 hours", async () => {
  const app = startTestApp();
  const client = await app.loggedIn(EMPTY_EMAIL);
  const first = await json(await create(client, "key-1"));

  app.clock.advance(24 * 60 * 60 * 1000 - 1);
  const replay = await create(client, "key-1");

  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  expect(await json(replay)).toEqual(first);
  expect(await orders(client)).toHaveLength(1);
});

test("a refused request is not remembered: the key can be retried with a corrected body", async () => {
  const client = await startTestApp().loggedIn(EMPTY_EMAIL);

  const refused = await create(client, "key-1", "0");
  const corrected = await create(client, "key-1", "100");

  expect(refused.status).toBe(400);
  expect(corrected.status).toBe(201);
  expect(await orders(client)).toHaveLength(1);
});
