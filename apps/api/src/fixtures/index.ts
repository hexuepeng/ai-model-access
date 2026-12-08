import { randomBytes } from "node:crypto";
import type { Catalog } from "@ama/catalog";
import { parseYuan, priceTokens } from "@ama/money";
import { createAccount, findAccountByEmail } from "../accounts";
import { systemClock, type Clock } from "../app";
import { beginCall, completeCall } from "../calls";
import { rebuildDatabase, type Database } from "../db";
import { PRACTICE_COUPON, couponExists, createCoupon } from "../coupons";
import { issuePlatformKey } from "../keys";
import { FIXTURE_MESSAGES, deliverMessage, openMessage } from "../messages";
import { PRACTICE_MARK } from "../practice-sandbox";
import {
  closeTopupOrder,
  confirmSimulatedPayment,
  createTopupOrder,
  refundTopupOrder,
} from "../topups";
import { createPracticeSandboxOrders, enrichPracticeAccount } from "./samples";

export {
  PRACTICE_EXPIRED_COUPON,
  PRACTICE_INVOICE,
  PRACTICE_REDEEMED_COUPON,
  PRACTICE_SANDBOX_TOPUPS,
  PRACTICE_SMS_BODY,
} from "./samples";

/** The practice accounts every acceptance run starts from. */
export const FIXTURE_ACCOUNTS = [
  {
    role: "有数据账户",
    email: "demo@practice.example",
    displayName: "练习开发者",
    accessRole: "developer",
  },
  {
    role: "空态账户",
    email: "empty@practice.example",
    displayName: "空态开发者",
    accessRole: "developer",
  },
  {
    role: "运营管理员",
    email: "admin@practice.example",
    displayName: "练习管理员",
    accessRole: "admin",
  },
] as const;

/**
 * Past 调用 of the 有数据账户: [days ago, 调用标识, input tokens, output tokens].
 * At the practice 目录价 they add up to ¥16.56.
 */
const SEEDED_CALLS = [
  [28, "ama-chat-standard", 120_000, 30_000],
  [25, "ama-chat-lite", 400_000, 150_000],
  [21, "ama-chat-standard", 250_000, 60_000],
  [18, "ama-chat-standard", 80_000, 20_000],
  [14, "ama-chat-lite", 900_000, 300_000],
  [11, "ama-chat-standard", 500_000, 125_000],
  [9, "ama-chat-lite", 200_000, 50_000],
  [7, "ama-chat-standard", 60_000, 15_000],
  [5, "ama-chat-standard", 300_000, 90_000],
  [3, "ama-chat-lite", 1_200_000, 400_000],
  [1, "ama-chat-standard", 150_000, 40_000],
  [0, "ama-chat-lite", 100_000, 20_000],
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FixtureOptions {
  /** Password for the practice accounts. When absent a random one is generated. */
  password?: string;
  /** 模型目录 used to price the seeded 调用. Without it no calls are seeded. */
  catalog?: Catalog;
  clock?: Clock;
}

export interface FixtureResult {
  /** False when the fixture was already loaded and nothing changed. */
  created: boolean;
  accounts: { role: string; email: string; displayName: string; uid: string }[];
  /** Set only when this call generated the password; it is not stored anywhere readable. */
  generatedPassword?: string;
  /** Plaintext of the 有数据账户's seeded 平台密钥. Set only by the call that issued it. */
  platformKeySecret?: string;
}

/** Loads the fixture. Running it again on a loaded database changes nothing. */
export function loadFixtures(
  database: Database,
  options: FixtureOptions = {},
): FixtureResult {
  const { db } = database;
  const clock = options.clock ?? systemClock;
  const missing = FIXTURE_ACCOUNTS.filter(
    (fixture) => !findAccountByEmail(db, fixture.email),
  );
  const password = options.password ?? randomBytes(18).toString("base64url");
  let platformKeySecret: string | undefined;
  let seedDemo = false;

  for (const fixture of missing) {
    createAccount(db, clock, {
      email: fixture.email,
      displayName: fixture.displayName,
      password,
      role: fixture.accessRole,
    });
    if (fixture.role === "有数据账户") seedDemo = true;
  }

  if (!couponExists(db, PRACTICE_COUPON.code)) {
    createCoupon(db, {
      code: PRACTICE_COUPON.code,
      name: PRACTICE_COUPON.name,
      expiresAt: new Date(clock.now().getTime() + 400 * 24 * 60 * 60 * 1000),
      rates: [{ modelId: null, payBps: PRACTICE_COUPON.payBps }],
    });
  }

  if (seedDemo) {
    const demo = findAccountByEmail(db, "demo@practice.example");
    if (demo) {
      platformKeySecret = seedDemoAccount(
        database,
        clock,
        demo.id,
        options.catalog,
      );
    }
  }

  const created = missing.length > 0;
  return {
    created,
    accounts: FIXTURE_ACCOUNTS.map((fixture) => ({
      ...fixture,
      uid: findAccountByEmail(db, fixture.email)!.uid,
    })),
    ...(created && options.password === undefined
      ? { generatedPassword: password }
      : {}),
    ...(platformKeySecret ? { platformKeySecret } : {}),
  };
}

/**
 * Gives the 有数据账户 its history through the same business actions the API uses, never by
 * writing balances: a top-up a month ago, a 平台密钥, then settled 调用 over the past weeks.
 * The seeded calls carry fixed 用量 and do not go through the gateway; their 调用预占 and
 * 结算 are real 账本动作. Returns the plaintext of the key it issues.
 */
function seedDemoAccount(
  database: Database,
  clock: Clock,
  accountId: number,
  catalog?: Catalog,
): string {
  const { db } = database;
  const daysAgo = (days: number): Clock => ({
    now: () => new Date(clock.now().getTime() - days * DAY_MS),
  });

  const order = createTopupOrder(db, daysAgo(29), {
    accountId,
    amountE4: parseYuan("1000"),
  });
  confirmSimulatedPayment(db, daysAgo(29), {
    accountId,
    orderNo: order.orderNo,
    notify: false,
  });
  const { key, secret } = issuePlatformKey(db, daysAgo(29), {
    accountId,
    name: "production-api",
  });

  // 已退款 (credited, then refunded in full), 已关闭, sandbox success and failure,
  // and one left 待支付. The pending order is inserted last so it stays newest.
  const refunded = createTopupOrder(db, daysAgo(29), {
    accountId,
    amountE4: parseYuan("200"),
  });
  confirmSimulatedPayment(db, daysAgo(29), {
    accountId,
    orderNo: refunded.orderNo,
    notify: false,
  });
  refundTopupOrder(db, daysAgo(29), { orderNo: refunded.orderNo });
  const closed = createTopupOrder(db, daysAgo(10), {
    accountId,
    amountE4: parseYuan("100"),
  });
  closeTopupOrder(db, { accountId, orderNo: closed.orderNo });
  const sandboxOrders = createPracticeSandboxOrders(database, clock, accountId);
  createTopupOrder(db, daysAgo(2), { accountId, amountE4: parseYuan("500") });

  for (const [days, modelId, inputTokens, outputTokens] of SEEDED_CALLS) {
    const model = catalog?.models.find((entry) => entry.id === modelId);
    if (!model) continue;
    const usage = { inputTokens, outputTokens };
    const call = beginCall(db, daysAgo(days), {
      accountId,
      keyId: key.id,
      model,
      estimateE4: priceTokens({ ...usage, ...model.listPrice }, "up"),
    });
    completeCall(db, daysAgo(days), {
      callId: call.publicId,
      usage,
      routeLabel: PRACTICE_MARK,
    });
  }

  enrichPracticeAccount(database, clock, {
    accountId,
    keyId: key.id,
    catalog,
    sandboxOrders,
  });

  for (const message of FIXTURE_MESSAGES) {
    const delivered = deliverMessage(db, daysAgo(message.daysAgo), {
      accountId,
      category: message.category,
      title: message.title,
      body: message.body,
    });
    if (message.read)
      openMessage(db, daysAgo(message.daysAgo), {
        accountId,
        id: delivered.id,
      });
  }
  return secret;
}

/** Returns the whole database to the just-loaded state. */
export function resetFixtures(
  database: Database,
  options: FixtureOptions = {},
): FixtureResult {
  rebuildDatabase(database);
  return loadFixtures(database, options);
}
