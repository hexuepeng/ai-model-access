import { randomBytes } from "node:crypto";
import { parseYuan } from "@ama/money";
import { createAccount, findAccountByEmail } from "../accounts";
import { systemClock, type Clock } from "../app";
import { rebuildDatabase, type Database } from "../db";
import { issuePlatformKey } from "../keys";
import { confirmSimulatedPayment, createTopupOrder } from "../topups";

/** The practice accounts every acceptance run starts from. */
export const FIXTURE_ACCOUNTS = [
  {
    role: "有数据账户",
    email: "demo@practice.example",
    displayName: "练习开发者",
  },
  {
    role: "空态账户",
    email: "empty@practice.example",
    displayName: "空态开发者",
  },
] as const;

export interface FixtureOptions {
  /** Password for the practice accounts. When absent a random one is generated. */
  password?: string;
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

  for (const fixture of missing) {
    const account = createAccount(db, clock, { ...fixture, password });
    if (fixture.role === "有数据账户") {
      platformKeySecret = seedDemoAccount(database, clock, account.id);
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
 * Gives the 有数据账户 its data through the same business actions the API uses, never by
 * writing balances. Returns the plaintext of the 平台密钥 it issues.
 */
function seedDemoAccount(
  database: Database,
  clock: Clock,
  accountId: number,
): string {
  const { db } = database;
  const order = createTopupOrder(db, clock, {
    accountId,
    amountE4: parseYuan("1000"),
  });
  confirmSimulatedPayment(db, clock, { accountId, orderNo: order.orderNo });
  return issuePlatformKey(db, clock, { accountId, name: "production-api" })
    .secret;
}

/** Returns the whole database to the just-loaded state. */
export function resetFixtures(
  database: Database,
  options: FixtureOptions = {},
): FixtureResult {
  rebuildDatabase(database);
  return loadFixtures(database, options);
}
