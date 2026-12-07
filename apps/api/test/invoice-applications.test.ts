import { expect, test } from "vitest";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  idempotencyKey,
  json,
  startTestApp,
} from "./helpers";

async function addHeader(
  client: Awaited<ReturnType<ReturnType<typeof startTestApp>["loggedIn"]>>,
) {
  const response = await client.post(
    "/api/invoice-headers",
    {
      kind: "personal",
      title: "练习个人",
      email: "billing@practice.example",
      isDefault: true,
    },
    idempotencyKey(),
  );
  expect(response.status).toBe(201);
  return (await json(response)).header.id as number;
}

test("an empty account and a topped-up account with no spend have nothing to invoice", async () => {
  const app = startTestApp();
  const empty = await app.loggedIn(EMPTY_EMAIL);
  const summary = (await json(await empty.get("/api/invoice-applications")))
    .summary;
  expect(summary).toEqual({
    consumed: { amountE4: 0, display: "0.00" },
    requested: { amountE4: 0, display: "0.00" },
    available: { amountE4: 0, display: "0.00" },
  });

  const created = await json(
    await empty.post(
      "/api/topup-orders",
      { amount: "50.00" },
      idempotencyKey(),
    ),
  );
  expect(
    (
      await empty.post(
        `/api/topup-orders/${created.order.orderNo}/confirm`,
        undefined,
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);
  expect(
    (await json(await empty.get("/api/invoice-applications"))).summary
      .available,
  ).toEqual({
    amountE4: 0,
    display: "0.00",
  });
});

test("a funded account can record one application up to settled spend, and only that account sees it", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const other = await app.loggedIn(EMPTY_EMAIL);
  const before = await json(await demo.get("/api/invoice-applications"));
  expect(before.summary.consumed.amountE4).toBeGreaterThan(0);
  expect(before.summary.available.amountE4).toBe(
    before.summary.consumed.amountE4 - before.summary.requested.amountE4,
  );
  expect(before.summary.available.amountE4).toBeGreaterThan(0);
  expect(before.applications.length).toBeGreaterThan(0);

  const headerId = await addHeader(demo);
  const key = idempotencyKey("apply-1");
  const created = await demo.post(
    "/api/invoice-applications",
    { headerId, amount: "1.00" },
    key,
  );
  expect(created.status).toBe(201);
  const application = (await json(created)).application;
  expect(application.applicationNo.startsWith("INV")).toBe(true);
  expect(application.applicationNo.startsWith("WL")).toBe(false);
  expect(application).toMatchObject({
    amount: { amountE4: 10_000, display: "1.00" },
    status: "submitted",
    statusLabel: "已提交",
    header: { title: "练习个人", email: "billing@practice.example" },
  });
  expect(application.file).toBeUndefined();

  const replay = await demo.post(
    "/api/invoice-applications",
    { headerId, amount: "1.00" },
    key,
  );
  expect(replay.headers.get("idempotency-replayed")).toBe("true");
  const after = await json(await demo.get("/api/invoice-applications"));
  expect(after.applications).toHaveLength(before.applications.length + 1);
  expect(after.summary.requested.amountE4).toBe(
    before.summary.requested.amountE4 + 10_000,
  );
  expect(after.summary.available.amountE4).toBe(
    before.summary.available.amountE4 - 10_000,
  );

  await demo.send("PATCH", `/api/invoice-headers/${headerId}`, {
    kind: "personal",
    title: "改名之后",
    email: "billing@practice.example",
    isDefault: true,
  });
  const stored = (await json(await demo.get("/api/invoice-applications")))
    .applications[0];
  expect(stored.header.title).toBe("练习个人");

  const tooMuch = await demo.post(
    "/api/invoice-applications",
    { headerId, amount: before.summary.consumed.display },
    idempotencyKey(),
  );
  expect(tooMuch.status).toBe(400);
  expect((await json(tooMuch)).error.code).toBe(
    "invoice_amount_exceeds_available",
  );

  expect(
    (await json(await other.get("/api/invoice-applications"))).applications,
  ).toEqual([]);
  expect(
    (
      await other.post(
        "/api/invoice-applications",
        { headerId, amount: "1.00" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(404);
});
