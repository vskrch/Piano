import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 180_000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL as "chrome" } : {}),
  },
  webServer: {
    command: "npm run preview",
    port: 4173,
    reuseExistingServer: true,
  },
});
