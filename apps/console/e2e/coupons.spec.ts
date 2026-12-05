import { expect, test } from "@playwright/test";
import { EMPTY, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("rules are five lines, an empty code cannot be redeemed, and a valid code sticks", async ({
  page,
}) => {
  await login(page, EMPTY);
  await openPage(page, "优惠券");

  await expect(
    page.getByRole("list", { name: "使用规则" }).locator("li"),
  ).toHaveCount(5);
  await expect(
    page.getByText("折扣不叠加，结算时自动采用当前有效的最优折扣"),
  ).toBeVisible();
  await expect(page.getByText("兑换记录 0")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("WLK-");
  await expect(page.getByPlaceholder("PRAC-2026-DEMO90")).toBeVisible();
  await expect(page.getByRole("button", { name: "立即兑换" })).toBeDisabled();

  await page.getByLabel("兑换码").fill("PRAC-2026-DEMO90");
  await page.getByRole("button", { name: "立即兑换" }).click();
  const dialog = page.getByRole("dialog", { name: "兑换成功" });
  await expect(dialog).toContainText("练习九折");
  await expect(dialog).toContainText("全部模型 9 折");
  await dialog.getByRole("button", { name: "完成" }).click();
  await expect(page.getByRole("list", { name: "兑换记录" })).toContainText(
    "PRAC-2026-DEMO90",
  );

  await page.reload();
  await openPage(page, "优惠券");
  await expect(page.getByRole("list", { name: "兑换记录" })).toContainText(
    "练习九折",
  );
});

test("an invalid code is refused, and the third failure locks redemption", async ({
  page,
}) => {
  await login(page, EMPTY);
  await openPage(page, "优惠券");
  const input = page.getByLabel("兑换码");
  const submit = page.getByRole("button", { name: "立即兑换" });

  await input.fill("PRAC-NOPE");
  await submit.click();
  await expect(page.getByRole("alert")).toHaveText("兑换码无效");

  await submit.click();
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("兑换已锁定");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.reload();
  await openPage(page, "优惠券");
  await input.fill("PRAC-2026-DEMO90");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("兑换已锁定");
});

test("the redeem area stacks below 900px", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await login(page, EMPTY);
  await openPage(page, "优惠券");
  const box = page.locator(".coupon-redeem");
  const input = await box.locator("input").boundingBox();
  const button = await box.locator("button").boundingBox();
  expect(button!.y).toBeGreaterThan(input!.y + input!.height - 1);
});
