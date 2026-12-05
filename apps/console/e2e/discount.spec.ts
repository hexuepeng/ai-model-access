import { priceTokens } from "@ama/money";
import { expect, test } from "@playwright/test";
import { DEMO, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("redeeming a coupon lowers the next settlement and shows on the market and the bill", async ({
  page,
}) => {
  await login(page, DEMO);
  await openPage(page, "模型市场");
  await expect(page.locator(".discount-badge")).toHaveCount(0);
  await page.getByRole("button", { name: /练习对话 · 轻量/ }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "当前没有适用的折扣，按目录价计费",
  );
  await page.getByRole("button", { name: "关闭" }).click();

  const issued = await (
    await page.request.post("/api/keys", {
      data: { name: "discount-demo" },
      headers: { "idempotency-key": "discount-demo-key" },
    })
  ).json();
  await page.request.post("http://127.0.0.1:8799/__e2e/usage", {
    data: { prompt_tokens: 1_000_000, completion_tokens: 0 },
  });
  const chat = () =>
    page.request.post("http://127.0.0.1:8799/v1/chat/completions", {
      data: {
        model: "ama-chat-lite",
        messages: [{ role: "user", content: "你好" }],
      },
      headers: { authorization: `Bearer ${issued.secret}` },
    });

  expect((await chat()).ok()).toBe(true);
  const before = (await (await page.request.get("/api/calls")).json()).calls.at(
    -1,
  );

  await openPage(page, "优惠券");
  await page.getByLabel("兑换码").fill("PRAC-2026-DEMO90");
  await page.getByRole("button", { name: "立即兑换" }).click();
  await page.getByRole("button", { name: "完成" }).click();

  expect((await chat()).ok()).toBe(true);
  const after = (await (await page.request.get("/api/calls")).json()).calls.at(
    -1,
  );
  const expected = priceTokens({
    inputTokens: 1_000_000,
    outputTokens: 0,
    inputPerMillionE4: before.listPrice.input.amountE4,
    outputPerMillionE4: before.listPrice.output.amountE4,
    payBps: 9000,
  });
  expect(after.charge.amountE4).toBe(expected);
  expect(after.charge.amountE4).toBeLessThan(before.charge.amountE4);
  expect(after.discount).toBe("9 折（PRAC-2026-DEMO90）");
  expect(after.charge.display).not.toBe(before.charge.display);
  const settles = (
    await (await page.request.get("/api/ledger/entries")).json()
  ).entries.filter((entry: { action: string }) => entry.action === "settle");
  expect(settles.at(-1).amount.amountE4).toBe(expected);

  await openPage(page, "用量与账单");
  await expect(page.getByRole("table", { name: "调用明细" })).toContainText(
    "9 折（PRAC-2026-DEMO90）",
  );
  await openPage(page, "模型市场");
  await expect(page.locator(".discount-badge").first()).toHaveText("9 折");
  const border = await page
    .locator(".discount-badge")
    .first()
    .evaluate((node) => getComputedStyle(node).borderTopColor);
  expect(border).toBe("rgb(178, 204, 255)");
  await page.getByRole("button", { name: /练习对话 · 轻量/ }).click();
  await expect(page.getByRole("dialog")).toContainText("当前最优折扣");
  await expect(page.getByRole("dialog")).toContainText(
    "9 折（PRAC-2026-DEMO90）",
  );
});
