import { expect, test } from "@playwright/test";
import { DEMO, EMPTY, login, openPage, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("nothing can be requested when settled spend is zero", async ({
  page,
}) => {
  await login(page, EMPTY);
  await openPage(page, "发票");
  await expect(page.getByTestId("consumed-kpi")).toContainText("¥ 0.00");
  await expect(page.getByTestId("requested-kpi")).toContainText("¥ 0.00");
  await expect(page.getByTestId("available-kpi")).toContainText("¥ 0.00");
  await expect(page.getByRole("button", { name: "申请开票" })).toBeDisabled();

  await page.getByRole("button", { name: "添加开票信息" }).click();
  const dialog = page.getByRole("dialog", { name: "开票信息" });
  await dialog.getByRole("button", { name: "个人" }).click();
  await dialog.getByLabel("个人姓名").fill("空态个人");
  await dialog.getByLabel("接收邮箱").fill("empty@practice.example");
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(page.getByText("可开票金额为 0，暂不能申请")).toBeVisible();
  await expect(page.getByRole("button", { name: "申请开票" })).toBeDisabled();
  await expect(page.locator("body")).not.toContainText("已开具");
});

test("an unverified account records an application and the amount stays available to look up", async ({
  page,
}) => {
  await login(page, DEMO);
  await openPage(page, "账户设置");
  await page.getByRole("tab", { name: "实名认证" }).click();
  await expect(page.getByTestId("kyc-status")).toHaveText("未认证");

  await openPage(page, "发票");
  await expect(
    page.getByText("练习环境只记录开票申请，不出具税务发票。"),
  ).toBeVisible();
  await expect(page.getByTestId("available-kpi")).not.toContainText("¥ 0.00");

  await page.getByRole("button", { name: "添加开票信息" }).click();
  const header = page.getByRole("dialog", { name: "开票信息" });
  await header.getByRole("button", { name: "个人" }).click();
  await header.getByLabel("个人姓名").fill("练习个人");
  await header.getByLabel("接收邮箱").fill("billing@practice.example");
  await header.getByRole("button", { name: "保存" }).click();

  await page.getByRole("button", { name: "申请开票" }).click();
  const apply = page.getByRole("dialog", { name: "申请开票" });
  await expect(apply).toContainText("不出具税务发票");
  await apply.getByLabel("金额（元）").fill("1.00");
  await apply.getByRole("button", { name: "提交申请" }).click();

  await page.getByRole("tab", { name: "开票申请" }).click();
  const list = page.getByRole("list", { name: "开票申请列表" });
  await expect(list).toContainText("INV");
  await expect(list).toContainText("已提交");
  await expect(list).toContainText("¥ 1.00");
  await expect(list).not.toContainText("WL");
  await expect(page.getByTestId("requested-kpi")).not.toContainText("¥ 0.00");
  await expect(page.locator("body")).not.toContainText("已开具");
  await expect(page.getByRole("link", { name: /下载|票面/ })).toHaveCount(0);

  await page.reload();
  await openPage(page, "发票");
  await page.getByRole("tab", { name: "开票申请" }).click();
  await expect(page.getByRole("list", { name: "开票申请列表" })).toContainText(
    "已提交",
  );

  await page.request.post("/api/auth/logout");
  await login(page, DEMO);
  await openPage(page, "发票");
  await page.getByRole("tab", { name: "开票申请" }).click();
  await expect(page.getByRole("list", { name: "开票申请列表" })).toContainText(
    "¥ 1.00",
  );
});
