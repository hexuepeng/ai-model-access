import { expect, test, type Page } from "@playwright/test";
import {
  login,
  openPage,
  resetFixture,
  setCatalog,
  setGateway,
} from "./support";

async function openMarket(page: Page) {
  await login(page);
  await openPage(page, "模型市场");
}

const rows = (page: Page) =>
  page.getByRole("list", { name: "模型列表" }).getByRole("listitem");

test.beforeEach(resetFixture);

test("the market lists the 模型目录 with name, provider · 调用标识, tags, context, price and status", async ({
  page,
}) => {
  await openMarket(page);

  await expect(page.getByTestId("model-count")).toHaveText("显示 2 / 2");
  await expect(rows(page)).toHaveCount(2);
  const standard = rows(page).first();
  await expect(standard).toContainText("练习对话 · 标准");
  await expect(standard).toContainText("练习上游甲 · ama-chat-standard");
  await expect(standard).toContainText("长上下文");
  await expect(standard).toContainText("128K");
  await expect(standard).toContainText("输入 ¥4.00");
  await expect(standard).toContainText("输出 ¥16.00");
  await expect(standard.getByTestId("model-status")).toHaveText("可调用");
  await expect(standard.getByTestId("discount-badge")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(
    /wolink|千帆|openai|gpt/i,
  );
});

test("search matches the model name, the 调用标识 or the provider, and the count follows", async ({
  page,
}) => {
  await openMarket(page);
  const search = page.getByPlaceholder("搜索模型、调用标识或供应商");

  for (const [query, expected] of [
    ["轻量", "练习对话 · 轻量"],
    ["ama-chat-standard", "练习对话 · 标准"],
    ["上游乙", "练习对话 · 轻量"],
  ]) {
    await search.fill(query!);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(expected!);
    await expect(page.getByTestId("model-count")).toHaveText("显示 1 / 2");
  }

  await search.fill("没有这个模型");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByTestId("model-count")).toHaveText("显示 0 / 2");
  await expect(page.getByText("没有匹配的模型")).toBeVisible();
});

test("type and provider filters are built from the catalog: a new type and provider appear on their own", async ({
  page,
}) => {
  await openMarket(page);
  const types = page
    .getByRole("group", { name: "模型类型" })
    .getByRole("button");
  const provider = page.getByRole("combobox", { name: "供应商" });
  await expect(types).toHaveText(["全部", "对话"]);
  await expect(provider.getByRole("option")).toHaveText([
    "全部供应商",
    "练习上游甲",
    "练习上游乙",
  ]);

  await setCatalog("with-embedding");
  await page.reload();
  await openPage(page, "模型市场");

  await expect(types).toHaveText(["全部", "对话", "向量"]);
  await expect(provider.getByRole("option")).toHaveText([
    "全部供应商",
    "练习上游甲",
    "练习上游乙",
    "练习上游丙",
  ]);
  await types.filter({ hasText: "向量" }).click();
  await expect(page.getByTestId("model-count")).toHaveText("显示 1 / 3");
  await expect(rows(page).first()).toContainText("练习向量 · 小型");

  await types.filter({ hasText: "全部" }).click();
  await provider.selectOption("练习上游乙");
  await expect(page.getByTestId("model-count")).toHaveText("显示 1 / 3");
  await expect(rows(page).first()).toContainText("练习对话 · 轻量");
});

test("an empty catalog says so", async ({ page }) => {
  await setCatalog("empty");
  await openMarket(page);

  await expect(page.getByText("暂无可调用模型")).toBeVisible();
  await expect(page.getByTestId("model-count")).toHaveText("显示 0 / 0");
});

test("a model the gateway cannot route is not shown as 可调用", async ({
  page,
}) => {
  await setGateway("down");
  await login(page);

  await expect(async () => {
    await page.reload();
    await openPage(page, "模型市场");
    await expect(rows(page).first().getByTestId("model-status")).toHaveText(
      "暂不可用",
      { timeout: 1000 },
    );
  }).toPass({ timeout: 15_000 });
  await expect(page.getByTestId("model-status")).toHaveText([
    "暂不可用",
    "暂不可用",
  ]);
});

test("a row opens the detail dialog, which matches the catalog and copies the 调用标识", async ({
  page,
}) => {
  await openMarket(page);
  await rows(page)
    .first()
    .getByRole("button", { name: /练习对话 · 标准/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "练习对话 · 标准" });

  await expect(dialog.getByRole("definition")).toHaveText([
    "练习上游甲",
    "对话",
    "ama-chat-standard",
    "128,000 Token",
    "不支持",
    "平台目录价",
    "可调用",
    "当前没有适用的折扣，按目录价计费",
    "¥4.00 / 百万 Token",
    "¥16.00 / 百万 Token",
  ]);
  await expect(dialog.getByRole("link")).toHaveCount(0);

  await dialog.getByRole("button", { name: "复制调用标识" }).click();
  await expect(
    page.getByText("调用标识已复制：ama-chat-standard"),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "ama-chat-standard",
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await rows(page)
    .nth(1)
    .getByRole("button", { name: /练习对话 · 轻量/ })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("at 760px and below a row keeps its icon, main info and arrow; the status column is hidden", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await openMarket(page);
  const row = rows(page).first();

  await expect(row).toContainText("练习对话 · 标准");
  await expect(row.getByTestId("model-status")).toBeHidden();
  await expect(row.getByTestId("model-price")).toBeHidden();
  await expect(row.getByTestId("model-arrow")).toBeVisible();
});
