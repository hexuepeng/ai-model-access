import { parseYuan as yuan } from "@ama/money";
import { expect, test } from "vitest";
import { findAccountByEmail } from "../src/accounts";
import { openDatabase } from "../src/db";
import {
  credit,
  getWallet,
  listEntries,
  refund,
  release,
  reserve,
  settle,
} from "../src/ledger";
import { runLedgerDemo } from "../src/ops/ledger-demo";
import {
  confirmSimulatedPayment,
  createTopupOrder,
  refundTopupOrder,
} from "../src/topups";
import {
  DEMO_EMAIL,
  EMPTY_EMAIL,
  json,
  startTestApp,
  type TestApp,
} from "./helpers";

/** An account whose wallet starts with the given 余额, credited through a real top-up. */
function fundedAccount(app: TestApp, balance: string, email = EMPTY_EMAIL) {
  const { db } = app.database();
  const accountId = findAccountByEmail(db, email)!.id;
  let orderNo: string | undefined;
  if (balance !== "0") {
    orderNo = createTopupOrder(db, app.clock, {
      accountId,
      amountE4: yuan(balance),
    }).orderNo;
    confirmSimulatedPayment(db, app.clock, { accountId, orderNo });
  }
  const wallet = () => {
    const { balanceE4, holdE4 } = getWallet(db, accountId);
    return { balance: balanceE4, hold: holdE4, available: balanceE4 - holdE4 };
  };
  return { db, clock: app.clock, accountId, orderNo, wallet };
}

const state = (balance: string, hold: string) => ({
  balance: yuan(balance),
  hold: yuan(hold),
  available: yuan(balance) - yuan(hold),
});

test("调用预占 raises 预占, leaves 余额, lowers 可用, and appends one 流水", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");

  const entry = reserve(db, clock, {
    accountId,
    callId: "call-1",
    amountE4: yuan("30"),
  });

  expect(wallet()).toEqual(state("100", "30"));
  expect(entry).toMatchObject({
    action: "reserve",
    amountE4: yuan("30"),
    balanceBeforeE4: yuan("100"),
    balanceAfterE4: yuan("100"),
    holdBeforeE4: 0,
    holdAfterE4: yuan("30"),
    refType: "call",
    refId: "call-1",
  });
  expect(listEntries(db, accountId)).toHaveLength(2);
});

test("调用预占 beyond 可用 is refused: no 流水, 可用 unchanged, never negative", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("80") });

  expect(() =>
    reserve(db, clock, {
      accountId,
      callId: "call-2",
      amountE4: yuan("20.0001"),
    }),
  ).toThrow(
    expect.objectContaining({ code: "insufficient_available", status: 402 }),
  );

  expect(wallet()).toEqual(state("100", "80"));
  expect(listEntries(db, accountId)).toHaveLength(2);
});

test("an empty wallet cannot reserve anything", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "0");

  expect(() =>
    reserve(db, clock, { accountId, callId: "call-1", amountE4: 1 }),
  ).toThrow(expect.objectContaining({ code: "insufficient_available" }));
  expect(wallet()).toEqual(state("0", "0"));
});

test("结算 below the hold removes the hold, charges the 实际费用, and returns the rest to 可用", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });

  const entry = settle(db, clock, {
    accountId,
    callId: "call-1",
    chargeE4: yuan("12.3456"),
  });

  expect(wallet()).toEqual(state("87.6544", "0"));
  expect(entry).toMatchObject({
    action: "settle",
    amountE4: yuan("12.3456"),
    shortfallE4: 0,
    balanceBeforeE4: yuan("100"),
    balanceAfterE4: yuan("87.6544"),
    holdBeforeE4: yuan("30"),
    holdAfterE4: 0,
  });
});

test("结算 above the hold takes the excess from 可用", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });

  const entry = settle(db, clock, {
    accountId,
    callId: "call-1",
    chargeE4: yuan("45"),
  });

  expect(wallet()).toEqual(state("55", "0"));
  expect(entry).toMatchObject({ amountE4: yuan("45"), shortfallE4: 0 });
});

test("结算 beyond the whole 余额 stops at zero and records the 缺口", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });

  const entry = settle(db, clock, {
    accountId,
    callId: "call-1",
    chargeE4: yuan("130.5"),
  });

  expect(wallet()).toEqual(state("0", "0"));
  expect(entry).toMatchObject({
    amountE4: yuan("100"),
    shortfallE4: yuan("30.5"),
    refId: "call-1",
  });
});

test("an over-hold 结算 never touches another call's 预占", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });
  reserve(db, clock, { accountId, callId: "call-2", amountE4: yuan("50") });

  const entry = settle(db, clock, {
    accountId,
    callId: "call-1",
    chargeE4: yuan("90"),
  });

  expect(wallet()).toEqual(state("50", "50"));
  expect(entry).toMatchObject({
    amountE4: yuan("50"),
    shortfallE4: yuan("40"),
  });
});

test("after a 缺口 new calls are refused until the next 入账, and the 缺口 is not collected from it", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "10");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("10") });
  settle(db, clock, { accountId, callId: "call-1", chargeE4: yuan("25") });

  expect(() =>
    reserve(db, clock, { accountId, callId: "call-2", amountE4: 1 }),
  ).toThrow(expect.objectContaining({ code: "insufficient_available" }));

  credit(db, clock, {
    accountId,
    amountE4: yuan("40"),
    ref: { type: "topup_order", id: "SIM-later" },
  });
  expect(wallet()).toEqual(state("40", "0"));
  reserve(db, clock, { accountId, callId: "call-2", amountE4: yuan("40") });
  expect(wallet()).toEqual(state("40", "40"));
});

test("释放 gives the whole hold back to 可用 and charges nothing", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });

  const entry = release(db, clock, { accountId, callId: "call-1" });

  expect(wallet()).toEqual(state("100", "0"));
  expect(entry).toMatchObject({
    action: "release",
    amountE4: yuan("30"),
    balanceBeforeE4: yuan("100"),
    balanceAfterE4: yuan("100"),
    holdBeforeE4: yuan("30"),
    holdAfterE4: 0,
  });
});

test("a call is reserved once and closed once: repeats return the first 流水 and change nothing", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  const reserved = reserve(db, clock, {
    accountId,
    callId: "call-1",
    amountE4: yuan("30"),
  });
  expect(
    reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") }),
  ).toEqual(reserved);
  expect(wallet()).toEqual(state("100", "30"));

  const settled = settle(db, clock, {
    accountId,
    callId: "call-1",
    chargeE4: yuan("10"),
  });

  expect(
    settle(db, clock, { accountId, callId: "call-1", chargeE4: yuan("10") }),
  ).toEqual(settled);
  expect(release(db, clock, { accountId, callId: "call-1" })).toEqual(settled);
  expect(wallet()).toEqual(state("90", "0"));
  expect(listEntries(db, accountId)).toHaveLength(3);
});

test("结算 or 释放 of a call that was never reserved is refused", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");

  for (const close of [
    () =>
      settle(db, clock, { accountId, callId: "ghost", chargeE4: yuan("1") }),
    () => release(db, clock, { accountId, callId: "ghost" }),
  ]) {
    expect(close).toThrow(
      expect.objectContaining({ code: "call_not_reserved", status: 409 }),
    );
  }
  expect(wallet()).toEqual(state("100", "0"));
});

test("退款 lowers 余额 by what is not held; held money cannot be refunded away", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "100");
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("30") });
  const ref = { type: "topup_order", id: "SIM-x" } as const;

  expect(() =>
    refund(db, clock, { accountId, amountE4: yuan("70.0001"), ref }),
  ).toThrow(
    expect.objectContaining({ code: "refund_exceeds_available", status: 409 }),
  );
  expect(wallet()).toEqual(state("100", "30"));

  const entry = refund(db, clock, { accountId, amountE4: yuan("70"), ref });

  expect(wallet()).toEqual(state("30", "30"));
  expect(entry).toMatchObject({
    action: "refund",
    amountE4: yuan("70"),
    balanceAfterE4: yuan("30"),
  });
});

test("refunding a succeeded 充值单 marks it 已退款, once", async () => {
  const app = startTestApp();
  const { db, clock, orderNo, wallet } = fundedAccount(app, "100");

  const refunded = refundTopupOrder(db, clock, { orderNo: orderNo! });
  const again = refundTopupOrder(db, clock, { orderNo: orderNo! });

  expect(refunded.status).toBe("refunded");
  expect(again).toEqual(refunded);
  expect(wallet()).toEqual(state("0", "0"));
  const client = await app.loggedIn(EMPTY_EMAIL);
  expect(
    (await json(await client.get("/api/topup-orders"))).orders[0].status,
  ).toBe("refunded");
  const journal = (await json(await client.get("/api/ledger/entries"))).entries;
  expect(journal.map((entry: { action: string }) => entry.action)).toEqual([
    "credit",
    "refund",
  ]);
});

test("a 充值单 whose money is held or spent cannot be refunded and stays 成功", () => {
  const { db, clock, accountId, orderNo, wallet } = fundedAccount(
    startTestApp(),
    "100",
  );
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("1") });

  expect(() => refundTopupOrder(db, clock, { orderNo: orderNo! })).toThrow(
    expect.objectContaining({ code: "refund_exceeds_available" }),
  );
  expect(wallet()).toEqual(state("100", "1"));
});

test("the journal API shows the 缺口 of a 结算 and the wallet shows an in-flight 预占", async () => {
  const app = startTestApp();
  const { db, clock, accountId } = fundedAccount(app, "10");
  const client = await app.loggedIn(EMPTY_EMAIL);
  reserve(db, clock, { accountId, callId: "call-1", amountE4: yuan("4") });

  const during = await json(await client.get("/api/wallet"));
  settle(db, clock, { accountId, callId: "call-1", chargeE4: yuan("12") });
  const after = await json(await client.get("/api/wallet"));
  const journal = (await json(await client.get("/api/ledger/entries"))).entries;

  expect([
    during.balance.display,
    during.hold.display,
    during.available.display,
  ]).toEqual(["10.00", "4.00", "6.00"]);
  expect([
    after.balance.display,
    after.hold.display,
    after.available.display,
  ]).toEqual(["0.00", "0.00", "0.00"]);
  expect(journal.at(-1)).toMatchObject({
    action: "settle",
    amount: { display: "10.00" },
    shortfall: { amountE4: 20_000, display: "2.00" },
    ref: { type: "call", id: "call-1" },
  });
});

test("reserves racing from two connections never accept more than 可用", () => {
  const app = startTestApp();
  const { db, clock, accountId, wallet } = fundedAccount(app, "100");
  const other = openDatabase(app.databasePath);
  let accepted = 0;

  for (let i = 0; i < 30; i += 1) {
    try {
      reserve(i % 2 ? other.db : db, clock, {
        accountId,
        callId: `call-${i}`,
        amountE4: yuan("7"),
      });
      accepted += 1;
    } catch (error) {
      expect(error).toMatchObject({ code: "insufficient_available" });
    }
  }
  other.close();

  expect(accepted).toBe(14);
  expect(wallet()).toEqual(state("100", "98"));
});

test("invariants hold after every 流水 of a long random run, and replaying the journal gives the wallet", () => {
  const { db, clock, accountId, wallet } = fundedAccount(startTestApp(), "50");
  let seed = 20261205;
  const random = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  const open: string[] = [];

  for (let step = 0; step < 400; step += 1) {
    const amountE4 = random(300_000) + 1;
    try {
      const action = random(5);
      if (action === 0) {
        credit(db, clock, {
          accountId,
          amountE4,
          ref: { type: "topup_order", id: `SIM-${step}` },
        });
      } else if (action === 1) {
        reserve(db, clock, { accountId, callId: `call-${step}`, amountE4 });
        open.push(`call-${step}`);
      } else if (action === 2 && open.length) {
        settle(db, clock, {
          accountId,
          callId: open.shift()!,
          chargeE4: amountE4 * 2,
        });
      } else if (action === 3 && open.length) {
        release(db, clock, { accountId, callId: open.pop()! });
      } else if (action === 4) {
        refund(db, clock, {
          accountId,
          amountE4,
          ref: { type: "topup_order", id: `SIM-R${step}` },
        });
      }
    } catch (error) {
      expect(error).toMatchObject({ name: "ApiProblem" });
    }
    const now = wallet();
    expect(now.balance).toBeGreaterThanOrEqual(0);
    expect(now.hold).toBeGreaterThanOrEqual(0);
    expect(now.available).toBeGreaterThanOrEqual(0);
  }

  const journal = listEntries(db, accountId);
  const held = new Map<string, number>();
  const replayed = { balance: 0, hold: 0 };
  for (const entry of journal) {
    if (entry.action === "credit") replayed.balance += entry.amountE4;
    if (entry.action === "refund") replayed.balance -= entry.amountE4;
    if (entry.action === "reserve") {
      held.set(entry.refId, entry.amountE4);
      replayed.hold += entry.amountE4;
    }
    if (entry.action === "settle" || entry.action === "release") {
      replayed.hold -= held.get(entry.refId)!;
      if (entry.action === "settle") replayed.balance -= entry.amountE4;
    }
    expect([entry.balanceAfterE4, entry.holdAfterE4]).toEqual([
      replayed.balance,
      replayed.hold,
    ]);
  }
  expect(journal.length).toBeGreaterThan(150);
  expect(journal.some((entry) => entry.shortfallE4 > 0)).toBe(true);
  expect(wallet()).toEqual({
    ...replayed,
    available: replayed.balance - replayed.hold,
  });
});

test("the ledger demo shows 预占 rising after a reserve and falling after 结算 and 释放", () => {
  const app = startTestApp();
  const { db } = app.database();
  const accountId = findAccountByEmail(db, DEMO_EMAIL)!.id;

  const steps = runLedgerDemo(db, app.clock, accountId);

  expect(
    steps.map((step) => [
      step.label,
      step.wallet.balance.display,
      step.wallet.hold.display,
      step.wallet.available.display,
    ]),
  ).toEqual([
    ["开始", "1,000.00", "0.00", "1,000.00"],
    ["调用预占 5.00", "1,000.00", "5.00", "995.00"],
    ["结算 实际费用 3.20", "996.80", "0.00", "996.80"],
    ["调用预占 2.00", "996.80", "2.00", "994.80"],
    ["释放", "996.80", "0.00", "996.80"],
  ]);
});
