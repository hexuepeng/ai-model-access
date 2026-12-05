import { expect, test } from "@playwright/test";
import { DEMO, login, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("docs are public, match the running catalog, and a documented call succeeds", async ({
  page,
}) => {
  await page.goto("/docs");
  await expect(
    page.getByRole("heading", { level: 2, name: "接入文档" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "帮助" }),
  ).toBeVisible();
  await expect(page.getByText("模拟充值，不收取真实资金")).toBeVisible();
  await expect(page.getByText("只记录开票申请")).toBeVisible();
  await expect(page.getByText("需要实名认证吗？")).toBeVisible();
  await expect(page.getByText("先预占、后结算")).toBeVisible();
  await expect(page.getByText("Idempotency-Key")).toBeVisible();
  await expect(
    page.getByText("费用（元）是四位小数，用来和账本对账。"),
  ).toBeVisible();
  await expect(page.getByText("可用余额不足")).toBeVisible();
  await expect(page.getByText("API 密钥已停用")).toBeVisible();

  const catalog = await (await page.request.get("/api/catalog")).json();
  const ids = catalog.models.map(
    (model: { id: string }) => model.id,
  ) as string[];
  expect(ids).toContain("ama-chat-standard");
  expect(ids).toContain("ama-chat-lite");
  for (const id of ids)
    await expect(page.getByLabel("调用标识")).toContainText(id);

  const sample = await page.getByTestId("docs-sample").innerText();
  expect(sample).toContain(`${new URL(page.url()).origin}/v1/chat/completions`);
  expect(sample).toContain("ama-chat-standard");
  expect(sample).toContain("<你的 API 密钥>");
  expect(sample).not.toMatch(/sk-[A-Za-z0-9]/);

  const hrefs = await page
    .locator("a[href]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("href") ?? ""),
    );
  for (const href of hrefs) expect(href).not.toMatch(/^https?:\/\//i);
  await expect(page.locator("body")).not.toContainText(
    /wo\.link|openai\.com|已接入|已拥有|千帆|wolink/i,
  );

  await login(page, DEMO);
  const issued = await (
    await page.request.post("/api/keys", {
      data: { name: "docs-example" },
      headers: { "idempotency-key": "docs-example-key" },
    })
  ).json();
  const called = await page.request.post(
    "http://127.0.0.1:8799/v1/chat/completions",
    {
      data: {
        model: "ama-chat-standard",
        messages: [{ role: "user", content: "你好" }],
      },
      headers: { authorization: `Bearer ${issued.secret}` },
    },
  );
  expect(called.ok()).toBe(true);

  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "欢迎回来",
  );
  await expect(
    page.getByRole("link", { name: "查看接入文档" }),
  ).toHaveAttribute("href", "/docs#integration");
  await expect(page.getByRole("link", { name: "帮助" })).toHaveAttribute(
    "href",
    "/docs#help",
  );
});
