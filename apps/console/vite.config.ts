import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import {
  CONSOLE_CSP_DEV,
  CONSOLE_CSP_PRODUCTION,
  consoleSecurityHeaders,
  productionIndexHtml,
} from "./security-headers.ts";

function securityPlugin(): Plugin {
  return {
    name: "practice-security-headers",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (ctx.server) return html;
        return productionIndexHtml(html);
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "../..", "");
  const api = `http://localhost:${env.PORT || 8787}`;
  const headers = consoleSecurityHeaders(
    mode === "production" ? CONSOLE_CSP_PRODUCTION : CONSOLE_CSP_DEV,
  );
  return {
    plugins: [react(), securityPlugin()],
    server: { headers, proxy: { "/api": api, "/healthz": api } },
    preview: { headers: consoleSecurityHeaders(CONSOLE_CSP_PRODUCTION) },
  };
});
