import { test, expect, type Page } from "@playwright/test";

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

const openLearn = async (page: Page, lesson?: RegExp) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  if (lesson) await page.getByRole("button", { name: lesson }).click();
};

const targetMidi = async (page: Page) => page.locator(".key.target").first().getAttribute("data-midi");

/** Presses an on-screen key with the pointer, the way a learner does. */
async function tap(page: Page, midi: number) {
  const key = (await page.locator(`.key.target[data-midi="${midi}"]`).boundingBox())!;
  await page.mouse.move(key.x + key.width / 2, key.y + key.height * 0.8);
  await page.mouse.down();
  await page.mouse.up();
}

test("the keyboard window and step timeline follow a Listen run", async ({ page }) => {
  await openLearn(page, /Für Elise/);
  const timeline = page.getByLabel("Key steps");
  // The opening is high; the low A2 of the last chord is off the keyboard until the run gets near it.
  await expect(page.locator('.key[data-midi="45"]')).toHaveCount(0);
  await expect(timeline.locator(".step-pill.current .step-num")).toHaveText("1");

  await page.getByRole("button", { name: "Hear Demo" }).click();
  await expect(page.locator('.key[data-midi="45"]')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator(".coach-feedback .next-tag")).toHaveText("Playing");
  const num = Number(await timeline.locator(".step-pill.current .step-num").textContent());
  expect(num).toBeGreaterThan(1);
  // The current pill sits inside the visible part of the timeline.
  await expect
    .poll(async () => {
      const box = (await timeline.boundingBox())!;
      const pill = (await timeline.locator(".step-pill.current").boundingBox())!;
      return pill.x >= box.x - 1 && pill.x + pill.width <= box.x + box.width + 1;
    })
    .toBe(true);
  await expect(timeline.locator(".step-pill.current")).toHaveAttribute("aria-current", "step");
});

test("Stand view opens as a full-screen dialog and keeps the lesson state when it closes", async ({ page }) => {
  await openLearn(page, /First Song: Ode to Joy/);
  await expect(page.locator('.key.target[data-midi="64"]')).toBeVisible();
  const opener = page.getByRole("button", { name: "Stand view", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Stand view" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".stand-note-name")).toHaveText("E4");
  await expect(dialog.locator(".stand-badge")).toHaveText("RH 3");
  await expect(dialog.locator(".stand-key")).toHaveCount(61);
  await expect(dialog.locator(".stand-key.fill-rh")).toHaveCount(1);

  // Next changes the step for the sheet and the normal page behind it.
  await dialog.getByRole("button", { name: "Next ▶" }).click();
  await dialog.getByRole("button", { name: "Next ▶" }).click();
  await expect(dialog.locator(".stand-note-name")).toHaveText("F4");
  await dialog.getByRole("button", { name: "Exit stand view" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.key.target[data-midi="65"]')).toBeVisible();
  await expect(opener).toBeFocused();

  await opener.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h1")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Restart" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Exit stand view" })).toBeFocused();
  // Space on a focused button activates it instead of engaging sustain.
  await dialog.getByRole("button", { name: "Next ▶" }).focus();
  await page.keyboard.press("Space");
  await expect(dialog.locator(".stand-note-name")).toHaveText("G4");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("Stand view fits iPad landscape and portrait even with the sound banner", async ({ page }) => {
  await page.goto("/?forceMissing=audio");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /First Song: Ode to Joy/ }).click();
  for (const [width, height] of [[1024, 768], [768, 1024]] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Stand view", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Stand view" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".stand-banner")).toBeVisible();
    const fits = await page.evaluate(() => {
      const stand = document.querySelector(".stand")!.getBoundingClientRect();
      const next = document.querySelector(".stand-next")!.getBoundingClientRect();
      const items = [...document.querySelectorAll(".stand-next li")].map((el) => el.getBoundingClientRect());
      const controls = [...document.querySelectorAll(".stand-controls button")].map((el) => el.getBoundingClientRect());
      const now = document.querySelector(".stand-now")!;
      const inside = (r: DOMRect, box: DOMRect) => r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
      return items.every((r) => inside(r, next))
        && controls.every((r) => r.top >= stand.top - 1 && r.bottom <= stand.bottom + 1 && r.right <= innerWidth + 1)
        && now.scrollHeight <= now.clientHeight + 1
        && document.documentElement.scrollWidth <= innerWidth + 1;
    });
    expect(fits).toBe(true);
    await dialog.getByRole("button", { name: "Exit stand view" }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test("Next and Previous step move the target in Wait for me", async ({ page }) => {
  await openLearn(page, /First Song: Ode to Joy/);
  await expect(page.locator('.key.target[data-midi="64"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "Previous step" })).toBeDisabled();
  await expect(page.locator(".then-line")).toHaveText("Then E4 · F4 · G4");
  await page.getByRole("button", { name: "Next step" }).click();
  await page.getByRole("button", { name: "Next step" }).click();
  await expect.poll(() => targetMidi(page)).toBe("65");
  await expect(page.getByLabel("Key steps").locator(".step-pill.current .step-num")).toHaveText("3");
  await page.getByRole("button", { name: "Previous step" }).click();
  await expect.poll(() => targetMidi(page)).toBe("64");
});

test("speed nudges in 5% steps and shows a custom speed", async ({ page }) => {
  await openLearn(page);
  const speed = page.getByRole("group", { name: "Practice speed" });
  await speed.getByRole("button", { name: "Faster" }).click();
  await expect(speed.locator("output")).toHaveText("105%");
  await speed.getByRole("button", { name: "100%" }).click();
  await expect(speed.locator("output")).toHaveCount(0);
  await speed.getByRole("button", { name: "50%" }).click();
  await speed.getByRole("button", { name: "Slower" }).click();
  await expect(speed.locator("output")).toHaveText("45%");
  for (let i = 0; i < 4; i++) await speed.getByRole("button", { name: "Slower" }).click();
  await expect(speed.locator("output")).toHaveText("25%");
  await expect(speed.getByRole("button", { name: "Slower" })).toBeDisabled();
});

test("A–B loop sets a step range, restarts at A, and finishing it awards no lesson stars", async ({ page }) => {
  await openLearn(page, /First Song: Ode to Joy/);
  const timeline = page.getByLabel("Key steps");
  const pill = (n: number) => timeline.getByRole("button", { name: new RegExp(`^${n} `) });
  const ab = page.getByRole("button", { name: /A–B|Set B/ });
  await expect(ab).toHaveText("Loop A–B");

  await pill(2).click();
  await ab.click();
  await expect(ab).toHaveText("Set B · from step 2");
  await pill(5).click();
  await ab.click();
  await expect(ab).toHaveText("A–B: steps 2–5 ✕");
  await expect(ab).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Loop: On" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^All Acts/ })).toHaveAttribute("aria-pressed", "false");
  await expect(timeline.locator(".step-pill.current .step-num")).toHaveText("2");

  await page.getByRole("button", { name: "Restart" }).click();
  await expect(timeline.locator(".step-pill.current .step-num")).toHaveText("2");

  // Play the four steps of the range (E4 F4 G4 G4) with the pointer: the range finishes, but it is not the lesson.
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Loop: On" }).click();
  for (const midi of [64, 65, 67, 67]) {
    await expect(page.locator(`.key.target[data-midi="${midi}"]`)).toBeVisible();
    await tap(page, midi);
  }
  await expect(page.locator(".coach-feedback.done")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next lesson" })).toHaveCount(0);
  await expect(page.locator(".lesson-card [role=img]")).toHaveCount(0);

  await ab.click();
  await expect(ab).toHaveText("Loop A–B");
  await expect(page.getByRole("button", { name: /^All Acts/ })).toHaveAttribute("aria-pressed", "true");
});

test("the original recording drives the steps at the practice speed, and review plays it at normal speed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles("tests/fixtures/practice-melody.mp3");
  const original = page.getByLabel("Original recording");
  await expect(original).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Transcribed key steps").getByRole("button")).not.toHaveCount(0);
  await page.getByRole("group", { name: "Practice speed" }).getByRole("button", { name: "75%" }).click();

  await original.evaluate((audio: HTMLAudioElement) => audio.play());
  await expect(original).toHaveJSProperty("playbackRate", 0.75);
  await expect(original).toHaveJSProperty("preservesPitch", true);
  await expect(page.locator(".coach-feedback .next-tag")).toHaveText("Playing");
  await expect(page.getByLabel("Transcribed key steps").locator(".step-pill.current")).toHaveCount(1);
  await original.evaluate((audio: HTMLAudioElement) => audio.pause());
  await expect(page.locator(".coach-feedback .next-tag")).not.toHaveText("Playing");

  await page.getByRole("button", { name: "Stand view", exact: true }).click();
  const stand = page.getByRole("dialog", { name: "Stand view" });
  await expect(stand).toBeVisible();
  await expect(stand.getByRole("button", { name: "With recording" })).toBeVisible();
  await stand.getByRole("button", { name: "Exit stand view" }).click();
  await expect(stand).toHaveCount(0);

  await page.getByRole("button", { name: "Review notes", exact: true }).click();
  await expect(original).toHaveJSProperty("playbackRate", 1);
  await page.getByRole("button", { name: "Hear original here", exact: true }).click();
  await expect(original).toHaveJSProperty("paused", false);
  await expect(original).toHaveJSProperty("playbackRate", 1);
  await expect(page.locator(".coach-feedback .next-tag")).not.toHaveText("Playing");
});
