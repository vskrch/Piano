import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BEGINNER_LESSONS } from "../../src/learn/lessons";

// The note a learner plays first in the default Learn Steps lesson (Step 1, Wait for me).
const FIRST_NOTE = BEGINNER_LESSONS[0]!.steps[0]!.notes[0]!;

/** A deterministic piano-like strike of `midi` every 1.5 s: six decaying harmonics, then silence. 16-bit mono WAV. */
function strikesWav(midi: number, seconds = 12, rate = 48_000): Buffer {
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const n = seconds * rate;
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = (i / rate) % 1.5;
    let v = 0;
    if (t < 1.1) {
      for (let k = 1; k <= 6; k++) v += (Math.sin(2 * Math.PI * f0 * k * t) / k) * Math.exp(-t * (2.5 + k));
      v *= 0.45 * Math.min(1, t / 0.002);
    }
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const wavPath = join(mkdtempSync(join(tmpdir(), "piano61-listen-")), "strikes.wav");
writeFileSync(wavPath, strikesWav(FIRST_NOTE));

test.use({
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wavPath}`],
  },
  permissions: ["microphone"],
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("piano61.welcome.v1", "done");
    } catch {
      /* storage disabled */
    }
  });
});

async function openLearnSteps(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByRole("radiogroup", { name: "Practice step" }).getByRole("radio", { name: "2 Wait for me" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(`.key.target[data-midi="${FIRST_NOTE}"]`)).toBeVisible();
}

test("Play on my piano is off by default and adds only its toggle", async ({ page }) => {
  await openLearnSteps(page);
  const toggle = page.getByRole("button", { name: "Play on my piano" });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Play on my piano" })).toHaveCount(0);
  for (const name of ["Hear it", "Show me", "Skip for now", "Check my keyboard"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.locator(".key.wrong, .key.heard")).toHaveCount(0);

  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByRole("button", { name: "Play on my piano" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("region", { name: "Play on my piano" })).toHaveCount(0);
});

test("the toggle is in view on an iPad without scrolling the practice row", async ({ page }) => {
  for (const size of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(size);
    await openLearnSteps(page);
    await expect(page.getByRole("button", { name: "Play on my piano" })).toBeInViewport({ ratio: 1 });
  }
});

test("listening to a synthetic piano-like tone advances Wait for me", async ({ page }) => {
  await openLearnSteps(page);
  const progress = page.getByRole("progressbar", { name: "Lesson progress" });
  const before = await progress.getAttribute("aria-valuenow");

  await page.getByRole("button", { name: "Play on my piano" }).click();
  const panel = page.getByRole("region", { name: "Play on my piano" });
  await expect(panel.getByText("Listening", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText("Sound stays on this device.")).toBeVisible();
  await expect(panel.getByText(/^Heard: /)).toBeVisible({ timeout: 20_000 });
  // Steps 1 and 2 are both Middle C, so two heard strikes move the lesson on.
  await expect(progress).not.toHaveAttribute("aria-valuenow", before ?? "0", { timeout: 20_000 });
});

test.describe("when Play on my piano cannot load", () => {
  // The service worker would serve the cached chunk; this is a first visit that went offline.
  test.use({ serviceWorkers: "block" });

  test("says so and tries again on the next tap", async ({ page }) => {
    let offline = true;
    await page.route("**/listenController-*.js", (route) => (offline ? route.abort() : route.continue()));
    await openLearnSteps(page);
    const toggle = page.getByRole("button", { name: "Play on my piano" });
    await toggle.click();
    await expect(page.getByText("Couldn't load Play on my piano. Check the connection and tap again.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Play on my piano" })).toHaveCount(0);

    offline = false;
    const retried = page.waitForRequest("**/listenController-*.js");
    await toggle.click();
    await retried;
    await expect(page.getByRole("region", { name: "Play on my piano" })).toBeVisible();
    await expect(page.getByText("Couldn't load Play on my piano. Check the connection and tap again.")).toHaveCount(0);
  });
});

test.describe("when Play on my piano is slow to load", () => {
  test.use({ serviceWorkers: "block" });

  test("a second tap before it loads does not turn it straight off again", async ({ page }) => {
    await page.route("**/listenController-*.js", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await openLearnSteps(page);
    const toggle = page.getByRole("button", { name: "Play on my piano" });
    await toggle.dblclick();
    await expect(page.getByRole("region", { name: "Play on my piano" })).toBeVisible({ timeout: 30_000 });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  });
});

test("turning listening off removes the panel and the key flashes", async ({ page }) => {
  await openLearnSteps(page);
  await page.getByRole("button", { name: "Play on my piano" }).click();
  const panel = page.getByRole("region", { name: "Play on my piano" });
  await expect(panel).toBeVisible();
  const toggle = page.getByRole("button", { name: "Play on my piano" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(panel).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".key.wrong, .key.heard")).toHaveCount(0);
});
