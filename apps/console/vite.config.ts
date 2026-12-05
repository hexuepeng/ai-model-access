import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "../..", "");
  const api = `http://localhost:${env.PORT || 8787}`;
  return {
    plugins: [react()],
    server: { proxy: { "/api": api, "/healthz": api } },
  };
});
