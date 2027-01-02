import { test, expect, type Page } from "@playwright/test";

// The guided first-run tour has its own spec; these audit regression tests start as an established user.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("piano61.welcome.v1", "done");
    } catch {
      /* storage disabled */
    }
  });
});

const rectInside = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)];
    return {
      count: els.length,
      outside: els.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width <= 0 || r.height <= 0 || r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5;
      }).length,
    };
  }, selector);

async function openPhoneLearn(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
}

test("1. phone Learn Steps and Song Lab keep every key and label inside the viewport", async ({ page }) => {
  await openPhoneLearn(page);
  expect(await rectInside(page, ".key, .key span")).toEqual({ count: expect.any(Number), outside: 0 });
  const learnKeys = await rectInside(page, ".key, .key span");
  expect(learnKeys.count).toBeGreaterThan(20);

  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  const labKeys = await rectInside(page, ".key, .key span");
  expect(labKeys.count).toBeGreaterThan(20);
  expect(labKeys.outside).toBe(0);
});

test("2. phone practice-mode radios are reachable without horizontal scrolling in Learn and Song Lab", async ({ page }) => {
  await openPhoneLearn(page);
  const checkModes = async () => {
    await page.locator(".studio-panel").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const modes = page.getByRole("radiogroup", { name: "Practice step" });
    await expect(modes).toBeVisible();
    const result = await modes.getByRole("radio").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent?.trim(), inside: r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5, top: r.top, bottom: r.bottom, viewport: innerHeight };
      }),
    );
    expect(result).toHaveLength(3);
    for (const m of result) {
      expect(m.inside, `${m.text} must be inside horizontally`).toBe(true);
      expect(m.top, `${m.text} must be below the header`).toBeGreaterThanOrEqual(0);
      expect(m.bottom, `${m.text} must be inside the viewport`).toBeLessThanOrEqual(m.viewport + 0.5);
    }
    const panel = await page.locator(".practice-controls").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);
  };
  await checkModes();

  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await checkModes();
});

test("3. phone Play rail exposes Perform and Fullscreen inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Perform" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Fullscreen" })).toBeInViewport({ ratio: 1 });
  expect(await rectInside(page, ".rail.secondary > button")).toEqual({ count: expect.any(Number), outside: 0 });
});

test("4. checkboxes render at checkbox size, toggle, and keep labels aligned", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  const studio = page.locator(".cloud-settings input[type=checkbox]").first();
  const box = await studio.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(24);
  expect(box?.height ?? 0).toBeLessThanOrEqual(24);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(12);
  await expect(studio).not.toBeChecked();
  await page.getByText("Studio separation (most accurate)").click();
  await expect(studio).toBeChecked();
  const checkedBox = await studio.boundingBox();
  expect(checkedBox?.width ?? 0).toBeLessThanOrEqual(24);
  expect(checkedBox?.height ?? 0).toBeLessThanOrEqual(24);
});

test("5. desktop Song Lab shows Act Map, steps and coach controls without hidden clipping", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 170_000 });
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles("tests/fixtures/practice-melody.mp3");
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Song Act Map")).toBeInViewport();
  await expect(page.getByLabel("Transcribed key steps")).toBeInViewport();
  const panel = await page.locator(".studio-panel").evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight + 1);
  await page.getByRole("button", { name: "Review notes" }).click();
  await expect(page.getByRole("radiogroup", { name: "Practice step" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Close review" })).toBeInViewport();
});

test("6. Settings is not clipped: desktop groups fit and phone tabs expose every section", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  const drawer = await page.locator(".settings-drawer").evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(drawer.scrollHeight).toBeLessThanOrEqual(drawer.clientHeight + 1);
  for (const title of ["Sound & Touch", "Room & Effects", "Keyboard & Labels", "Metronome & Export", "MIDI, Storage & Diagnostics"]) {
    await expect(page.getByText(title, { exact: true })).toBeInViewport();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Hide settings" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  const tabs = page.getByRole("tablist", { name: "Settings sections" });
  await expect(tabs).toBeVisible();
  const sections = ["Sound", "Effects", "Keys", "Metronome", "Data"];
  for (const section of sections) {
    await tabs.getByRole("tab", { name: section }).click();
    const active = await page.locator(".settings-drawer").evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
    expect(active.scrollHeight, `${section} tab should fit or scroll intentionally`).toBeLessThanOrEqual(active.clientHeight + 1);
  }
  await tabs.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("button", { name: "Reset prefs" })).toBeInViewport();
  await tabs.getByRole("tab", { name: "Metronome" }).click();
  await expect(page.getByRole("button", { name: "Export WAV" })).toBeInViewport();
  // Settings stays usable over an active practice screen too (where the keybed has a fixed height).
  await page.getByRole("button", { name: "Hide settings" }).click();
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Keys" }).click();
  const keysTab = await page.locator(".settings-drawer").evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  expect(keysTab.scrollHeight).toBeLessThanOrEqual(keysTab.clientHeight + 1);
});

test("7. stale error banners and Song Lab alerts clear when the learner moves on", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Export WAV" }).click();
  await expect(page.getByText("Start the piano before exporting.")).toBeVisible();
  await page.getByRole("button", { name: "Hide settings" }).click();
  await page.getByRole("button", { name: "Perform" }).click();
  await expect(page.getByText("Start the piano before exporting.")).toHaveCount(0);
  await page.getByRole("button", { name: "Exit perform" }).click();
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles({ name: "broken.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("bad data") });
  await expect(page.getByRole("alert")).toContainText("could not be decoded");
  await page.getByLabel("YouTube URL").fill("https://example.com/not-youtube");
  await page.getByRole("button", { name: "Add video reference" }).click();
  await expect(page.getByRole("alert")).toContainText("valid YouTube link");
  await expect(page.getByText("could not be decoded")).toHaveCount(0);
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Enter a valid YouTube link.")).toHaveCount(0);
});

test("8. opening More in Sticky notes keeps the bottom note visible", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /First Two-Hand Piece/ }).click();
  await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Sticky notes" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "More" }).click();
  const result = await page.evaluate(() => {
    const desk = document.querySelector(".sn-desk")!.getBoundingClientRect();
    const tokens = [...document.querySelectorAll(".sn-desk .sn-token")].map((el) => el.getBoundingClientRect());
    const last = tokens.at(-1)!;
    return {
      lastBottom: last.bottom,
      lastTop: last.top,
      deskBottom: desk.bottom,
      deskTop: desk.top,
      deskScroll: document.querySelector(".sn-desk")!.scrollTop,
    };
  });
  expect(result.lastBottom).toBeLessThanOrEqual(result.deskBottom + 0.5);
  expect(result.lastTop).toBeGreaterThanOrEqual(result.deskTop - 0.5);
});

test("9. phone Stand view shows all controls and a readable scrollable key map without scrolling", async ({ page }) => {
  await openPhoneLearn(page);
  await page.getByRole("button", { name: "Stand view" }).click();
  const stand = page.getByRole("dialog", { name: "Stand view" });
  await expect(stand).toBeVisible();
  const controls = page.locator(".stand-controls button");
  const box = await controls.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent?.trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    }),
  );
  expect(box.length).toBeGreaterThan(8);
  for (const b of box) {
    expect(b.left, `${b.text} left`).toBeGreaterThanOrEqual(-0.5);
    expect(b.right, `${b.text} right`).toBeLessThanOrEqual(390.5);
    expect(b.top, `${b.text} top`).toBeGreaterThanOrEqual(-0.5);
    expect(b.bottom, `${b.text} bottom`).toBeLessThanOrEqual(844.5);
  }
  const map = await page.evaluate(() => {
    const scroller = document.querySelector(".stand-map")!;
    const white = document.querySelector(".stand-key.white")!.getBoundingClientRect();
    return { scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth, whiteWidth: white.width };
  });
  expect(map.whiteWidth).toBeGreaterThanOrEqual(12);
  expect(map.scrollWidth).toBeGreaterThan(map.clientWidth);
});

test("10. phone Song Lab shows its result metadata, plan and a compact arrangement selector", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Key: C Major")).toBeVisible();
  await expect(page.getByText(/Est\. \d+ BPM/)).toBeVisible();
  await expect(page.getByText(/\d+ tones/)).toBeVisible();
  await expect(page.getByText(/\d+ Acts/)).toBeVisible();
  await expect(page.getByText("Chords:", { exact: true })).toBeVisible();
  await expect(page.getByText("Notes:", { exact: true })).toBeVisible();
  await expect(page.getByText("Coach's plan")).toBeVisible();
  const arrangement = page.getByRole("radiogroup", { name: "Arrangement" });
  const box = await arrangement.boundingBox();
  expect(box?.height ?? 999).toBeLessThanOrEqual(90);
});
