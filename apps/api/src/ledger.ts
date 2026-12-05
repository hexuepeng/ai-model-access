import { desc, eq } from "drizzle-orm";
import { subtractAmounts, toMoney, type AmountE4 } from "@ama/money";
import type { Db } from "./db";
import { ledgerEntries } from "./schema";

/** 钱包: 余额 and 预占 as left by the journal; 可用 is always their difference. */
export interface Wallet {
  balanceE4: AmountE4;
  holdE4: AmountE4;
}

/** Derives the wallet from the journal: the after-values of the latest entry, or zero. */
export function getWallet(db: Db, accountId: number): Wallet {
  const latest = db
    .select({
      balanceE4: ledgerEntries.balanceAfterE4,
      holdE4: ledgerEntries.holdAfterE4,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.accountId, accountId))
    .orderBy(desc(ledgerEntries.id))
    .limit(1)
    .get();
  return latest ?? { balanceE4: 0, holdE4: 0 };
}

export function toWalletView(wallet: Wallet) {
  return {
    currency: "CNY",
    balance: toMoney(wallet.balanceE4),
    hold: toMoney(wallet.holdE4),
    available: toMoney(subtractAmounts(wallet.balanceE4, wallet.holdE4)),
  };
}
