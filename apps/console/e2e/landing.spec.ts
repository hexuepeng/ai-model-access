import { expect, test } from "@playwright/test";
import { DEMO, login, resetFixture } from "./support";

const NAVY = "rgb(11, 22, 54)";
const WHITE = "rgb(255, 255, 255)";
const BLUE = "rgb(21, 94, 239)";
const BLUE_HOVER = "rgb(0, 78, 235)";

const background = (selector: string) => (element: Element) =>
  getComputedStyle(element).backgroundColor;

test.beforeEach(resetFixture);

test("the public home is half navy marketing, half white login form", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const marketing = page.getByRole("region", { name: "产品介绍" });
  const form = page.getByRole("form", { name: "用户登录" });

  expect(await marketing.evaluate(background(""))).toBe(NAVY);
  expect(await page.locator(".landing-form").evaluate(background(""))).toBe(
    WHITE,
  );
  const [left, right] = await Promise.all([
    marketing.boundingBox(),
    page.locator(".landing-form").boundingBox(),
  ]);
  expect(Math.abs(left!.width - right!.width)).toBeLessThanOrEqual(2);
  expect(left!.x).toBe(0);

  await expect(form.getByLabel("邮箱")).toBeVisible();
  await expect(form.getByLabel("密码")).toBeVisible();
  const submit = form.getByRole("button", { name: "用户登录" });
  expect(await submit.evaluate(background(""))).toBe(BLUE);
  await submit.hover();
  await expect.poll(() => submit.evaluate(background(""))).toBe(BLUE_HOVER);
});

test("the marketing copy is our own: the working title, and none of the reference site's wording", async ({
  page,
}) => {
  await page.goto("/");
  const marketing = page.getByRole("region", { name: "产品介绍" });

  await expect(marketing).toContainText("AI 模型接入平台（暂名）");
  await expect(marketing.getByRole("heading", { level: 1 })).toHaveText(
    "一把密钥，按量调用多个模型",
  );
  await expect(marketing).toContainText("练习项目");
  await expect(page.locator("body")).not.toContainText(
    /UNIFIED AI ACCESS|连接模型，把复杂留给平台|wolink|千帆/i,
  );
  await expect(page.locator("img")).toHaveCount(0);
});

test("the right credentials enter the console with its nine pages", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("邮箱").fill(DEMO.email);
  await page.getByLabel("密码").fill(DEMO.password);
  await page.getByRole("button", { name: "用户登录" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }).getByRole("button"),
  ).toHaveCount(9);
});

for (const [name, email, password] of [
  ["a wrong password", DEMO.email, "not-the-password"],
  ["an email that is not registered", "nobody@practice.example", DEMO.password],
]) {
  test(`${name} stays on the form with a clear error and never enters the console`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByLabel("邮箱").fill(email!);
    await page.getByLabel("密码").fill(password!);
    await page.getByRole("button", { name: "用户登录" }).click();

    await expect(page.getByRole("alert")).toHaveText("邮箱或密码不正确");
    await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "控制台导航" }),
    ).toHaveCount(0);
    await expect(page.getByLabel("邮箱")).toHaveValue(email!);
  });
}

test("访问官网 shows the same home to a logged-in developer, with a way back that keeps the session", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "账户菜单" }).click();
  const [site] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("menuitem", { name: "访问官网" }).click(),
  ]);

  await expect(site.getByRole("region", { name: "产品介绍" })).toBeVisible();
  await expect(site.getByRole("form", { name: "用户登录" })).toHaveCount(0);
  await expect(site.getByText("已登录：练习开发者")).toBeVisible();
  await site.getByRole("link", { name: "进入控制台" }).click();
  await expect(site.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});

test("after logging out the home shows the login form again, and the console needs a new login", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "账户菜单" }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "退出登录" })
    .click();

  await expect(page.getByRole("region", { name: "产品介绍" })).toBeVisible();
  await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);
});

test("on a phone-width screen the form is still usable", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await login(page);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});
