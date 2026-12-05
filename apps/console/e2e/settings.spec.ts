import { expect, test, type Page } from "@playwright/test";
import { DEMO, EMPTY, login, resetFixture } from "./support";

const TABS = ["基本资料", "实名认证", "登录与安全", "消息偏好"];

async function openSettings(page: Page, account = DEMO) {
  await login(page, account);
  await page
    .getByRole("navigation", { name: "控制台导航" })
    .getByRole("button", { name: "账户设置", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("账户设置");
}

test.beforeEach(resetFixture);

test("账户设置 has four sub-pages in order, switched without reloading", async ({
  page,
}) => {
  await openSettings(page);
  const tabs = page.getByRole("tablist", { name: "账户设置" }).getByRole("tab");

  await expect(tabs).toHaveText(TABS);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");

  await page.evaluate(
    () => ((window as unknown as { stillHere: boolean }).stillHere = true),
  );
  for (const name of [...TABS].reverse()) {
    await page.getByRole("tab", { name }).click();
    await expect(page.getByRole("tab", { name })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    await expect(page.getByRole("tabpanel")).not.toContainText(
      /接口接入后|暂未开放/,
    );
  }
  expect(
    await page.evaluate(
      () => (window as unknown as { stillHere: boolean }).stillHere,
    ),
  ).toBe(true);
});

test("基本资料 shows the logged-in account, read-only", async ({ page }) => {
  await openSettings(page);
  const account = await (await page.request.get("/api/account")).json();
  const profile = page.getByRole("tabpanel", { name: "基本资料" });

  await expect(profile.getByTestId("avatar")).toHaveText("练");
  await expect(profile.getByRole("definition")).toHaveText([
    "练习开发者",
    account.uid,
    "正常",
  ]);
  expect(account.uid).toMatch(/^[0-9a-f-]{36}$/);
  await expect(profile.locator("input, textarea, select, button")).toHaveCount(
    0,
  );
});

test("基本资料 follows whoever is logged in", async ({ page }) => {
  await openSettings(page, EMPTY);
  const account = await (await page.request.get("/api/account")).json();
  const profile = page.getByRole("tabpanel", { name: "基本资料" });

  await expect(profile.getByTestId("avatar")).toHaveText("空");
  await expect(profile.getByRole("definition")).toHaveText([
    "空态开发者",
    account.uid,
    "正常",
  ]);
});

test("实名认证 says honestly that real verification is a 商业门槛 and offers nothing to submit", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "实名认证" }).click();
  const panel = page.getByRole("tabpanel", { name: "实名认证" });

  await expect(panel.getByTestId("kyc-status")).toHaveText("未认证");
  await expect(panel).toContainText("真实实名认证属于商业门槛");
  await expect(panel).toContainText("练习环境未启用真实核验");
  await expect(panel).toContainText("不影响开票申请");
  await expect(panel).not.toContainText("已认证");
  await expect(
    panel.locator("input, textarea, select, button, form"),
  ).toHaveCount(0);
});
