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
    // Build at / before preview; a Pages build left in dist/ would otherwise 404 every asset.
    command: `npm run build && npm run preview -- --port ${port} --strictPort`,
    port,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
