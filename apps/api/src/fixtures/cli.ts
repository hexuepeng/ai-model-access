import { loadCatalog } from "@ama/catalog";
import { loadConfig, loadDotEnv } from "../config";
import { openDatabase } from "../db";
import { loadFixtures, resetFixtures } from "./index";

const commands = { load: loadFixtures, reset: resetFixtures };
const command = process.argv[2];

if (command !== "load" && command !== "reset") {
  console.error("Usage: fixtures <load|reset>");
  process.exit(1);
}

if (command === "reset") {
  console.log(
    "警告：将删除目标数据库中的全部表并按迁移重建，然后重新加载练习夹具。仅用于练习环境，不能用于生产。",
  );
}

loadDotEnv();
const config = loadConfig();
const database = openDatabase(config.databasePath);
const result = commands[command](database, {
  password: config.fixtureAccountPassword,
  catalog: loadCatalog(config.catalogPath),
});
database.close();

console.log(`数据库：${config.databasePath}`);
console.log(
  result.created ? "练习夹具已加载。" : "练习夹具此前已加载，未做任何改动。",
);
for (const account of result.accounts) {
  console.log(
    `  ${account.role}  ${account.email}  ${account.displayName}  UID ${account.uid}`,
  );
}
if (result.platformKeySecret) {
  console.log(
    `有数据账户的平台密钥（明文仅显示这一次）：${result.platformKeySecret}`,
  );
}
if (result.generatedPassword) {
  console.log(
    `练习账户密码（随机生成，仅显示这一次）：${result.generatedPassword}`,
  );
} else if (result.created) {
  console.log("练习账户密码：取自环境变量 FIXTURE_ACCOUNT_PASSWORD。");
} else {
  console.log("密码未变。需要恢复到初始状态时运行 pnpm fixtures:reset。");
}
