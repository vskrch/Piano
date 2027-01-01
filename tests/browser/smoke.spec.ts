import { readFileSync } from "node:fs";
import { parseSmf } from "../../src/takes/smf";
import { test, expect } from "@playwright/test";

// The guided first-run tour has its own spec; established-user tests skip it.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("piano61.welcome.v1", "done");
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
  await page.mouse.up();
  await expect(page.locator(".key.held")).toHaveCount(0);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/handler p95/)).toBeVisible();
  const text = await page.getByText(/handler p95/).innerText();
  const match = text.match(/handler p95\s+([0-9]+(?:\.[0-9]+)?)/);
  expect(match).toBeTruthy();
  expect(Number(match?.[1])).toBeLessThan(5);
});

test("phone viewport keeps panic, keys and labels inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Panic" })).toBeVisible();
  const keys = page.locator(".keys");
  await expect(keys).toBeVisible();
  const assertKeysAndLabelsInViewport = async () => {
    const result = await page.evaluate(() => {
      const box = document.querySelector(".keys")!.getBoundingClientRect();
      const keys = [...document.querySelectorAll(".key")].map((el) => el.getBoundingClientRect());
      const labels = [...document.querySelectorAll(".key span")].map((el) => el.getBoundingClientRect());
      const inside = (r: DOMRect) => r.width > 0 && r.height > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5;
      return {
        height: box.height,
        keysBottom: Math.max(...keys.map((r) => r.bottom)),
        keysOutside: keys.filter((r) => !inside(r)).length,
        labels: labels.length,
        labelsOutside: labels.filter((r) => !inside(r)).length,
        viewport: innerHeight,
      };
    });
    expect(result.height).toBeGreaterThan(120);
    expect(result.keysBottom).toBeLessThanOrEqual(result.viewport + 0.5);
    expect(result.keysOutside).toBe(0);
    expect(result.labels).toBeGreaterThanOrEqual(7);
    expect(result.labelsOutside).toBe(0);
  };
  const box = await keys.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(180);
  await assertKeysAndLabelsInViewport();

  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
  await assertKeysAndLabelsInViewport();

  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await assertKeysAndLabelsInViewport();
});

test("beginner Learn Steps guides Middle C and advances in Wait Mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 60_000 });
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
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Key: C Major")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Est. 120 BPM")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("12 steps", { exact: true })).toBeVisible({ timeout: 30_000 });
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
  const original = page.getByLabel("Original recording");
  await expect(original).toBeVisible();
  await original.evaluate((audio: HTMLAudioElement) => audio.play());
  await expect(original).toHaveJSProperty("paused", false);
  await page.getByRole("button", { name: "Panic" }).click();
  await expect(original).toHaveJSProperty("paused", true);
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
  await page.getByRole("progressbar", { name: "Song analysis" }).waitFor();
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

test("MIDI lights keys and records note velocity, pedal and release in the saved take", async ({ page }) => {
  await page.addInitScript(() => {
    const input = { id: "test", onmidimessage: null as null | ((event: { data: Uint8Array }) => void) };
    Object.defineProperty(navigator, "requestMIDIAccess", {
      value: async () => ({ inputs: new Map([[input.id, input]]) }),
    });
    window.addEventListener("test-midi", (ev) => input.onmidimessage?.({ data: new Uint8Array((ev as CustomEvent).detail) }));
  });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Settings").click();
  await button("MIDI off").click();
  await expect(button("MIDI on")).toBeVisible();
  await expect(button("Ready")).toBeVisible({ timeout: 60_000 });
  await button("Hide settings").click();
  await button("Record").click();
  const send = (bytes: number[]) => page.evaluate(detail => window.dispatchEvent(new CustomEvent("test-midi", { detail })), bytes);
  await send([144, 60, 81]);
  await expect(page.locator('.key.held[data-midi="60"]')).toBeVisible();
  await send([176, 64, 127]);
  await send([144, 60, 0]);
  await expect(page.locator(".key.held")).toHaveCount(0);
  await send([176, 64, 0]);
  await button("Stop rec").click();
  await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("piano61");
    request.onsuccess = () => {
      const db = request.result;
      const takes = db.transaction("takes").objectStore("takes").getAll();
      takes.onsuccess = () => resolve(takes.result[0]?.events);
      takes.onerror = () => reject(takes.error);
      db.close();
    };
    request.onerror = () => reject(request.error);
  }))).toMatchObject([
    { kind: "on", note: 60, velocity: 81 }, { kind: "pedal", value: 127 },
    { kind: "off", note: 60 }, { kind: "pedal", value: 0 },
  ]);
  // Saved takes live in Settings; loading one replaces the live journal, so it must be
  // impossible while recording.
  await button("Settings").click();
  const savedTake = page.getByRole("button", { name: /^Take / }).first();
  await expect(savedTake).toBeVisible();
  await button("Record").click();
  await expect(savedTake).toBeDisabled();
  await button("Stop rec").click();
  await expect(savedTake).toBeEnabled();
});

test("tablet touch plays a chord, releases on cancellation and respects the black-key edge", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 60_000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const point = async (midi: number) => {
    const box = await page.locator(`.key[data-midi="${midi}"]`).boundingBox();
    if (!box) throw new Error("Missing visible key");
    return { id: midi, x: box.x + box.width * 0.35, y: box.y + box.height * 0.8 };
  };
  const touchPoints = await Promise.all([60, 64, 67].map(point));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
  await expect(page.locator(".key.held")).toHaveCount(3);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expect(page.locator(".key.held")).toHaveCount(0);
  const sharp = (await page.locator('.key[data-midi="61"]').boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [
    { x: sharp.x + sharp.width * 0.3, y: sharp.y + sharp.height - 2 },
  ] });
  await expect(page.locator('.key.held[data-midi="61"]')).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".key.held")).toHaveCount(0);
});

test("review compares the original, corrects the coach and MIDI, and undoes a deletion", async ({ page }) => {
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles("tests/fixtures/practice-melody.mp3");
  await button("Review notes").click();
  await button("Hear original here").click();
  await expect(page.getByLabel("Original recording")).toHaveJSProperty("paused", false);
  const pitch = page.locator(".note-review select").first();
  await pitch.selectOption("62");
  await button("Hear piano").click();
  await expect(page.getByLabel("Original recording")).toHaveJSProperty("paused", true);
  await expect(button("Ready")).toBeVisible({ timeout: 60_000 });
  const key = (await page.locator('.key.target[data-midi="60"]').boundingBox())!;
  await page.mouse.move(key.x + key.width / 2, key.y + key.height * 0.8);
  await page.mouse.down();
  await expect(page.locator('.key.held[data-midi="60"]')).toBeVisible();
  await page.mouse.up();
  await expect(pitch).toHaveValue("62");
  await button("Confirm notes").click();
  await expect(page.locator('.key.target[data-midi="62"]')).toBeVisible();
  const file = page.waitForEvent("download");
  await button("Export practice MIDI").click();
  const midi = parseSmf(readFileSync(await (await file).path()));
  expect(midi.notes.find(n => n.on)?.note).toBe(62);
  await page.getByRole("radio", { name: "Full · All notes" }).click();
  await expect(pitch).toHaveValue("60");
  await page.getByRole("radio", { name: "Easy · Melody" }).click();
  await expect(pitch).toHaveValue("62");
  await pitch.selectOption("");
  await button("Remove step").click();
  await expect(pitch).toHaveValue("64");
  await button("Undo last edit").click();
  await expect(pitch).toHaveValue("62");
});
