#!/usr/bin/env node
// run-axe.mjs — runs external axe-core WCAG 2.1 AA audit on live preview URL and enforces scripts/quality-gate.mjs.
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const warnOnly = process.argv.includes("--warn");
const targetUrl = process.env.PREVIEW_URL || "http://127.0.0.1:4183/";
let server = null;

async function waitForUrl(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* waiting for preview server */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview URL ${url} did not become reachable`);
}

try {
  if (!process.env.PREVIEW_URL) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4183"], {
      stdio: "ignore",
    });
    await waitForUrl(targetUrl);
  }

  const browser = await chromium.launch({
    channel: process.env.PW_CHANNEL || "chrome",
    headless: true,
  });

  const reports = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: "networkidle" });
    await page.waitForSelector(".key");

    // 1. First-run tour, then free play
    const tour = page.getByRole("dialog");
    await tour.waitFor({ state: "visible" });
    const tourRes = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: `${page.url()}#welcome`, violations: tourRes.violations });
    await page.getByRole("button", { name: "Skip to free play" }).click();
    await tour.waitFor({ state: "detached" });
    const playRes = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: page.url(), violations: playRes.violations });

    // 2. Learn Steps mode
    await page.getByRole("tab", { name: "Learn Steps" }).click();
    await page.waitForSelector(".key.target");
    const learnRes = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: `${page.url()}#learn`, violations: learnRes.violations });

    // Sticky notes over the lesson, with every option shown, then the guided lesson
    await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
    const sticky = page.getByRole("dialog", { name: "Sticky notes" });
    await sticky.getByRole("button", { name: "More" }).click();
    await sticky.getByRole("button", { name: "Finger numbers" }).click();
    const stickyRes = await new AxeBuilder({ page }).include(".sticky").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: `${page.url()}#sticky`, violations: stickyRes.violations });
    await sticky.getByRole("button", { name: "Teach me" }).click();
    await sticky.getByText("Listen first.").waitFor();
    const teachRes = await new AxeBuilder({ page }).include(".sticky").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: `${page.url()}#teach`, violations: teachRes.violations });
    await sticky.getByRole("button", { name: "Close" }).click();

    // 3. Song Lab mode (with analyzed sample song)
    await page.getByRole("tab", { name: "Song Lab" }).click();
    await page.getByRole("button", { name: "Try Sample Song" }).click();
    await page.waitForSelector(".tone-summary");
    const labRes = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    reports.push({ url: `${page.url()}#songlab`, violations: labRes.violations });
  } finally {
    await context.close();
    await browser.close();
  }

  writeFileSync("axe-results.json", JSON.stringify(reports, null, 2));
  for (const r of reports) {
    for (const v of r.violations) {
      if (v.impact === "critical" || v.impact === "serious") {
        console.error(`axe [${v.impact}] ${r.url}: ${v.id} — ${v.help} (${v.nodes.length} node(s))`);
      }
    }
  }

  try {
    const out = execFileSync("node", ["scripts/quality-gate.mjs", "axe", "axe-results.json"], {
      encoding: "utf8",
    });
    process.stdout.write(out);
    process.exitCode = 0;
  } catch (err) {
    if (err.stdout) process.stdout.write(err.stdout);
    if (err.stderr) process.stderr.write(err.stderr);
    if (warnOnly && err.status === 1) {
      console.warn("run-axe [WARN]: blocking accessibility findings during rollout window");
      process.exitCode = 0;
    } else {
      // Set the code instead of exiting so the finally block can stop the preview server.
      process.exitCode = err.status ?? 2;
    }
  }
} catch (err) {
  console.error("run-axe:", err instanceof Error ? err.message : String(err));
  process.exitCode = 2;
} finally {
  if (server) server.kill("SIGTERM");
}
