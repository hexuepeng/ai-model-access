import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

const API = "http://127.0.0.1:8799";

test.beforeEach(resetFixture);

test("the six sign-off paths work on a loaded fixture", async ({ page }) => {
  await login(page, EMPTY);
  await openPage(page, "API 密钥");
  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  await page
    .getByRole("dialog", { name: "创建 API 密钥" })
    .getByRole("button", { name: "创建密钥" })
    .click();
  await expect(page.getByTestId("key-secret")).toBeVisible();
  await page.getByRole("button", { name: "我已保存" }).click();

  await page.request.post("/api/auth/logout");
  await login(page, DEMO);
  await openPage(page, "消息");
  await page.getByRole("button", { name: /模拟充值已到账/ }).click();
  await expect(page.getByTestId("message-body")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /模拟充值已到账/ }),
  ).toHaveAttribute("data-read", "true");

  await openPage(page, "充值");
  await page.getByRole("button", { name: "模拟充值" }).click();
  await page.getByRole("button", { name: "确认模拟支付" }).click();
  await expect(
    page.getByRole("dialog", { name: "模拟充值成功" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完成" }).click();

  await openPage(page, "优惠券");
  await page.getByLabel("兑换码").fill("PRAC-2026-DEMO90");
  await page.getByRole("button", { name: "立即兑换" }).click();
  await expect(page.getByRole("dialog", { name: "兑换成功" })).toContainText(
    "练习九折",
  );
  await page.getByRole("button", { name: "完成" }).click();

  await openPage(page, "用量与账单");
  const download = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出明细" }).click(),
  ]).then(([file]) => file);
  expect(download.suggestedFilename()).toMatch(
    /^用量明细-\d{4}-\d{2}-\d{2}\.csv$/,
  );

  await openPage(page, "账户设置");
  await page.getByRole("tab", { name: "登录与安全" }).click();
  const panel = page.getByRole("tabpanel", { name: "登录与安全" });
  await panel.getByLabel("当前密码").fill(DEMO.password);
  await panel.getByLabel("新密码", { exact: true }).fill("signoff-password");
  await panel.getByLabel("确认新密码").fill("signoff-password");
  await panel.getByRole("button", { name: "修改密码" }).click();
  await expect(page.getByRole("button", { name: "用户登录" })).toBeVisible();
  await page.getByLabel("邮箱").fill(DEMO.email);
  await page.getByLabel("密码").fill("signoff-password");
  await page.getByRole("button", { name: "用户登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "欢迎回来",
  );
});

test("both practice models answer with the fixture key, and an empty wallet is refused", async ({
  page,
}) => {
  const loaded = await (
    await fetch(`${API}/__e2e/reset`, { method: "POST" })
  ).json();
  expect(String(loaded.platformKeySecret).startsWith("sk-ama-")).toBe(true);
  for (const model of ["ama-chat-standard", "ama-chat-lite"]) {
    const response = await fetch(`${API}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${loaded.platformKeySecret}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "你好" }],
      }),
    });
    expect(response.status).toBe(200);
  }

  await login(page, EMPTY);
  const issued = await (
    await page.request.post("/api/keys", {
      data: { name: "empty-call" },
      headers: { "idempotency-key": "empty-call-key" },
    })
  ).json();
  const refused = await page.request.post(`${API}/v1/chat/completions`, {
    data: {
      model: "ama-chat-lite",
      messages: [{ role: "user", content: "你好" }],
    },
    headers: { authorization: `Bearer ${issued.secret}` },
  });
  expect(refused.status()).toBe(402);
});

test("the five signed-off screens use the navy and the primary blue", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".landing-hero")).toHaveCSS(
    "background-color",
    "rgb(11, 22, 54)",
  );
  await login(page, DEMO);
  for (const label of ["概览", "模型市场", "API 密钥", "充值"]) {
    await page
      .getByRole("navigation", { name: "控制台导航" })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(page.locator(".sidebar")).toBeVisible();
  }
  await expect(page.locator(".button.primary").first()).toHaveCSS(
    "background-color",
    "rgb(21, 94, 239)",
  );
});

test("the product surface has no placeholder copy, third-party docs, or foreign prefixes", () => {
  const roots = [
    join(import.meta.dirname, "../src"),
    join(import.meta.dirname, "../../../docs/fixtures.md"),
    join(import.meta.dirname, "../../../docs/operator-setup.md"),
    join(import.meta.dirname, "../../../docs/api.md"),
    join(import.meta.dirname, "../../../README.md"),
  ];
  const files: string[] = [];
  const walk = (path: string) => {
    if (!statSync(path).isDirectory()) {
      files.push(path);
      return;
    }
    for (const name of readdirSync(path)) walk(join(path, name));
  };
  for (const root of roots) walk(root);
  const text = files
    .filter((file) => /\.(md|tsx?|css)$/.test(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  expect(text).not.toContain("接口接入后");
  expect(text).not.toMatch(
    /wo\.link|platform\.openai\.com|docs\.openai\.com|cloud\.baidu\.com|qianfan\.baidu|wolink/i,
  );
  expect(text).not.toContain("WLK-");
  expect(text).not.toMatch(/\bWL\d/);
});
