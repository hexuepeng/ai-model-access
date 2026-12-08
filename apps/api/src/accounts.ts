import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { hashPassword, verifyPassword, MAX_PASSWORD_LENGTH } from "./passwords";

export { MAX_PASSWORD_LENGTH };
import {
  accounts,
  type AccountRole,
  type GovernanceStatus,
  type RouteTier,
} from "./schema";

/** 开发者账户 as the rest of the app sees it: never carries the password hash. */
export interface Account {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  /** Legacy row flag. Product status is `governanceStatus`. */
  status: "active";
  role: AccountRole;
  governanceStatus: GovernanceStatus;
  monthlyQuotaE4: number | null;
  rpmLimit: number | null;
  routeTier: RouteTier;
}

const accountColumns = {
  id: accounts.id,
  uid: accounts.uid,
  email: accounts.email,
  displayName: accounts.displayName,
  status: accounts.status,
  role: accounts.role,
  governanceStatus: accounts.governanceStatus,
  monthlyQuotaE4: accounts.monthlyQuotaE4,
  rpmLimit: accounts.rpmLimit,
  routeTier: accounts.routeTier,
};

// Verified against when the email is unknown, so both failures cost the same time.
const UNKNOWN_ACCOUNT_HASH = hashPassword(randomUUID());

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createAccount(
  db: Executor,
  clock: Clock,
  input: {
    email: string;
    password: string;
    displayName: string;
    role?: AccountRole;
  },
): Account {
  return db
    .insert(accounts)
    .values({
      uid: randomUUID(),
      email: normalizeEmail(input.email),
      displayName: input.displayName,
      status: "active",
      role: input.role ?? "developer",
      governanceStatus: "active",
      routeTier: "standard",
      passwordHash: hashPassword(input.password),
      createdAt: clock.now(),
    })
    .returning(accountColumns)
    .get();
}

export function findAccountByEmail(
  db: Executor,
  email: string,
): Account | undefined {
  return db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.email, normalizeEmail(email)))
    .get();
}

export function findAccountById(db: Executor, id: number): Account | undefined {
  return db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.id, id))
    .get();
}

/** Returns the account when the email exists and the password matches; otherwise nothing. */
export function authenticate(
  db: Executor,
  email: string,
  password: string,
): Account | undefined {
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return undefined;
  }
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

export function findAccountByUid(
  db: Executor,
  uid: string,
): Account | undefined {
  return db
    .select(accountColumns)
    .from(accounts)
    .where(eq(accounts.uid, uid))
    .get();
}

export function updateAccountControls(
  db: Executor,
  uid: string,
  patch: {
    governanceStatus?: GovernanceStatus;
    monthlyQuotaE4?: number | null;
    rpmLimit?: number | null;
    routeTier?: RouteTier;
  },
): Account {
  const row = db
    .update(accounts)
    .set(patch)
    .where(eq(accounts.uid, uid))
    .returning(accountColumns)
    .get();
  if (!row) throw new Error(`unknown account ${uid}`);
  return row;
}

/** Replaces an account's password. The caller ends its sessions when that is wanted. */
export function setPassword(
  db: Executor,
  accountId: number,
  password: string,
): void {
  db.update(accounts)
    .set({ passwordHash: hashPassword(password) })
    .where(eq(accounts.id, accountId))
    .run();
}

export const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normalizes an email address from a request, or tells the caller it is not one. */
export function parseEmail(input: unknown): string | undefined {
  const email = typeof input === "string" ? normalizeEmail(input) : "";
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : undefined;
}
