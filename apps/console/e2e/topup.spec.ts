import { expect, test, type Page } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

const kpis = (page: Page) => page.getByTestId("wallet-kpi");
const history = (page: Page) =>
  page.getByRole("table", { name: "充值历史" }).locator("tbody tr");
const otherAmount = (page: Page) => page.getByLabel("其他金额");
const submit = (page: Page) =>
  page.getByRole("button", { name: "模拟充值", exact: true });

async function openTopup(page: Page, account = EMPTY) {
  await login(page, account);
  await openPage(page, "充值");
}

async function walletFromApi(page: Page) {
  const wallet = await (await page.request.get("/api/wallet")).json();
  return [wallet.balance, wallet.hold, wallet.available];
}

test.beforeEach(resetFixture);

test("the wallet figures come from the ledger: 余额, 预占 and 可用, with 可用 = 余额 − 预占", async ({
  page,
}) => {
  await openTopup(page, DEMO);
  const [balance, hold, available] = await walletFromApi(page);

  await expect(kpis(page)).toHaveText([
    `余额¥ ${balance.display}`,
    `预占¥ ${hold.display}`,
    `可用¥ ${available.display}`,
  ]);
  expect(available.amountE4).toBe(balance.amountE4 - hold.amountE4);
  expect(balance.display).toBe("983.44");
  await expect(
    page.getByText("余额、预占和资金流水由平台实时计算"),
  ).toBeVisible();
  await expect(history(page)).toHaveCount(4);
  await expect(history(page).last()).toContainText("成功");
  await expect(history(page).last()).toContainText("¥ 1,000.00");
});

test("quick amounts and 其他金额 stay in sync; ¥1000 is the default", async ({
  page,
}) => {
  await openTopup(page);
  const quick = page
    .getByRole("group", { name: "充值金额" })
    .getByRole("button");

  await expect(quick).toHaveText(["¥100", "¥500", "¥1000", "¥5000"]);
  await expect(quick.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(otherAmount(page)).toHaveValue("1000");

  await quick.nth(1).click();
  await expect(otherAmount(page)).toHaveValue("500");
  await otherAmount(page).fill("100");
  await expect(quick.nth(0)).toHaveAttribute("aria-pressed", "true");
  await otherAmount(page).fill("250.5");
  await expect(
    page
      .getByRole("group", { name: "充值金额" })
      .locator('[aria-pressed="true"]'),
  ).toHaveCount(0);
  await expect(submit(page)).toBeEnabled();
});

test("an amount must be above zero with at most two decimals, or it cannot be submitted", async ({
  page,
}) => {
  await openTopup(page);

  for (const bad of ["0", "-5", "abc", "1.234", "", "1000000.01"]) {
    await otherAmount(page).fill(bad);
    await expect(submit(page)).toBeDisabled();
    await expect(page.getByRole("alert")).toContainText("金额");
  }
  await otherAmount(page).fill("88.80");
  await expect(submit(page)).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a simulated top-up credits the ledger: success feedback, figures and history change, and it all survives reload and re-login", async ({
  page,
}) => {
  await openTopup(page);
  await expect(kpis(page)).toHaveText([
    "余额¥ 0.00",
    "预占¥ 0.00",
    "可用¥ 0.00",
  ]);
  await expect(history(page)).toHaveCount(0);
  await expect(page.getByText("暂无充值记录")).toBeVisible();

  await page
    .getByRole("group", { name: "充值金额" })
    .getByRole("button", { name: "¥500", exact: true })
    .click();
  await submit(page).click();

  const payment = page.getByRole("dialog", { name: "模拟支付" });
  await expect(payment).toContainText("练习环境 · 模拟支付，不会产生真实扣款");
  await expect(payment).toContainText("¥ 500.00");
  const orderNo = await payment.getByTestId("order-no").innerText();
  expect(orderNo).toMatch(/^SIM[0-9A-Z]+$/);
  await expect(payment.locator("img, canvas, svg")).toHaveCount(0);
  await expect(history(page).first()).toContainText("待支付");

  await payment.getByRole("button", { name: "确认模拟支付" }).dblclick();

  const success = page.getByRole("dialog", { name: "模拟充值成功" });
  await expect(success).toContainText("这是练习环境的模拟充值");
  await expect(success).toContainText("¥ 500.00");
  await success.getByRole("button", { name: "完成" }).click();

  const expectCredited = async () => {
    await expect(kpis(page)).toHaveText([
      "余额¥ 500.00",
      "预占¥ 0.00",
      "可用¥ 500.00",
    ]);
    await expect(history(page)).toHaveCount(1);
    await expect(history(page).first()).toContainText(orderNo);
    await expect(history(page).first()).toContainText("¥ 500.00");
    await expect(history(page).first()).toContainText("成功");
  };
  await expectCredited();
  expect((await walletFromApi(page)).map((money) => money.amountE4)).toEqual([
    5_000_000, 0, 5_000_000,
  ]);
  const { entries } = await (
    await page.request.get("/api/ledger/entries")
  ).json();
  expect(entries.map((entry: { action: string }) => entry.action)).toEqual([
    "credit",
  ]);

  await page.reload();
  await openPage(page, "充值");
  await expectCredited();

  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "退出登录" })
    .click();
  await openTopup(page);
  await expectCredited();
});

test("closing the payment dialog with × credits nothing and leaves the order 待支付", async ({
  page,
}) => {
  await openTopup(page);
  await submit(page).dblclick();
  const payment = page.getByRole("dialog", { name: "模拟支付" });
  await expect(payment).toBeVisible();

  await payment.getByRole("button", { name: "关闭", exact: true }).click();

  await expect(payment).toHaveCount(0);
  await expect(history(page)).toHaveCount(1);
  await expect(history(page).first()).toContainText("待支付");
  await expect(kpis(page).first()).toHaveText("余额¥ 0.00");
});

test("the page says it is a simulation, never that real money was received, and stacks its cards on narrow screens", async ({
  page,
}) => {
  await openTopup(page);

  await expect(page.locator("main")).toContainText("练习环境");
  await expect(page.locator("main")).toContainText("不收取真实资金");
  await expect(page.locator("main")).not.toContainText(
    /支付成功|已到账|已收款/,
  );

  const cards = page.locator(".funding-grid > *");
  const sideBySide = await Promise.all([
    cards.nth(0).boundingBox(),
    cards.nth(1).boundingBox(),
  ]);
  expect(sideBySide[0]!.y).toBe(sideBySide[1]!.y);
  await page.setViewportSize({ width: 1000, height: 900 });
  const stacked = await Promise.all([
    cards.nth(0).boundingBox(),
    cards.nth(1).boundingBox(),
  ]);
  expect(stacked[1]!.y).toBeGreaterThan(stacked[0]!.y + stacked[0]!.height - 1);
});
