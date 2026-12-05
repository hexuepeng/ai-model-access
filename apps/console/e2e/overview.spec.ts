import { formatYuan } from "@ama/money";
import { expect, test } from "@playwright/test";
import { overviewFigures } from "../src/pages/OverviewPage";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("an empty account shows zero figures, and the quick-start actions are real", async ({
  page,
}) => {
  await login(page, EMPTY);
  await expect(page.locator(".eyebrow")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，空态开发者",
  );
  await expect(page.getByTestId("balance-kpi")).toContainText("¥ 0.00");
  await expect(page.getByTestId("balance-kpi")).toContainText("可用 ¥ 0.00");
  await expect(page.getByTestId("balance-kpi")).toContainText(
    "余额、预占和资金流水由平台实时计算",
  );
  await expect(page.getByTestId("spend-kpi")).toContainText("¥ 0.00");
  await expect(page.getByTestId("key-count")).toContainText("0");
  await expect(page.getByTestId("today-calls")).toContainText("0");
  await expect(page.getByText("暂无数据")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("接口接入后");

  const currency = page.getByText("人民币 (CNY)", { exact: true });
  await expect(currency).toHaveCSS("cursor", "default");
  expect(await currency.evaluate((node) => node.tagName)).toBe("P");

  await page.getByRole("button", { name: "复制代码" }).click();
  await expect(page.getByText("示例代码已复制")).toBeVisible();
  const sample = await page.evaluate(() => navigator.clipboard.readText());
  expect(sample).toContain(`${new URL(page.url()).origin}/v1/chat/completions`);
  expect(sample).toContain("ama-chat-standard");
  expect(sample).not.toMatch(/openai\.com|litellm|wolink|qianfan/i);

  await page.getByRole("button", { name: "更多示例" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("模型市场");

  await page
    .getByRole("navigation", { name: "控制台导航" })
    .getByRole("button", { name: "概览", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "欢迎回来",
  );
  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  await page
    .getByRole("dialog", { name: "创建 API 密钥" })
    .getByRole("button", { name: "创建密钥" })
    .click();
  await page
    .getByRole("dialog", { name: "密钥已创建" })
    .getByRole("button", { name: "我已保存" })
    .click();
  await openPage(page, "API 密钥");
  await expect(page.getByText("production-api")).toBeVisible();

  await page
    .getByRole("navigation", { name: "控制台导航" })
    .getByRole("button", { name: "概览", exact: true })
    .click();
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "查看接入文档" }).click();
  const docs = await popup;
  await expect(docs).toHaveURL(/\/docs/);
  expect(docs.url()).not.toMatch(/wo\.link|openai\.com|qianfan/i);
  await expect(
    docs.getByRole("heading", { level: 2, name: "接入文档" }),
  ).toBeVisible();
});

test("a funded account's figures match the wallet and the settled calls", async ({
  page,
}) => {
  await login(page, DEMO);
  const wallet = await (await page.request.get("/api/wallet")).json();
  const calls = (await (await page.request.get("/api/calls")).json()).calls;
  const keys = (await (await page.request.get("/api/keys")).json()).keys;
  const figures = overviewFigures(calls);

  await expect(page.getByTestId("balance-kpi")).toContainText(
    wallet.balance.display,
  );
  await expect(page.getByTestId("balance-kpi")).toContainText(
    `可用 ¥ ${wallet.available.display}`,
  );
  await expect(page.getByTestId("spend-kpi")).toContainText(
    `¥ ${formatYuan(figures.monthE4)}`,
  );
  await expect(page.getByTestId("spend-kpi")).toContainText(
    `累计消费 ¥ ${formatYuan(figures.totalE4)}`,
  );
  await expect(page.getByTestId("key-count")).toContainText(
    String(keys.length),
  );
  await expect(page.getByTestId("today-calls")).toContainText(
    String(figures.todayCount),
  );
  await expect(
    page.getByTestId("overview-chart").locator(".usage-bar"),
  ).toHaveCount(figures.days.length);
  await expect(page.getByTestId("overview-status")).toContainText("正常");
});

test("the overview stacks to one column below 1100px", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await login(page, EMPTY);
  const boxes = await page.locator(".overview-grid section").all();
  const first = await boxes[0]!.boundingBox();
  const second = await boxes[1]!.boundingBox();
  expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1);
});
