import { expect, test, type Page } from "@playwright/test";
import {
  DEMO,
  EMPTY,
  failOrder,
  login,
  openPage,
  resetFixture,
} from "./support";

const history = (page: Page) =>
  page.getByRole("table", { name: "充值历史" }).locator("tbody tr");
const payment = (page: Page) => page.getByRole("dialog", { name: "模拟支付" });
const balance = (page: Page) => page.getByTestId("wallet-kpi").first();

async function openTopup(page: Page, account = EMPTY) {
  await login(page, account);
  await openPage(page, "充值");
}

async function startOrder(page: Page) {
  await page.getByRole("button", { name: "模拟充值", exact: true }).click();
  await expect(payment(page)).toBeVisible();
  return payment(page).getByTestId("order-no").innerText();
}

test.beforeEach(resetFixture);

test("关闭订单 closes the order for good: it shows 已关闭 and offers no way to pay", async ({
  page,
}) => {
  await openTopup(page);
  const orderNo = await startOrder(page);

  await payment(page).getByRole("button", { name: "关闭订单" }).click();

  await expect(payment(page)).toHaveCount(0);
  await expect(page.getByText("订单已关闭")).toBeVisible();
  await expect(history(page).first()).toContainText(orderNo);
  await expect(history(page).first().getByTestId("order-status")).toHaveText(
    "已关闭",
  );
  await expect(history(page).first().getByRole("button")).toHaveCount(0);
  await expect(balance(page)).toHaveText("余额¥ 0.00");

  const confirm = await page.request.post(
    `/api/topup-orders/${orderNo}/confirm`,
    {
      headers: { "Idempotency-Key": "late-confirm" },
    },
  );
  expect(confirm.status()).toBe(409);
});

test("× only closes the dialog; 继续支付 reopens that same order and it can be paid", async ({
  page,
}) => {
  await openTopup(page);
  const orderNo = await startOrder(page);
  await payment(page)
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await expect(history(page).first().getByTestId("order-status")).toHaveText(
    "待支付",
  );

  await page.reload();
  await openPage(page, "充值");
  await history(page).first().getByRole("button", { name: "继续支付" }).click();

  await expect(payment(page).getByTestId("order-no")).toHaveText(orderNo);
  await payment(page).getByRole("button", { name: "确认模拟支付" }).click();
  await page
    .getByRole("dialog", { name: "模拟充值成功" })
    .getByRole("button", { name: "完成" })
    .click();
  await expect(history(page)).toHaveCount(1);
  await expect(history(page).first().getByTestId("order-status")).toHaveText(
    "成功",
  );
  await expect(history(page).first().getByRole("button")).toHaveCount(0);
  await expect(balance(page)).toHaveText("余额¥ 1,000.00");
});

test("every order state has its own label, and only 待支付 offers 继续支付", async ({
  page,
}) => {
  await openTopup(page, DEMO);

  await expect(history(page).getByTestId("order-status")).toHaveText([
    "待支付",
    "失败",
    "成功",
    "失败",
    "成功",
    "已关闭",
    "已退款",
    "成功",
  ]);
  await expect(page.getByRole("button", { name: "继续支付" })).toHaveCount(1);
  await expect(
    history(page).first().getByRole("button", { name: "继续支付" }),
  ).toBeVisible();
  const states = await history(page)
    .getByTestId("order-status")
    .evaluateAll((cells) =>
      cells.map((cell) => cell.getAttribute("data-status")),
    );
  expect(states).toEqual([
    "pending",
    "failed",
    "succeeded",
    "failed",
    "succeeded",
    "closed",
    "refunded",
    "succeeded",
  ]);

  const pendingNo = await history(page)
    .first()
    .locator("td")
    .first()
    .innerText();
  await failOrder(pendingNo);
  await page.reload();
  await openPage(page, "充值");
  await expect(history(page).first().getByTestId("order-status")).toHaveText(
    "失败",
  );
  await expect(page.getByRole("button", { name: "继续支付" })).toHaveCount(0);
});

test("微信支付 is an honest placeholder: not connected, nothing to scan, pointing to 模拟充值", async ({
  page,
}) => {
  await openTopup(page);
  const wechat = page.getByRole("region", { name: "微信支付" });

  await expect(wechat).toContainText("未接通（练习环境）");
  await expect(wechat).toContainText("没有接通真实的微信支付商户");
  await expect(wechat).toContainText("请使用模拟充值");
  await expect(
    wechat.getByRole("button", { name: "微信支付充值" }),
  ).toBeDisabled();
  await expect(wechat.locator("img, canvas, svg")).toHaveCount(0);
});

test("对公汇款 shows only our 待定 placeholders, each copyable, and cannot produce a credit", async ({
  page,
}) => {
  await openTopup(page);
  const remittance = page.getByRole("region", { name: "对公汇款" });

  await expect(remittance).toContainText("线下核实");
  await expect(remittance.getByRole("definition")).toHaveText([
    /我方法人名称（待定）/,
    /我方开户行（待定）/,
    /我方账号（待定）/,
  ]);
  await expect(remittance).toContainText("请勿向个人账户转账");
  await expect(remittance).toContainText("练习环境没有开通对公入账");
  await expect(
    remittance.getByRole("button", { name: /汇出|已汇款|认领/ }),
  ).toHaveCount(0);

  for (const [field, value] of [
    ["户名", "我方法人名称（待定）"],
    ["开户行", "我方开户行（待定）"],
    ["账号", "我方账号（待定）"],
  ]) {
    await remittance.getByRole("button", { name: `复制${field}` }).click();
    await expect(page.getByText(`${field}已复制`)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      value,
    );
  }
  await expect(page.locator("main")).not.toContainText(/塔歌|招商银行|支行/);
});
