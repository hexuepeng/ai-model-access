import { randomUUID } from "node:crypto";
import { parseYuan } from "@ama/money";
import type { Clock } from "../app";
import type { Db } from "../db";
import { getWallet, release, reserve, settle, toWalletView } from "../ledger";

export interface LedgerDemoStep {
  label: string;
  wallet: ReturnType<typeof toWalletView>;
}

/**
 * Walks one account through 调用预占 → 结算 and 调用预占 → 释放 with real 账本动作,
 * recording the wallet after each step. It spends ¥3.20 of the account's practice 余额.
 */
export function runLedgerDemo(
  db: Db,
  clock: Clock,
  accountId: number,
): LedgerDemoStep[] {
  const steps: LedgerDemoStep[] = [];
  const snapshot = (label: string) =>
    steps.push({ label, wallet: toWalletView(getWallet(db, accountId)) });
  const settledCall = `demo-${randomUUID()}`;
  const releasedCall = `demo-${randomUUID()}`;

  snapshot("开始");
  reserve(db, clock, {
    accountId,
    callId: settledCall,
    amountE4: parseYuan("5"),
  });
  snapshot("调用预占 5.00");
  settle(db, clock, {
    accountId,
    callId: settledCall,
    chargeE4: parseYuan("3.2"),
  });
  snapshot("结算 实际费用 3.20");
  reserve(db, clock, {
    accountId,
    callId: releasedCall,
    amountE4: parseYuan("2"),
  });
  snapshot("调用预占 2.00");
  release(db, clock, { accountId, callId: releasedCall });
  snapshot("释放");
  return steps;
}
