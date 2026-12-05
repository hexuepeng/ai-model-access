import { randomBytes } from "node:crypto";
import { createAccount, findAccountByEmail } from "../accounts";
import { systemClock, type Clock } from "../app";
import { rebuildDatabase, type Database } from "../db";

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

  for (const fixture of missing) {
    createAccount(db, clock, {
      email: fixture.email,
      displayName: fixture.displayName,
      password,
    });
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
  };
}

/** Returns the whole database to the just-loaded state. */
export function resetFixtures(
  database: Database,
  options: FixtureOptions = {},
): FixtureResult {
  rebuildDatabase(database);
  return loadFixtures(database, options);
}
