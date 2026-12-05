import { formatYuan } from "@ama/money";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

async function openUsage(page: Page, account = EMPTY) {
  await login(page, account);
  await openPage(page, "用量与账单");
}

test.beforeEach(resetFixture);

test("an empty account shows zero KPIs and the same empty detail on every tab", async ({
  page,
}) => {
  await openUsage(page);

  await expect(page.getByTestId("spend-kpi")).toContainText("¥ 0.00");
  await expect(page.getByText("0 · 0")).toBeVisible();
  await expect(page.getByText("严格 / 先预占、后结算")).toBeVisible();
  await expect(page.getByText("近 30 天")).toBeVisible();
  const badge = page.getByText("真实结算数据", { exact: true });
  await expect(badge).toBeVisible();
  expect(await badge.evaluate((element) => element.tagName)).toBe("SPAN");

  for (const name of ["费用", "Token", "调用次数"]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.getByRole("tab", { name })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByText("调用费用明细")).toBeVisible();
    await expect(page.getByText("暂无数据")).toBeVisible();
    await expect(page.getByTestId("bar")).toHaveCount(0);
  }
});

test("a funded account's three charts and the detail agree with the settled calls and the ledger", async ({
  page,
}) => {
  await openUsage(page, DEMO);
  const calls = (await (await page.request.get("/api/calls")).json()).calls as {
    status: string;
    charge: { amountE4: number; display: string };
    inputTokens: number;
    outputTokens: number;
  }[];
  const entries = (await (await page.request.get("/api/ledger/entries")).json())
    .entries as {
    action: string;
    amount: { amountE4: number };
  }[];
  const settled = calls.filter((call) => call.status === "succeeded");
  const spendE4 = settled.reduce((sum, call) => sum + call.charge.amountE4, 0);
  const ledgerE4 = entries
    .filter((entry) => entry.action === "settle")
    .reduce((sum, entry) => sum + entry.amount.amountE4, 0);

  expect(settled.length).toBeGreaterThan(0);
  expect(spendE4).toBe(ledgerE4);
  await expect(page.getByTestId("spend-kpi")).toContainText(
    `¥ ${formatYuan(spendE4)}`,
  );
  await expect(page.getByTestId("usage-total")).toHaveText(
    `¥ ${formatYuan(spendE4)}`,
  );
  await expect(page.getByTestId("ledger-mismatch")).toHaveCount(0);
  await expect(
    page.getByRole("table", { name: "调用明细" }).locator("tbody tr"),
  ).toHaveCount(settled.length);
  await expect(
    page.getByRole("cell", { name: "无", exact: true }).first(),
  ).toBeVisible();

  for (const [name, metric] of [
    ["费用", "fee"],
    ["Token", "token"],
    ["调用次数", "count"],
  ] as const) {
    await page.getByRole("tab", { name }).click();
    const chart = page.getByTestId("usage-chart");
    await expect(chart).toHaveAttribute("data-metric", metric);
    expect(await chart.getByTestId("bar").count()).toBeGreaterThan(0);
  }
});
