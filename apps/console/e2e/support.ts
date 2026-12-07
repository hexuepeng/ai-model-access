import { expect, type Page } from "@playwright/test";

export const DEMO = {
  email: "demo@practice.example",
  password: "e2e-practice-password",
};
export const EMPTY = {
  email: "empty@practice.example",
  password: "e2e-practice-password",
};
export const ADMIN = {
  email: "admin@practice.example",
  password: "e2e-practice-password",
};

const API = "http://127.0.0.1:8799";

/** Puts the database back to the freshly loaded practice fixture. */
export async function resetFixture() {
  await fetch(`${API}/__e2e/reset`, { method: "POST" });
}

/** Switches the stand-in 推理网关 on or off. */
export async function setGateway(state: "up" | "down") {
  await fetch(`${API}/__e2e/gateway/${state}`, { method: "POST" });
}

export async function login(page: Page, account = DEMO) {
  await page.goto("/");
  await page.getByLabel("邮箱").fill(account.email);
  await page.getByLabel("密码").fill(account.password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "欢迎回来",
  );
}

/** Swaps the 模型目录 the API serves: the practice one, an empty one, or one with an extra type and provider. */
export async function setCatalog(
  variant: "practice" | "empty" | "with-embedding",
) {
  await fetch(`${API}/__e2e/catalog/${variant}`, { method: "POST" });
}

export async function openPage(page: Page, label: string) {
  await page
    .getByRole("navigation", { name: "控制台导航" })
    .getByRole("button", { name: label, exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(label);
}

/** Marks an order 失败 behind the app's back; see the note in e2e/server.ts. */
export async function failOrder(orderNo: string) {
  await fetch(`${API}/__e2e/fail-order/${orderNo}`, { method: "POST" });
}

/** The verification code in the newest message the practice mailer holds for an address. */
export async function mailedCode(email: string): Promise<string> {
  const { messages } = await (
    await fetch(`${API}/__e2e/outbox/${encodeURIComponent(email)}`)
  ).json();
  const code = messages[0]?.text.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error(`no code was mailed to ${email}`);
  return code;
}
