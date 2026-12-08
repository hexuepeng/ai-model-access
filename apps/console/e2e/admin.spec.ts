import { expect, test } from "@playwright/test";
import { ADMIN, DEMO, login, resetFixture } from "./support";

test.beforeEach(async ({ page }) => {
  await resetFixture();
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function loginAdmin(page: import("@playwright/test").Page) {
  await page.goto("/admin");
  await page.getByLabel("邮箱").fill(ADMIN.email);
  await page.getByLabel("密码").fill(ADMIN.password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("运营概览");
}

test("the admin console shows real ledger, user, margin, and call-log data", async ({
  page,
}) => {
  await loginAdmin(page);
  await expect(page.getByTestId("admin-settled")).not.toContainText("¥ 0.00");
  await expect(
    page.getByRole("cell", { name: /练习沙箱/ }).first(),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("已开具");

  const nav = page.getByRole("navigation", { name: "管理后台导航" });
  await nav.getByRole("button", { name: "用户管理" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("用户管理");
  await expect(page.getByRole("button", { name: DEMO.email })).toBeVisible();

  await nav.getByRole("button", { name: "账单与毛利" }).click();
  await expect(page.getByTestId("margin-row").first()).toBeVisible();
  await expect(page.getByText("估算").first()).toBeVisible();

  await nav.getByRole("button", { name: "平台监控" }).click();
  await expect(page.getByTestId("call-log-row").first()).toBeVisible();
  await page.getByRole("tab", { name: "错误日志" }).click();
  await expect(page.getByText("练习/测试").first()).toBeVisible();
  await expect(page.getByText("还没有错误日志")).toHaveCount(0);

  await nav.getByRole("button", { name: "权限与审计" }).click();
  await expect(page.getByText("练习管理员")).toBeVisible();
});

test("a developer invoice application shows up for an operator to accept", async ({
  page,
}) => {
  await login(page, DEMO);
  const created = await page.evaluate(async () => {
    const key = () => crypto.randomUUID();
    const headerResponse = await fetch("/api/invoice-headers", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        "idempotency-key": key(),
      },
      body: JSON.stringify({
        kind: "personal",
        title: "练习个人",
        email: "billing@practice.example",
        isDefault: true,
      }),
    });
    const headerBody = await headerResponse.json();
    const applyResponse = await fetch("/api/invoice-applications", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        "idempotency-key": key(),
      },
      body: JSON.stringify({ headerId: headerBody.header.id, amount: "1.00" }),
    });
    return (await applyResponse.json()).application.applicationNo as string;
  });

  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page
    .getByRole("dialog", { name: "退出登录" })
    .getByRole("button", { name: "退出登录" })
    .click();

  await loginAdmin(page);
  await page
    .getByRole("navigation", { name: "管理后台导航" })
    .getByRole("button", { name: "发票处理" })
    .click();
  const row = page
    .getByTestId("admin-invoice-row")
    .filter({ hasText: created });
  await expect(row).toContainText(created);
  await expect(row).toContainText(DEMO.email);
  await expect(row).toContainText("未出票");
  await row.getByRole("button", { name: "受理" }).click();
  await expect(page.getByText("已更新申请")).toBeVisible();
  await expect(row).toContainText("已受理");
  await row.getByRole("button", { name: "提交税控" }).click();
  await expect(page.getByText("未出具税务发票")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("已开具");
});
