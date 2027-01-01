import { expect, test, type Page } from "@playwright/test";

/** 3 s of a vibrato "voice" (A3 and its harmonics) over a steady chord, as a 16-bit mono 44.1 kHz WAV. */
function wav(): Buffer {
  const rate = 44_100;
  const samples = rate * 3;
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + samples * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples * 2, 40);
  for (let n = 0; n < samples; n++) {
    const t = n / rate;
    const phase = 2 * Math.PI * 220 * t + 0.4 * Math.sin(2 * Math.PI * 5.5 * t);
    let voice = 0;
    for (let k = 1; k <= 6; k++) voice += (0.7 ** (k - 1)) * Math.sin(k * phase);
    const chord = [130.81, 164.81, 196].reduce((sum, f) => sum + 0.08 * Math.sin(2 * Math.PI * f * t), 0);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, 0.2 * voice + chord)) * 32_767), 44 + n * 2);
  }
  return data;
}

async function analyse(page: Page, query: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem("piano61.welcome.v1", "done");
    localStorage.setItem("piano61.studio.v1", '{"enabled":true}');
  });
  await page.goto(`/${query}`);
  await page.getByRole("tab", { name: "Song Lab" }).click();
  const started = Date.now();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles({ name: "studio-clip.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(page.locator(".tone-summary")).toBeVisible({ timeout: 540_000 });
  const summary = page.locator(".tone-summary");
  return {
    seconds: (Date.now() - started) / 1000,
    separation: await summary.getAttribute("data-separation"),
    pitchModel: await summary.getAttribute("data-pitch-model"),
    note: await page.locator(".tone-summary ~ .muted-inline, .muted-inline").allTextContents(),
  };
}

/** Everything the service worker precached for the app shell. */
const precached = (page: Page) => page.evaluate(async () => {
  const urls: string[] = [];
  for (const key of await caches.keys()) {
    if (key.startsWith("piano61-shell-")) urls.push(...(await (await caches.open(key)).keys()).map((r) => r.url));
  }
  return urls;
});

test.describe("Studio separation (Demucs and CREPE full on ONNX Runtime Web, WebGPU only)", () => {
  test.setTimeout(600_000);

  test("analyses a clip on WebGPU with CREPE full, or says it needs WebGPU, and precaches nothing extra", async ({ page }) => {
    const webgpu = await page.goto("/").then(() => page.evaluate(async () => "gpu" in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter())));
    const { seconds, separation, pitchModel, note } = await analyse(page, "");
    console.log(`studio clip: webgpu=${webgpu}, separation=${separation}, pitch=${pitchModel}, ${seconds.toFixed(1)} s, notes=${JSON.stringify(note)}`);
    if (webgpu) {
      expect(separation).toBe("studio-webgpu");
      expect(pitchModel).toBe("crepe-full");
    } else {
      expect(separation).toBe("standard");
      expect(note.join(" ")).toContain("Studio needs WebGPU");
    }
    const shell = await precached(page);
    expect(shell.length).toBeGreaterThan(5);
    expect(shell.filter((url) => /onnx|(^|\/)ort[.-]|\/models\/|demucs|crepe/i.test(url))).toEqual([]);
  });

  test("uses the standard separator, with one line saying why, when WebGPU is hidden (?studioGpu=off)", async ({ page }) => {
    const { seconds, separation, note } = await analyse(page, "?studioGpu=off");
    console.log(`standard clip: separation=${separation}, ${seconds.toFixed(1)} s`);
    expect(separation).toBe("standard");
    expect(note).toContain("Studio needs WebGPU; used the standard separator.");
    await expect(page.getByText("Studio needs WebGPU; used the standard separator.")).toBeVisible();
  });
});
