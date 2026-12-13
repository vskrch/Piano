#!/usr/bin/env node
// run-perf.mjs — measures Core Web Vitals (LCP <= 2500ms, CLS <= 0.1) against live preview URL + size-limit bundle budget.
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "@playwright/test";

const warnOnly = process.argv.includes("--warn");
const targetUrl = process.env.PREVIEW_URL || "http://127.0.0.1:4184/";
const maxLcpMs = 2500;
const maxCls = 0.1;
let server = null;

async function waitForUrl(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview URL ${url} did not become reachable`);
}

let failed = false;

// 1. Bundle size budget via size-limit
try {
  execFileSync("npx", ["size-limit"], { stdio: "inherit" });
} catch {
  failed = true;
}

// 2. Real browser LCP + CLS measurement
try {
  if (!process.env.PREVIEW_URL) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4184"], {
      stdio: "ignore",
    });
    await waitForUrl(targetUrl);
  }

  const browser = await chromium.launch({
    channel: process.env.PW_CHANNEL || "chrome",
    headless: true,
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(() => {
      window.__perfMetrics = { lcp: 0, cls: 0 };
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__perfMetrics.lcp = Math.max(window.__perfMetrics.lcp, entry.startTime);
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        /* unsupported */
      }
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.__perfMetrics.cls += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {
        /* unsupported */
      }
    });

    await page.goto(targetUrl, { waitUntil: "networkidle" });
    await page.waitForSelector(".key");
    // Finalize Largest Contentful Paint entry cleanly via neutral click on document body
    await page.mouse.click(2, 2);
    await page.waitForTimeout(250);

    const metrics = await page.evaluate(() => {
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
      return { lcp: window.__perfMetrics.lcp || fcp, cls: window.__perfMetrics.cls, fcp };
    });
    const lcpOk = metrics.lcp > 0 && metrics.lcp <= maxLcpMs;
    const clsOk = metrics.cls <= maxCls;
    console.log(
      `perf-gate: LCP=${metrics.lcp.toFixed(1)} ms (FCP=${metrics.fcp.toFixed(1)} ms, max ${maxLcpMs} ms), CLS=${metrics.cls.toFixed(4)} (max ${maxCls})`,
    );
    if (!lcpOk || !clsOk) {
      failed = true;
      console.error(`perf-gate: threshold exceeded (LCP ok=${lcpOk}, CLS ok=${clsOk})`);
    }
  } finally {
    await browser.close();
  }
} catch (err) {
  console.error("run-perf:", err instanceof Error ? err.message : String(err));
  process.exitCode = 2;
} finally {
  if (server) server.kill("SIGTERM");
}

if (failed && process.exitCode !== 2) {
  if (warnOnly) {
    console.warn("run-perf [WARN]: budget exceeded during rollout window");
    process.exitCode = 0;
  } else {
    process.exitCode = 1;
  }
}
