import { expect, test } from "@playwright/test";
import { productionIndexHtml } from "../security-headers";
import { DEMO, resetFixture } from "./support";

test.beforeEach(resetFixture);

test("built HTML carries the policy and referrer meta tags", () => {
  const html = productionIndexHtml(
    "<!doctype html><html><head><title>练习</title></head><body></body></html>",
  );
  expect(html).toContain('http-equiv="Content-Security-Policy"');
  expect(html).toContain("default-src 'self'");
  expect(html).not.toContain("unsafe-eval");
  expect(html).toContain('name="referrer"');
  expect(html).toContain("strict-origin-when-cross-origin");
});

test("the home and admin pages send security headers and still show login", async ({
  page,
}) => {
  for (const path of ["/", "/admin"]) {
    const response = await page.request.get(path);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["content-security-policy"]).toContain("frame-ancestors");
  }

  await page.goto("/");
  await expect(page.getByRole("form", { name: "用户登录" })).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByRole("form", { name: "运营登录" })).toBeVisible();
});

test("five wrong passwords on the login form are refused", async ({ page }) => {
  await page.goto("/");
  const form = page.getByRole("form", { name: "用户登录" });
  await form.getByLabel("邮箱").fill(DEMO.email);
  await form.getByLabel("密码").fill("not-the-password");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await form.getByRole("button", { name: "用户登录" }).click();
    await expect(form.getByRole("alert")).toHaveText("邮箱或密码不正确");
  }
  await form.getByRole("button", { name: "用户登录" }).click();
  await expect(form.getByRole("alert")).toHaveText("尝试次数过多，请稍后再试");
  await expect(
    page.getByRole("navigation", { name: "控制台导航" }),
  ).toHaveCount(0);
});
