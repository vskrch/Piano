import { defineConfig } from "@playwright/test";

const port = 4177;

export default defineConfig({
  testDir: "tests/browser",
  timeout: 180_000,
  // With 4 workers two stall about 10 minutes at shutdown; one worker runs the suite in about 75 s and exits cleanly.
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    // The older specs drive every control, so they start with "All options" on; simple-view.spec.ts covers the default.
    storageState: { cookies: [], origins: [{ origin: `http://127.0.0.1:${port}`, localStorage: [{ name: "piano61.options", value: "open" }] }] },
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
