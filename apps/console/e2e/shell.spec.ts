import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { DEMO, login, resetFixture, setGateway } from "./support";

const PAGES = [
  ["概览", "欢迎回来，练习开发者"],
  ["模型市场", "模型市场"],
  ["API 密钥", "API 密钥"],
  ["用量与账单", "用量与账单"],
  ["充值", "充值"],
  ["发票", "发票"],
  ["优惠券", "优惠券"],
  ["消息", "消息"],
  ["账户设置", "账户设置"],
] as const;

test.beforeEach(resetFixture);

test("a wrong password stays on the form with an error; the right one enters the console and survives a reload", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("邮箱").fill(DEMO.email);
  await page.getByLabel("密码").fill("not-the-password");
  await page.getByRole("button", { name: "登录" }).click();

  await expect(page.getByRole("alert")).toHaveText("邮箱或密码不正确");
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);

  await page.getByLabel("密码").fill(DEMO.password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});

test("the sidebar lists the nine pages in order and each opens without reloading the page", async ({
  page,
}) => {
  await login(page);
  const nav = page.getByRole("navigation", { name: "控制台导航" });

  await expect(nav.getByRole("button")).toHaveText(
    PAGES.map(([label]) => label),
  );
  await expect(nav.locator("[data-separated]")).toHaveText("账户设置");

  await page.evaluate(
    () => ((window as unknown as { stillHere: boolean }).stillHere = true),
  );
  const url = page.url();
  for (const [label, heading] of [...PAGES].reverse()) {
    await nav.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(
      nav.getByRole("button", { name: label, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.locator("main")).not.toContainText("接口接入后");
  }
  expect(page.url()).toBe(url);
  expect(
    await page.evaluate(
      () => (window as unknown as { stillHere: boolean }).stillHere,
    ),
  ).toBe(true);

  await nav.getByRole("button", { name: "充值", exact: true }).click();
  await page.getByRole("button", { name: "AI 模型接入平台（暂名）" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});

test("系统状态 shows what the status API observes: normal, then an outage", async ({
  page,
}) => {
  await login(page);
  const status = page.getByRole("status", { name: "系统状态" });
  await expect(status).toHaveText("系统状态 正常");
  await expect(status).toHaveAttribute("data-state", "operational");

  await setGateway("down");
  await expect(async () => {
    await page.reload();
    await expect(status).toHaveText("系统状态 异常", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "down");
});

test("帮助 opens our own /docs in a new tab and leaves the console logged in", async ({
  page,
  baseURL,
}) => {
  await login(page);

  const [docs] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "帮助" }).click(),
  ]);

  expect(docs.url()).toBe(`${baseURL}/docs#help`);
  await expect(
    docs.getByRole("heading", { level: 2, name: "帮助" }),
  ).toBeVisible();
  await expect(docs.getByRole("heading", { level: 1 })).toHaveText(
    "帮助与接入文档",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});

test("访问官网 opens the public site in a new tab without ending the session", async ({
  page,
  baseURL,
}) => {
  await login(page);
  await page.getByRole("button", { name: "账户菜单" }).click();

  const [site] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("menuitem", { name: "访问官网" }).click(),
  ]);

  expect(site.url()).toBe(`${baseURL}/site`);
  await expect(site.getByRole("link", { name: "进入控制台" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});

test("退出登录 asks first in a real dialog, then ends the session for good", async ({
  page,
}) => {
  await login(page);
  const openLogout = async () => {
    await page.getByRole("button", { name: "账户菜单" }).click();
    await page.getByRole("menuitem", { name: "退出登录" }).click();
  };

  await openLogout();
  const dialog = page.getByRole("dialog", { name: "退出登录" });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toHaveCount(1);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );

  await openLogout();
  await dialog.getByRole("button", { name: "退出登录" }).click();

  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  await expect(page.getByText("已退出登录")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);
});

test("at 760px and below the sidebar is a 72px icon rail and all nine pages stay reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await login(page);
  const nav = page.getByRole("navigation", { name: "控制台导航" });

  expect((await page.locator("aside").boundingBox())?.width).toBe(72);
  for (const [label, heading] of PAGES) {
    await nav.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  }
});

test("design tokens are defined once: no colour is hard-coded outside tokens.css", () => {
  const files: string[] = [];
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(css|tsx?)$/.test(name) && name !== "tokens.css")
        files.push(path);
    }
  };
  walk(join(import.meta.dirname, "../src"));

  const offenders = files.filter((file) =>
    /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(readFileSync(file, "utf8")),
  );
  expect(offenders).toEqual([]);
});
