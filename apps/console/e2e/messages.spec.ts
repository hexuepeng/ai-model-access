import { expect, test } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("the badge follows an opened message across reload and a new login", async ({
  page,
}) => {
  await login(page, DEMO);
  const badge = page.getByTestId("unread-badge");
  await expect(badge).toHaveText("2");

  await openPage(page, "消息");
  await page.getByRole("button", { name: /模拟充值已到账/ }).click();
  await expect(page.getByTestId("message-body")).toContainText(
    "练习充值 ¥1,000.00 已记入账本。",
  );
  await expect(
    page.getByRole("button", { name: /模拟充值已到账/ }),
  ).toHaveAttribute("data-read", "true");
  await expect(badge).toHaveText("1");

  await page.reload();
  await openPage(page, "消息");
  await expect(
    page.getByRole("button", { name: /模拟充值已到账/ }),
  ).toHaveAttribute("data-read", "true");
  await expect(badge).toHaveText("1");

  await page.request.post("/api/auth/logout");
  await login(page, DEMO);
  await expect(badge).toHaveText("1");
});

test("filters keep one category, and marking everything read clears the badge", async ({
  page,
}) => {
  await login(page, DEMO);
  await openPage(page, "消息");
  const list = page.getByRole("list", { name: "消息列表" });

  const filters = page.getByRole("group", { name: "消息类别" });
  await filters.getByRole("button", { name: "系统公告", exact: true }).click();
  await expect(list).toContainText("练习环境说明");
  await expect(list).not.toContainText("模拟充值已到账");
  await expect(list).not.toContainText("新的登录");

  await filters.getByRole("button", { name: "安全通知", exact: true }).click();
  await expect(list).toContainText("新的登录");
  await expect(list).not.toContainText("练习环境说明");

  await filters.getByRole("button", { name: "全部消息", exact: true }).click();
  await page.getByRole("button", { name: "全部标为已读" }).click();
  await expect(page.getByTestId("unread-badge")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "全部标为已读" }),
  ).toBeDisabled();
  await expect(list.getByText("未读")).toHaveCount(0);
});

test("an account with no messages shows the empty state and a disabled action", async ({
  page,
}) => {
  await login(page, EMPTY);
  await expect(page.getByTestId("unread-badge")).toHaveCount(0);
  await openPage(page, "消息");
  await expect(page.getByText("暂无消息")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "全部标为已读" }),
  ).toBeDisabled();
});
