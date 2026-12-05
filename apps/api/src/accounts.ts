import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Clock } from "./app";
import type { Db } from "./db";
import { hashPassword, verifyPassword } from "./passwords";
import { accounts } from "./schema";

/** 开发者账户 as the rest of the app sees it: never carries the password hash. */
export interface Account {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  status: "active";
}

const accountColumns = {
  id: accounts.id,
  uid: accounts.uid,
  email: accounts.email,
  displayName: accounts.displayName,
  status: accounts.status,
};

// Verified against when the email is unknown, so both failures cost the same time.
const UNKNOWN_ACCOUNT_HASH = hashPassword(randomUUID());

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createAccount(
  db: Db,
  clock: Clock,
  input: { email: string; password: string; displayName: string },
): Account {
  return db
    .insert(accounts)
    .values({
      uid: randomUUID(),
      email: normalizeEmail(input.email),
      displayName: input.displayName,
      status: "active",
      passwordHash: hashPassword(input.password),
      createdAt: clock.now(),
    })
    .returning(accountColumns)
    .get();
}

export function findAccountByEmail(db: Db, email: string): Account | undefined {
  return db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.email, normalizeEmail(email)))
    .get();
}

export function findAccountById(db: Db, id: number): Account | undefined {
  return db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.id, id))
    .get();
}

/** Returns the account when the email exists and the password matches; otherwise nothing. */
export function authenticate(
  db: Db,
  email: string,
  password: string,
): Account | undefined {
  const row = db
    .select({ ...accountColumns, passwordHash: accounts.passwordHash })
    .from(accounts)
    .where(eq(accounts.email, normalizeEmail(email)))
    .get();
  if (
    !verifyPassword(password, row?.passwordHash ?? UNKNOWN_ACCOUNT_HASH) ||
    !row
  ) {
    return undefined;
  }
  const { passwordHash: _passwordHash, ...account } = row;
  return account;
}
