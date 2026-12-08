import { expect, test, type Page } from "@playwright/test";
import { DEMO, mailedCode, openPage, resetFixture } from "./support";

const NEWCOMER = "newcomer@practice.example";

async function openForm(page: Page, link: "注册" | "忘记密码") {
  await page.goto("/");
  await page
    .getByRole("form", { name: "用户登录" })
    .getByRole("button", { name: link })
    .click();
}

async function sendCode(page: Page, email: string) {
  await page.getByLabel("邮箱").fill(email);
  await page.getByRole("button", { name: "发送验证码" }).click();
}

test.beforeEach(resetFixture);

test("the login form leads to registration and to password reset, and back", async ({
  page,
}) => {
  await openForm(page, "注册");
  await expect(page.getByRole("form", { name: "注册" })).toBeVisible();
  await page.getByRole("button", { name: "返回登录" }).click();
  await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();

  await page.getByRole("button", { name: "忘记密码" }).click();
  await expect(page.getByRole("form", { name: "重置密码" })).toBeVisible();
  await page.getByRole("button", { name: "返回登录" }).click();
  await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();
});

test("a visitor registers with an emailed code and lands in an empty console", async ({
  page,
}) => {
  await openForm(page, "注册");
  const form = page.getByRole("form", { name: "注册" });
  await form.getByLabel("密码").fill("a-new-password");

  await sendCode(page, NEWCOMER);

  await expect(
    form.getByRole("button", { name: /^\d+ 秒后可重新发送$/ }),
  ).toBeDisabled();
  await expect(form).toContainText("验证码已发送，10 分钟内有效");
  const tooSoon = await page.request.post("/api/auth/verification-codes", {
    data: { email: NEWCOMER, purpose: "register" },
  });
  expect(tooSoon.status()).toBe(429);

  await form.getByLabel("验证码").fill(await mailedCode(NEWCOMER));
  await form.getByRole("button", { name: "注册", exact: true }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，newcomer",
  );
  await openPage(page, "充值");
  await expect(page.getByTestId("wallet-kpi")).toHaveText([
    "余额¥ 0.00",
    "预占¥ 0.00",
    "可用¥ 0.00",
  ]);
  await expect(page.getByText("暂无充值记录")).toBeVisible();
});

test("a wrong code or a short password does not register anyone", async ({
  page,
}) => {
  await openForm(page, "注册");
  const form = page.getByRole("form", { name: "注册" });
  await sendCode(page, NEWCOMER);
  const code = await mailedCode(NEWCOMER);

  await form.getByLabel("密码").fill("short");
  await form.getByLabel("验证码").fill(code);
  await form.getByRole("button", { name: "注册", exact: true }).click();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("密码")).toHaveAttribute(
    "placeholder",
    "至少 8 个字符",
  );

  await form.getByLabel("密码").fill("a-new-password");
  await form.getByLabel("验证码").fill(code === "000000" ? "000001" : "000000");
  await form.getByRole("button", { name: "注册", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText(
    "验证码不正确或已过期，请重新获取",
  );
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);
});

test("an address that is already registered sees the same code notice and cannot sign up", async ({
  page,
}) => {
  await openForm(page, "注册");
  const form = page.getByRole("form", { name: "注册" });

  await sendCode(page, DEMO.email);

  await expect(form).toContainText("验证码已发送，10 分钟内有效");
  await expect(
    form.getByRole("button", { name: /^\d+ 秒后可重新发送$/ }),
  ).toBeDisabled();
  await form.getByLabel("密码").fill("a-new-password");
  await form.getByLabel("验证码").fill("000000");
  await form.getByRole("button", { name: "注册", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText(
    "验证码不正确或已过期，请重新获取",
  );
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);
});

test("a developer resets a forgotten password: the new one works and the old one does not", async ({
  page,
}) => {
  await openForm(page, "忘记密码");
  const form = page.getByRole("form", { name: "重置密码" });

  await sendCode(page, DEMO.email);
  await expect(form).toContainText("10 分钟内有效");
  await form.getByLabel("验证码").fill(await mailedCode(DEMO.email));
  await form.getByLabel("新密码").fill("a-reset-password");
  await form.getByRole("button", { name: "重置密码", exact: true }).click();

  const login = page.getByRole("form", { name: "用户登录" });
  await expect(login).toContainText("密码已重置，请用新密码登录");
  await login.getByLabel("邮箱").fill(DEMO.email);
  await login.getByLabel("密码").fill(DEMO.password);
  await login.getByRole("button", { name: "用户登录" }).click();
  await expect(login.getByRole("alert")).toHaveText("邮箱或密码不正确");

  await login.getByLabel("密码").fill("a-reset-password");
  await login.getByRole("button", { name: "用户登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "欢迎回来，练习开发者",
  );
});
