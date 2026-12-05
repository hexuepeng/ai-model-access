import { findAccountByEmail } from "../accounts";
import { systemClock } from "../app";
import { loadConfig, loadDotEnv } from "../config";
import { openDatabase, type Database } from "../db";
import { ApiProblem } from "../http";
import { refundTopupOrder, toTopupOrderView } from "../topups";
import { runLedgerDemo } from "./ledger-demo";

/** 运营命令: actions that have no developer-facing entry in 切片 A. */
const commands: Record<
  string,
  { usage: string; run(database: Database, args: string[]): void }
> = {
  "ledger-demo": {
    usage:
      "ledger-demo [email]   逐步演示预占 → 结算、预占 → 释放，并打印钱包三量",
    run({ db }, [email = "demo@practice.example"]) {
      const account = findAccountByEmail(db, email);
      if (!account)
        throw new ApiProblem(404, "account_not_found", `账户不存在：${email}`);
      console.log(`账户 ${email}`);
      for (const { label, wallet } of runLedgerDemo(
        db,
        systemClock,
        account.id,
      )) {
        const { balance, hold, available } = wallet;
        console.log(
          `  ${label.padEnd(18, "　")} 余额 ${balance.display}  预占 ${hold.display}  可用 ${available.display}`,
        );
      }
    },
  },
  "refund-topup": {
    usage: "refund-topup <orderNo>   对一张成功的充值单做模拟退款",
    run({ db }, [orderNo]) {
      if (!orderNo)
        throw new ApiProblem(400, "invalid_request", "请给出充值单号");
      const order = toTopupOrderView(
        refundTopupOrder(db, systemClock, { orderNo }),
      );
      console.log(
        `充值单 ${order.orderNo} 金额 ${order.amount.display} 状态 ${order.status}`,
      );
    },
  },
};

const [name = "", ...args] = process.argv.slice(2);
const command = commands[name];
if (!command) {
  console.error(
    "用法：pnpm ops <命令>\n" +
      Object.values(commands)
        .map((c) => `  ${c.usage}`)
        .join("\n"),
  );
  process.exit(1);
}

loadDotEnv();
const database = openDatabase(loadConfig().databasePath);
try {
  command.run(database, args);
} catch (error) {
  if (!(error instanceof ApiProblem)) throw error;
  console.error(`未执行：${error.message}（${error.code}）`);
  process.exitCode = 1;
} finally {
  database.close();
}
