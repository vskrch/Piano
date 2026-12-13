import { defineConfig } from "@playwright/test";

const port = 4177;

export default defineConfig({
  testDir: "tests/browser",
  timeout: 180_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL as "chrome" } : {}),
  },
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort`,
    port,
  },
});
