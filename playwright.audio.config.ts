import { defineConfig } from "@playwright/test";

const port = 5181;

export default defineConfig({
  testDir: "tests/audio",
  timeout: 600_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL as "chrome" } : {}),
  },
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    port,
    reuseExistingServer: false,
  },
});
