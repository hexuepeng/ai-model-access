import { expect, test } from "@playwright/test";
import { EMPTY, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("company and personal headers persist, and cancel saves nothing", async ({
  page,
}) => {
  await login(page, EMPTY);
  await openPage(page, "发票");
  await expect(page.locator("body")).not.toContainText("接口接入后");
  await expect(
    page
      .getByRole("tabpanel", { name: "抬头管理" })
      .getByText("请先添加开票信息"),
  ).toBeVisible();

  await page.getByRole("button", { name: "管理开票信息" }).click();
  const dialog = page.getByRole("dialog", { name: "开票信息" });
  await dialog.getByLabel("发票抬头/公司名称").fill("不会保存的公司");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(
    page
      .getByRole("tabpanel", { name: "抬头管理" })
      .getByText("请先添加开票信息"),
  ).toBeVisible();

  await page.getByRole("button", { name: "添加开票信息" }).click();
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("请填写发票抬头");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByTestId("header-count")).toHaveText("0");

  await page.getByRole("button", { name: "添加开票信息" }).click();
  await dialog.getByLabel("发票抬头/公司名称").fill("练习科技有限公司");
  await dialog.getByLabel("税号").fill("91310000PRACTICE");
  await dialog.getByLabel("接收邮箱").fill("billing@practice.example");
  await expect(
    dialog.getByRole("checkbox", { name: "设为默认" }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page.getByRole("list", { name: "抬头列表" })).toContainText(
    "练习科技有限公司",
  );

  await page.getByRole("button", { name: "添加开票信息" }).click();
  await dialog.getByRole("button", { name: "个人" }).click();
  await dialog.getByLabel("个人姓名").fill("练习个人");
  await dialog.getByLabel("接收邮箱").fill("person@practice.example");
  await dialog.getByRole("button", { name: "保存" }).click();
  const list = page.getByRole("list", { name: "抬头列表" });
  await expect(list).toContainText("练习个人");
  await expect(list.getByText("默认")).toHaveCount(1);
  await expect(list.getByText("默认").locator("xpath=..")).toContainText(
    "练习个人",
  );

  await page.reload();
  await openPage(page, "发票");
  await expect(list).toContainText("练习科技有限公司");
  await expect(list).toContainText("练习个人");

  await page.request.post("/api/auth/logout");
  await login(page, EMPTY);
  await openPage(page, "发票");
  await expect(list).toContainText("练习科技有限公司");

  await list.getByRole("button", { name: "编辑" }).first().click();
  await dialog.getByLabel("个人姓名").fill("练习个人（已改）");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(list).toContainText("练习个人（已改）");

  const company = list
    .getByRole("listitem")
    .filter({ hasText: "练习科技有限公司" });
  await company.getByRole("button", { name: "删除" }).click();
  await page
    .getByRole("dialog", { name: "删除抬头" })
    .getByRole("button", { name: "确认删除" })
    .click();
  await expect(list).not.toContainText("练习科技有限公司");

  await page.getByRole("tab", { name: "开票申请" }).click();
  await expect(page.getByText("暂无开票申请")).toBeVisible();
  await expect(
    page.getByRole("tabpanel", { name: "开票申请" }),
  ).not.toContainText("接口接入后");
});

test("the summary stacks below 1100px", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await login(page, EMPTY);
  await openPage(page, "发票");
  const boxes = await page.locator(".invoice-summary section").all();
  const first = await boxes[0]!.boundingBox();
  const second = await boxes[1]!.boundingBox();
  expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1);
});
