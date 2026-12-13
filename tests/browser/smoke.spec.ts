import { test, expect } from "@playwright/test";

// The guided first-run tour has its own spec; established-user tests skip it.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("piano61.welcome.v1", "done");
    } catch {
      /* storage disabled */
    }
  });
});
import { preview } from "vite";

function makeTestMelodyWavBuffer(repeats = 1): Buffer {
  const sr = 22050;
  const freqs = Array.from({ length: repeats }, () => [261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 261.63]).flat();
  const noteSec = 0.35;
  const gapSec = 0.06;
  const totalFrames = Math.ceil((freqs.length * (noteSec + gapSec) + 0.15) * sr);
  const pcm = new Int16Array(totalFrames);
  let cur = Math.floor(0.05 * sr);
  for (const f of freqs) {
    const len = Math.floor(noteSec * sr);
    for (let i = 0; i < len && cur + i < totalFrames; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 3.0);
      const v = (Math.sin(2 * Math.PI * f * t) * 0.72 + Math.sin(2 * Math.PI * f * 2 * t) * 0.22) * env * 0.65;
      pcm[cur + i] = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
    }
    cur += len + Math.floor(gapSec * sr);
  }
  const dataBytes = pcm.byteLength;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  Buffer.from(pcm.buffer).copy(buf, 44);
  return buf;
}

test("boot, start, panic and keys", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Panic" })).toBeVisible();
  await expect(page.getByText("Development sound")).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 170_000 });
  await expect(page.getByText("Ready · Development sound • Salamander Grand")).toBeVisible();
  await expect(page.locator(".key").first()).toBeVisible();
  const box = await page.locator(".keys").boundingBox();
  expect(box).toBeTruthy();
  if (box) {
    await page.mouse.click(box.x + 20, box.y + box.height - 20);
  }
  await page.getByRole("button", { name: "Panic" }).click();
});

test("unavailable yamaha preset cannot be selected as playable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  const option = page.locator('option[value="ref-001"]');
  await expect(option).toHaveAttribute("disabled", "");
});

test("forced missing audio shows an actionable state", async ({ page }) => {
  await page.goto("/?forceMissing=audio");
  await expect(page.getByText("Web Audio is unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();
});

test("cached pointer origin plays a key and reports handler timing", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 170_000 });
  const box = await page.locator(".keys").boundingBox();
  expect(box).toBeTruthy();
  if (!box) return;
  await page.mouse.move(box.x + 36, box.y + box.height - 24);
  await page.mouse.down();
  await expect(page.locator(".key.held").first()).toBeVisible();
  await page.setViewportSize({ width: 900, height: 760 });
  await expect(page.locator(".key.held")).toHaveCount(0);
  await page.mouse.up();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/handler p95/)).toBeVisible();
  const text = await page.getByText(/handler p95/).innerText();
  const match = text.match(/handler p95\s+([0-9]+(?:\.[0-9]+)?)/);
  expect(match).toBeTruthy();
  expect(Number(match?.[1])).toBeLessThan(5);
});

test("phone viewport keeps panic and keys", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Panic" })).toBeVisible();
  const keys = page.locator(".keys");
  await expect(keys).toBeVisible();
  const box = await keys.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(180);
});

test("beginner Learn Steps guides Middle C and advances in Wait Mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
  const targetKey = page.locator('.key.target[data-midi="60"]');
  await expect(targetKey).toBeVisible();
  await expect(targetKey).toContainText("RH 1");
  const keyBox = await targetKey.boundingBox();
  expect(keyBox).toBeTruthy();
  if (keyBox) {
    await page.mouse.click(keyBox.x + keyBox.width * 0.5, keyBox.y + keyBox.height * 0.8);
  }
  await expect(page.getByText("Streak 1")).toBeVisible();
  for (const key of ["a", "s", "d", "f", "g", "g", "f", "d", "s", "a"]) {
    await page.keyboard.press(key);
  }
  await expect(page.getByText("Completed with 100% accuracy!")).toBeVisible();
  await page.getByRole("button", { name: "Next lesson" }).click();
  await expect(page.getByText("Step 2 · Finger Control & Skips")).toBeVisible();
});

test("Song Lab transcribes uploaded audio and sample song into Act Map and Keys Steps", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();

  // Sample song instant transcription
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible();
  await expect(page.getByText("Key: C Major")).toBeVisible();
  await expect(page.getByText("Est. 120 BPM")).toBeVisible();
  await expect(page.getByText("12 steps", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Song Act Map")).toContainText("Act 1");
  await expect(page.locator(".key.target").first()).toBeVisible();

  // Real audio file upload (WAV) -> full decode & DSP transcription
  const fileInput = page.getByLabel("Upload MP3 or audio file");
  await fileInput.setInputFiles({
    name: "my-practice-song.wav",
    mimeType: "audio/wav",
    buffer: makeTestMelodyWavBuffer(),
  });
  await expect(page.getByText("my-practice-song")).toBeVisible();
  await expect(page.getByLabel("Transcribed key steps")).toContainText("C4");

  // Invalid YouTube URL shows clear actionable validation error
  await page.getByRole("button", { name: "Change song" }).click();
  await page.getByLabel("YouTube URL").fill("https://example.com/not-youtube");
  await page.getByRole("button", { name: "Add video reference" }).click();
  await expect(page.getByRole("alert")).toContainText("valid YouTube link");
  await page.getByLabel("YouTube URL").fill("https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Add video reference" }).click();
  await expect(page.getByRole("link", { name: "Open video on YouTube" }))
    .toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

  await fileInput.setInputFiles("tests/fixtures/practice-melody.mp3");
  await expect(page.getByText("practice-melody", { exact: true })).toBeVisible();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible();
  const steps = page.getByLabel("Transcribed key steps");
  await expect(steps.getByRole("button")).toHaveCount(7);
  await expect(steps.getByRole("button").nth(1)).toContainText("E4");

  await fileInput.setInputFiles({ name: "broken.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("bad data") });
  await expect(page.getByRole("alert")).toContainText("could not be decoded");
  await expect(page.getByText("practice-melody", { exact: true })).toBeVisible();
});

test("Song Lab makes steps beyond 120 available in their act", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles({
    name: "long-practice.wav",
    mimeType: "audio/wav",
    buffer: makeTestMelodyWavBuffer(22),
  });
  const actMap = page.getByLabel("Song Act Map");
  await expect(actMap.getByRole("button", { name: "Full Act Map", exact: false })).toBeVisible({ timeout: 30_000 });
  await actMap.getByRole("button").last().click();
  const step = page.getByLabel("Transcribed key steps").getByRole("button").last();
  expect(Number(await step.locator(".step-num").textContent())).toBeGreaterThan(120);
  await step.click();
  await expect(step).toHaveAttribute("aria-current", "step");
});

test("cancelling a file keeps the current practice map", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Sample Concert Melody", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Change song" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles({
    name: "cancelled.wav",
    mimeType: "audio/wav",
    buffer: makeTestMelodyWavBuffer(22),
  });
  await page.getByText(/AI note detection/).waitFor();
  await page.getByRole("button", { name: "Cancel analysis" }).click();
  await expect(page.getByRole("button", { name: "Upload MP3 / Audio" })).toBeEnabled();
  await expect(page.getByText("Sample Concert Melody", { exact: true })).toBeVisible();
});

test("piano and analysis can restart offline after loading", async ({ page }) => {
  test.setTimeout(30_000);
  // Closing the origin exercises service-worker recovery without browser offline emulation.
  const { httpServer } = await preview({ preview: { host: "127.0.0.1", port: 0, strictPort: true } });
  const stop = () => new Promise<void>((resolve, reject) => {
    httpServer.close((error) => error ? reject(error) : resolve());
    if ("closeAllConnections" in httpServer) httpServer.closeAllConnections();
  });
  const playAndAnalyze = async () => {
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("button", { name: "Ready" })).toBeVisible();
    await page.getByRole("tab", { name: "Song Lab" }).click();
    await page.getByLabel("Upload MP3 or audio file").setInputFiles("tests/fixtures/practice-melody.mp3");
    await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible();
  };
  try {
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Preview address unavailable");
    const origin = `http://127.0.0.1:${address.port}`;
    await page.goto(origin);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await playAndAnalyze();
    await stop();
    await page.goto(`${origin}/?offline=1`);
    expect(await page.evaluate(async () => (await fetch("/manifest.webmanifest")).ok)).toBe(true);
    await playAndAnalyze();
  } finally {
    if (httpServer.listening) await stop();
  }
});

test("interactive 61-key minimap shifts range and live note readout displays held notes", async ({ page }) => {
  await page.goto("/");
  const minimap = page.getByRole("slider", { name: "Keyboard range" });
  await expect(minimap).toBeVisible();
  await expect(minimap).toContainText("C3 – C5");
  await minimap.focus();
  await page.keyboard.press("ArrowRight");
  await expect(minimap).toContainText("C4 – C6");
  await page.keyboard.press("ArrowLeft");
  await expect(minimap).toContainText("C3 – C5");

  // Holding C4 shows live note readout pill
  const c4 = page.locator('.key[data-midi="60"]');
  const box = await c4.boundingBox();
  expect(box).toBeTruthy();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
    await page.mouse.down();
    await expect(page.locator(".live-readout")).toContainText("C4");
    await page.mouse.up();
  }
});
