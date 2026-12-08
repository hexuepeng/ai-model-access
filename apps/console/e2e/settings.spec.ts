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

test("changing the password requires every field, then the new password is the only one that works", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "登录与安全" }).click();
  const panel = page.getByRole("tabpanel", { name: "登录与安全" });
  const submit = panel.getByRole("button", { name: "修改密码" });
  await expect(panel.getByPlaceholder("至少 8 个字符")).toBeVisible();
  await expect(submit).toBeDisabled();

  let posted = 0;
  await page.route("**/api/account/password", (route) => {
    posted += 1;
    return route.continue();
  });
  await panel.getByLabel("当前密码").fill(DEMO.password);
  await panel.getByLabel("新密码", { exact: true }).fill("short");
  await panel.getByLabel("确认新密码").fill("short");
  await submit.click();
  await expect(panel.getByRole("alert")).toHaveText("密码至少 8 个字符");
  expect(posted).toBe(0);

  await panel
    .getByLabel("新密码", { exact: true })
    .fill("replacement-password");
  await panel.getByLabel("确认新密码").fill("different-password");
  await submit.click();
  await expect(panel.getByRole("alert")).toHaveText("两次输入的新密码不一致");
  expect(posted).toBe(0);

  await panel.getByLabel("当前密码").fill("not-the-password");
  await panel.getByLabel("确认新密码").fill("replacement-password");
  await submit.click();
  await expect(panel.getByRole("alert")).toHaveText("当前密码不正确");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("账户设置");

  await panel.getByLabel("当前密码").fill(DEMO.password);
  await submit.click();
  await expect(page.getByRole("status", { name: "提示" })).toContainText(
    "密码已修改，请重新登录",
  );
  await expect(page.getByRole("button", { name: "用户登录" })).toBeVisible();

  await page.getByLabel("邮箱").fill(DEMO.email);
  await page.getByLabel("密码").fill("replacement-password");
  await page.getByRole("button", { name: "用户登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "欢迎回来",
  );

  await page.request.post("/api/auth/logout");
  await page.goto("/");
  await page.getByLabel("邮箱").fill(DEMO.email);
  await page.getByLabel("密码").fill(DEMO.password);
  await page.getByRole("button", { name: "用户登录" }).click();
  await expect(page.getByRole("alert")).toContainText("邮箱或密码不正确");
  await expect(page.getByRole("button", { name: "用户登录" })).toBeVisible();
});

test("message preferences save on the server, and the other channels stay closed", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "消息偏好" }).click();
  const panel = page.getByRole("tabpanel", { name: "消息偏好" });
  await expect(panel).toContainText("系统公告与安全通知不受这个开关影响");
  await expect(panel).not.toContainText("接口接入后");
  await expect(panel.getByRole("switch", { name: "站内消息" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(panel.getByRole("button", { name: "即将开放" })).toHaveCount(2);
  for (const button of await panel
    .getByRole("button", { name: "即将开放" })
    .all()) {
    await expect(button).toBeDisabled();
  }

  await panel.getByRole("switch", { name: "站内消息" }).click();
  await panel.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("status", { name: "提示" })).toContainText(
    "消息偏好已保存",
  );

  await page.reload();
  await page
    .getByRole("navigation", { name: "控制台导航" })
    .getByRole("button", { name: "账户设置", exact: true })
    .click();
  await page.getByRole("tab", { name: "消息偏好" }).click();
  await expect(page.getByRole("switch", { name: "站内消息" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
});

test("实名认证 says honestly that real verification is a 商业门槛 and offers nothing to submit", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "实名认证" }).click();
  const panel = page.getByRole("tabpanel", { name: "实名认证" });

  await expect(panel.getByTestId("kyc-status")).toHaveText("未认证");
  await expect(panel.getByTestId("kyc-practice-note")).toContainText(
    "练习/测试",
  );
  await expect(panel.getByTestId("kyc-practice-note")).toContainText(
    "不是正式实名结论",
  );
  await expect(panel).toContainText("真实实名认证属于商业门槛");
  await expect(panel).toContainText("练习环境未启用真实核验");
  await expect(panel).toContainText("不影响开票申请");
  await expect(panel).not.toContainText("已认证");
  await expect(
    panel.locator("input, textarea, select, button, form"),
  ).toHaveCount(0);
});
