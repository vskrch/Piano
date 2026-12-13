import { defineConfig } from "@playwright/test";

const port = 4188;
const base = "/Piano/";

export default defineConfig({
  testDir: "tests/pages",
  timeout: 180_000,
  use: {
    baseURL: `http://127.0.0.1:${port}${base}`,
    headless: true,
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL as "chrome" } : {}),
  },
  webServer: {
    command: `PAGES_BASE=${base} npm run build && PAGES_BASE=${base} npm run preview -- --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}${base}`,
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
