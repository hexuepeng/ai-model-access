import { defineConfig } from "@playwright/test";

const API_PORT = 8799;
const CONSOLE_PORT = 5199;

/**
 * Browser tests for the console (seam 3). They run in the installed Google Chrome against
 * the real API on a throwaway database with the practice fixture; only the 推理网关 is a
 * stand-in (see e2e/server.ts).
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"]],
  outputDir: "test-results",
  use: {
    baseURL: `http://127.0.0.1:${CONSOLE_PORT}`,
    channel: "chrome",
    locale: "zh-CN",
    permissions: ["clipboard-read", "clipboard-write"],
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "pnpm exec tsx e2e/server.ts",
      url: `http://127.0.0.1:${API_PORT}/healthz`,
      env: { E2E_API_PORT: String(API_PORT) },
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite --host 127.0.0.1 --port ${CONSOLE_PORT} --strictPort`,
      url: `http://127.0.0.1:${CONSOLE_PORT}`,
      env: { PORT: String(API_PORT) },
      reuseExistingServer: false,
    },
  ],
});
