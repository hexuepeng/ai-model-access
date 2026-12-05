import { loadCatalog } from "@ama/catalog";
import { findAccountByEmail } from "../accounts";
import { clearCouponGuard, createCoupon, type CouponRate } from "../coupons";
import { deliverMessage, parseCategory } from "../messages";
import { systemClock } from "../app";
import { loadConfig, loadDotEnv } from "../config";
import { openDatabase, type Database } from "../db";
import { ApiProblem } from "../http";
import { deletePlatformKey, issuePlatformKey } from "../keys";
import { getWallet, toWalletView } from "../ledger";
import { readOutbox } from "../mailer";
import { refundTopupOrder, toTopupOrderView } from "../topups";
import { runLedgerDemo } from "./ledger-demo";

/** 运营命令: actions that have no developer-facing entry in 切片 A. */
const commands: Record<
  string,
  {
    usage: string;
    run(database: Database, args: string[]): void | Promise<void>;
  }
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
  "slow-call": {
    usage:
      "slow-call [秒数]   用有数据账户发起一次慢调用，期间钱包里能看到预占（需要 pnpm dev 正在运行，且模型由 mock 上游应答）",
    async run({ db }, [seconds = "8"]) {
      const config = loadConfig();
      const account = findAccountByEmail(db, "demo@practice.example");
      if (!account)
        throw new ApiProblem(
          404,
          "account_not_found",
          "请先运行 pnpm fixtures:load",
        );
      const model = loadCatalog(config.catalogPath).models.find(
        (entry) => entry.type === "chat",
      );
      if (!model)
        throw new ApiProblem(404, "model_not_found", "模型目录里没有对话模型");
      const show = (label: string) => {
        const { balance, hold, available } = toWalletView(
          getWallet(db, account.id),
        );
        console.log(
          `  ${label}  余额 ${balance.display}  预占 ${hold.display}  可用 ${available.display}`,
        );
      };
      // The plaintext of the fixture key is not kept anywhere, so the demo uses a key of its own.
      // Its large max_tokens makes the hold big enough to see at two decimals.
      const { key, secret } = issuePlatformKey(db, systemClock, {
        accountId: account.id,
        name: "slow-call-demo",
      });
      try {
        show("调用前");
        const pending = fetch(
          `http://localhost:${config.port}/v1/chat/completions`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${secret}`,
            },
            body: JSON.stringify({
              model: model.id,
              max_tokens: Math.min(64_000, model.contextWindow),
              messages: [
                {
                  role: "user",
                  content: `慢调用演示 mock-delay-ms=${Number(seconds) * 1000}`,
                },
              ],
            }),
          },
        ).catch(() => undefined);
        await new Promise((wait) => setTimeout(wait, 1500));
        show("调用中");
        const response = await pending;
        if (!response) {
          throw new ApiProblem(
            503,
            "api_not_running",
            `连不上 http://localhost:${config.port}，请先运行 pnpm dev`,
          );
        }
        console.log(`  模型应答 HTTP ${response.status}`);
        show("调用后");
      } finally {
        deletePlatformKey(db, systemClock, {
          accountId: account.id,
          publicId: key.publicId,
        });
      }
    },
  },
  outbox: {
    usage:
      "outbox <email>   查看本地发件箱里发给某个邮箱的邮件（验证码在这里）",
    run({ db }, [email]) {
      if (!email)
        throw new ApiProblem(400, "invalid_request", "请给出邮箱地址");
      const messages = readOutbox(db, email);
      if (!messages.length) console.log("本地发件箱里没有发给这个邮箱的邮件。");
      for (const message of messages.slice(0, 5)) {
        console.log(
          `${message.sentAt.toLocaleString("zh-CN")}  ${message.subject}`,
        );
        console.log(`  ${message.text}`);
      }
    },
  },
  "coupon-create": {
    usage:
      "coupon-create <码> <名称> <截止日期 YYYY-MM-DD> <折扣>   折扣为 9000（全部模型九折）或 ama-chat-standard=8500,ama-chat-lite=7000",
    run({ db }, [code, name, expires, spec]) {
      if (!code || !name || !expires || !spec) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "请给出兑换码、名称、截止日期和折扣",
        );
      }
      const rates: CouponRate[] = spec.includes("=")
        ? spec.split(",").map((part) => {
            const [modelId, payBps] = part.split("=");
            return { modelId: modelId!, payBps: Number(payBps) };
          })
        : [{ modelId: null, payBps: Number(spec) }];
      createCoupon(db, {
        code,
        name,
        expiresAt: new Date(`${expires}T23:59:59+08:00`),
        rates,
      });
      console.log(
        `已创建兑换码 ${code.toUpperCase()}（${name}），${expires} 前可兑换。`,
      );
    },
  },
  "message-send": {
    usage:
      "message-send <email> <类别> <标题> <正文>   类别为账户与资金、系统公告或安全通知",
    run({ db }, [email, category, title, ...body]) {
      const account = findAccountByEmail(db, email ?? "");
      if (!account)
        throw new ApiProblem(404, "account_not_found", "账户不存在");
      if (!category || !title || body.length === 0) {
        throw new ApiProblem(
          400,
          "invalid_request",
          "请给出邮箱、类别、标题和正文",
        );
      }
      const message = deliverMessage(db, systemClock, {
        accountId: account.id,
        category: parseCategory(category),
        title,
        body: body.join(" "),
      });
      console.log(
        `已向 ${email} 投递${message.categoryLabel}：${message.title}`,
      );
    },
  },
  "coupon-unlock": {
    usage: "coupon-unlock <email>   解除某个账户的兑换锁定或封禁",
    run({ db }, [email]) {
      const account = findAccountByEmail(db, email ?? "");
      if (!account)
        throw new ApiProblem(404, "account_not_found", "账户不存在");
      clearCouponGuard(db, account.id);
      console.log(`已解除 ${email} 的兑换锁定。`);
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
  await command.run(database, args);
} catch (error) {
  if (!(error instanceof ApiProblem)) throw error;
  console.error(`未执行：${error.message}（${error.code}）`);
  process.exitCode = 1;
} finally {
  database.close();
}
