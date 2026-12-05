import { expect, test, type Page } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

const rows = (page: Page) =>
  page.getByRole("list", { name: "API 密钥" }).getByRole("listitem");
const dialog = (page: Page) => page.getByRole("dialog");

async function openKeys(page: Page, account = EMPTY) {
  await login(page, account);
  await openPage(page, "API 密钥");
}

test.beforeEach(resetFixture);

test("the page keeps the one-time warning, and an account with no keys offers only creation", async ({
  page,
}) => {
  await openKeys(page);

  await expect(page.getByText("密钥明文仅展示一次")).toBeVisible();
  await expect(page.getByText("还没有 API 密钥")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "创建 API 密钥" })).toHaveCount(
    1,
  );
});

test("cancelling the dialog, by button or by ×, stores nothing", async ({
  page,
}) => {
  await openKeys(page);

  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  const create = dialog(page);
  await expect(
    create.getByRole("heading", { name: "创建 API 密钥" }),
  ).toBeVisible();
  await expect(create).toContainText(
    "填写名称即可，其他配置将使用平台默认值。",
  );
  await expect(create.getByLabel("密钥名称")).toHaveValue("production-api");
  await create.getByRole("button", { name: "取消" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);

  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  await dialog(page).getByRole("button", { name: "关闭" }).click();
  await expect(rows(page)).toHaveCount(0);
  expect((await (await page.request.get("/api/keys")).json()).keys).toEqual([]);
});

test("creating a key shows the plaintext once, then only the mask, and a reload cannot reveal it", async ({
  page,
}) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  await openKeys(page);

  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  await dialog(page).getByRole("button", { name: "创建密钥" }).click();

  const reveal = dialog(page);
  const secret = await reveal.getByTestId("key-secret").innerText();
  expect(secret).toMatch(/^sk-ama-[A-Za-z0-9_-]{20,}$/);
  await reveal.getByRole("button", { name: "复制密钥" }).click();
  await expect(page.getByText("密钥已复制")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    secret,
  );

  await reveal.getByRole("button", { name: "我已保存" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("production-api");
  await expect(rows(page)).toContainText("平台默认");
  await expect(rows(page)).toContainText("长期有效");
  await expect(rows(page).getByTestId("key-mask")).toContainText("sk-ama-");
  await expect(page.locator("body")).not.toContainText(secret);

  await page.reload();
  await openPage(page, "API 密钥");
  await expect(page.locator("body")).not.toContainText(secret);
  expect(page.url()).not.toContain(secret);
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    ),
  ).not.toContain(secret);
  expect(logs.join("\n")).not.toContain(secret);
});

test("search filters by name, the switch sticks, and deletion asks before it removes the key", async ({
  page,
}) => {
  await openKeys(page, DEMO);
  await expect(rows(page)).toHaveCount(1);

  await page.getByRole("button", { name: "创建 API 密钥" }).click();
  await dialog(page).getByLabel("密钥名称").fill("staging-worker");
  await dialog(page).getByRole("button", { name: "创建密钥" }).click();
  await dialog(page).getByRole("button", { name: "我已保存" }).click();
  await expect(rows(page)).toHaveCount(2);

  await page.getByPlaceholder("搜索密钥名称").fill("staging");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("staging-worker");
  await page.getByPlaceholder("搜索密钥名称").fill("没有");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("没有匹配的密钥")).toBeVisible();
  await page.getByPlaceholder("搜索密钥名称").fill("");
  await expect(rows(page)).toHaveCount(2);

  const staging = rows(page).filter({ hasText: "staging-worker" });
  await staging.getByRole("button", { name: "复制密钥标识" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^key_[0-9a-f]{16}$/);
  await expect(page.getByText(`密钥标识已复制：${copied}`)).toBeVisible();

  await staging.getByRole("switch", { name: "启用 staging-worker" }).click();
  await page.reload();
  await openPage(page, "API 密钥");
  await expect(
    rows(page).filter({ hasText: "staging-worker" }).getByRole("switch"),
  ).not.toBeChecked();

  await rows(page)
    .filter({ hasText: "staging-worker" })
    .getByRole("button", { name: "删除" })
    .click();
  const confirm = dialog(page);
  await expect(confirm).toContainText("删除密钥");
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(rows(page).filter({ hasText: "staging-worker" })).toHaveCount(1);

  await rows(page)
    .filter({ hasText: "staging-worker" })
    .getByRole("button", { name: "删除" })
    .click();
  await dialog(page).getByRole("button", { name: "删除密钥" }).click();
  await expect(rows(page).filter({ hasText: "staging-worker" })).toHaveCount(0);
  await page.reload();
  await openPage(page, "API 密钥");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("production-api");
});
