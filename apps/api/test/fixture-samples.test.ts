import { expect, test } from "vitest";
import {
  PRACTICE_EXPIRED_COUPON,
  PRACTICE_INVOICE,
  PRACTICE_REDEEMED_COUPON,
  PRACTICE_SMS_BODY,
} from "../src/fixtures";
import { practiceInvoiceSampleAmounts } from "../src/fixtures/samples";
import { PRACTICE_COUPON } from "../src/coupons";
import {
  ADMIN_EMAIL,
  DEMO_EMAIL,
  EMPTY_EMAIL,
  FIXTURE_PASSWORD,
  idempotencyKey,
  json,
  practiceCatalog,
  startTestApp,
} from "./helpers";

test("the funded practice account has labeled success and failure samples, and quota remains", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const empty = await app.loggedIn(EMPTY_EMAIL);
  const admin = await app.loggedIn(ADMIN_EMAIL);

  const calls = (await json(await demo.get("/api/calls"))).calls as {
    status: string;
    errorCode: string | null;
    discount: string | null;
    charge: { amountE4: number };
    settled: { amountE4: number };
  }[];
  const failed = calls.find((call) => call.status === "failed");
  const discounted = calls.find((call) => call.discount);
  expect(failed).toMatchObject({
    errorCode: "upstream_error",
    settled: { amountE4: 0 },
  });
  expect(discounted).toMatchObject({
    status: "succeeded",
    charge: { amountE4: 8_000, display: "0.80" },
  });
  expect(discounted?.discount).toContain(PRACTICE_REDEEMED_COUPON.code);

  const redemptions = (await json(await demo.get("/api/coupons"))).redemptions;
  expect(redemptions).toEqual([
    expect.objectContaining({
      code: PRACTICE_REDEEMED_COUPON.code,
      name: PRACTICE_REDEEMED_COUPON.name,
    }),
  ]);
  expect(
    (await json(await demo.get("/api/coupons/discounts"))).discounts,
  ).toEqual([]);

  const orders = (await json(await demo.get("/api/topup-orders"))).orders as {
    orderNo: string;
    status: string;
    amount: { display: string };
  }[];
  expect(orders.map((order) => order.status)).toEqual([
    "succeeded",
    "refunded",
    "closed",
    "succeeded",
    "failed",
    "succeeded",
    "failed",
    "pending",
  ]);
  const entries = (await json(await demo.get("/api/ledger/entries")))
    .entries as {
    action: string;
    ref: { id: string };
    amount: { display: string };
  }[];
  const credited = new Set(
    entries
      .filter((entry) => entry.action === "credit")
      .map((entry) => entry.ref.id),
  );
  for (const order of orders) {
    if (order.status === "failed")
      expect(credited.has(order.orderNo)).toBe(false);
    if (order.amount.display === "10.00" || order.amount.display === "5.00") {
      expect(credited.has(order.orderNo)).toBe(true);
    }
  }
  expect(entries.some((entry) => entry.action === "release")).toBe(true);
  expect((await json(await demo.get("/api/wallet"))).balance).toEqual({
    amountE4: 9_976_400,
    display: "997.64",
  });

  const logs = (await json(await admin.get("/api/admin/error-logs"))).logs as {
    code: string;
    message: string;
  }[];
  expect(
    logs.some(
      (log) =>
        log.code === "upstream_error" && log.message.includes("练习/测试"),
    ),
  ).toBe(true);
  expect(
    logs.some(
      (log) => log.code === "payment_failed" && log.message.includes("未入账"),
    ),
  ).toBe(true);

  const headers = (await json(await demo.get("/api/invoice-headers"))).headers;
  expect(headers).toEqual([
    expect.objectContaining({ title: PRACTICE_INVOICE.headerTitle }),
  ]);
  const invoices = await json(await demo.get("/api/invoice-applications"));
  expect(invoices.summary).toEqual({
    consumed: { amountE4: 173_600, display: "17.36" },
    requested: { amountE4: 10_000, display: "1.00" },
    available: { amountE4: 163_600, display: "16.36" },
  });
  const accepted = invoices.applications.find(
    (item: { status: string }) => item.status === "accepted",
  );
  const rejected = invoices.applications.find(
    (item: { status: string }) => item.status === "rejected",
  );
  expect(accepted).toMatchObject({
    taxStatus: "not_issued",
    taxLabel: "未出票",
    header: { title: PRACTICE_INVOICE.headerTitle },
    amount: { display: PRACTICE_INVOICE.acceptedYuan },
  });
  expect(rejected).toMatchObject({
    statusLabel: "已退回",
    header: { title: PRACTICE_INVOICE.headerTitle },
    amount: { display: PRACTICE_INVOICE.rejectedYuan },
  });
  expect(JSON.stringify(invoices)).not.toContain("已开具");
  expect(JSON.stringify(invoices)).not.toContain("税控已确认");
  const another = await demo.post(
    "/api/invoice-applications",
    { headerId: headers[0].id, amount: "0.50" },
    idempotencyKey(),
  );
  expect(another.status).toBe(201);

  const audit = (await json(await admin.get("/api/admin/audit"))).events as {
    summary: string;
  }[];
  expect(
    audit.some(
      (event) =>
        event.summary.includes("练习/测试") &&
        event.summary.includes("未出具税务发票"),
    ),
  ).toBe(true);

  const account = await json(await demo.get("/api/account"));
  const cases = (
    (await json(await admin.get("/api/admin/kyc"))).cases as {
      accountUid: string;
      status: string;
      message: string;
    }[]
  ).filter((item) => item.accountUid === account.uid);
  expect(cases.map((item) => item.status).sort()).toEqual([
    "pending",
    "rejected",
  ]);
  expect(
    cases.every(
      (item) =>
        item.message.includes("练习/测试") &&
        item.message.includes("不是正式实名结论") &&
        item.status !== "verified",
    ),
  ).toBe(true);
  const ownKyc = await json(await demo.get("/api/account/kyc"));
  expect(ownKyc.connected).toBe(false);
  expect(ownKyc.cases).toHaveLength(2);

  const sms = (await json(await admin.get("/api/admin/messages"))).sms as {
    body: string;
  }[];
  expect(sms.some((item) => item.body === PRACTICE_SMS_BODY)).toBe(true);

  const emptyWallet = await json(await empty.get("/api/wallet"));
  expect(emptyWallet.balance).toEqual({ amountE4: 0, display: "0.00" });
  expect((await json(await empty.get("/api/keys"))).keys).toEqual([]);
  expect((await json(await empty.get("/api/calls"))).calls).toEqual([]);
  expect((await json(await empty.get("/api/messages"))).messages).toEqual([]);
  expect((await json(await empty.get("/api/coupons"))).redemptions).toEqual([]);
  expect((await json(await empty.get("/api/invoice-headers"))).headers).toEqual(
    [],
  );
  expect(
    (await json(await empty.get("/api/invoice-applications"))).applications,
  ).toEqual([]);
  expect(
    (await json(await empty.get("/api/invoice-applications"))).summary
      .available,
  ).toEqual({ amountE4: 0, display: "0.00" });
  expect((await json(await empty.get("/api/account/kyc"))).cases).toEqual([]);
  expect((await json(await empty.get("/api/ledger/entries"))).entries).toEqual(
    [],
  );

  const redeemed = await empty.post(
    "/api/coupons/redeem",
    { code: PRACTICE_COUPON.code },
    idempotencyKey(),
  );
  expect(redeemed.status).toBe(200);
  expect((await json(redeemed)).redemption.name).toBe("练习九折");
  const refused = await empty.post(
    "/api/coupons/redeem",
    { code: PRACTICE_EXPIRED_COUPON.code },
    idempotencyKey(),
  );
  expect((await json(refused)).error.message).toBe("兑换码已过期");
});

test("the practice tax sandbox refuses an unmarked header and still does not confirm a tax invoice", async () => {
  const app = startTestApp();
  const demo = await app.loggedIn(DEMO_EMAIL);
  const header = await json(
    await demo.post(
      "/api/invoice-headers",
      {
        kind: "company",
        title: "样例抬头",
        taxId: "PRACTICE-ONLY",
        email: "billing@practice.example",
        isDefault: false,
      },
      idempotencyKey(),
    ),
  );
  const created = await json(
    await demo.post(
      "/api/invoice-applications",
      { headerId: header.header.id, amount: "1.00" },
      idempotencyKey(),
    ),
  );
  const admin = await app.loggedIn(ADMIN_EMAIL);
  const applicationNo = created.application.applicationNo as string;
  expect(
    (
      await admin.post(
        `/api/admin/invoices/${applicationNo}/review`,
        { decision: "accepted", note: "练习/测试：受理未标记抬头" },
        idempotencyKey(),
      )
    ).status,
  ).toBe(200);
  const tax = await json(
    await admin.post(
      `/api/admin/invoices/${applicationNo}/tax-submit`,
      undefined,
      idempotencyKey(),
    ),
  );
  expect(tax.application.taxStatus).toBe("not_issued");
  expect(tax.application.taxLabel).toBe("未出票");
  expect(tax.message).toContain("沙箱拒绝记录");
  expect(tax.message).toContain("练习/测试");
  expect(JSON.stringify(tax)).not.toContain("税控已确认");
  expect(JSON.stringify(tax)).not.toContain("已开具");
});

test("invoice samples stay inside settled spend when the catalog is cheap", async () => {
  expect(practiceInvoiceSampleAmounts(0)).toEqual({
    acceptedE4: 0,
    rejectedE4: 0,
  });
  expect(practiceInvoiceSampleAmounts(1)).toEqual({
    acceptedE4: 0,
    rejectedE4: 1,
  });
  expect(practiceInvoiceSampleAmounts(5_000)).toEqual({
    acceptedE4: 4_999,
    rejectedE4: 1,
  });
  expect(practiceInvoiceSampleAmounts(25_000)).toEqual({
    acceptedE4: 10_000,
    rejectedE4: 15_000,
  });
  expect(practiceInvoiceSampleAmounts(173_600)).toEqual({
    acceptedE4: 10_000,
    rejectedE4: 20_000,
  });

  const cheap = {
    models: practiceCatalog().models.map((model) => ({
      ...model,
      listPrice: { inputPerMillionE4: 1_000, outputPerMillionE4: 1_000 },
    })),
  };
  const app = startTestApp({ catalog: cheap });
  const demo = await app.loggedIn(DEMO_EMAIL);
  const invoices = await json(await demo.get("/api/invoice-applications"));
  expect(invoices.summary.requested.amountE4).toBeLessThanOrEqual(
    invoices.summary.consumed.amountE4,
  );
  expect(invoices.summary.consumed.amountE4).toBeGreaterThan(0);
  expect(invoices.summary.consumed.amountE4).toBeLessThan(30_000);
  expect(invoices.summary.available.amountE4).toBeGreaterThan(0);
  expect(invoices.applications.length).toBeGreaterThan(0);
  expect(
    invoices.applications.every(
      (item: { header: { title: string } }) =>
        item.header.title === PRACTICE_INVOICE.headerTitle,
    ),
  ).toBe(true);

  const { loadFixtures } = await import("../src/fixtures");
  const again = loadFixtures(app.database(), {
    password: FIXTURE_PASSWORD,
    clock: app.clock,
    catalog: cheap,
  });
  expect(again.created).toBe(false);
});
