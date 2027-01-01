import { test, expect } from "@playwright/test";

test("first-run tour teaches Middle C, finger numbers and the practice loop, then starts Step 1", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  await expect(page.getByRole("dialog", { name: "Your first piano lesson starts here" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Skip to free play" })).toBeVisible();

  await dialog.getByRole("button", { name: "Show me the basics" }).click();
  await expect(page.getByRole("heading", { name: "Find Middle C" })).toBeVisible();
  const hearMiddleC = dialog.getByRole("button", { name: "Hear Middle C" });
  await hearMiddleC.click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 60_000 });
  // Audio-status re-renders must not pull focus back to the dialog card.
  await expect(hearMiddleC).toBeFocused();

  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Five fingers, five notes" })).toBeVisible();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Listen, wait, then play in time" })).toBeVisible();

  await dialog.getByRole("button", { name: "Start Step 1: Meet Middle C" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Learn Steps" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
  await expect(page.locator('.key.target[data-midi="60"]')).toBeVisible();

  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Help" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close tour" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("first-run tour explains every control on Play, Learn Steps, Song Lab and Settings", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Show me the basics" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Listen, wait, then play in time" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Start Step 1: Meet Middle C" })).toBeVisible();
  await dialog.getByRole("button", { name: "Next: see the screens" }).click();
  await expect(page.getByRole("heading", { name: /^Play screen/ })).toBeVisible();
  for (const [heading, controls] of [
    [/^Play screen/, ["Start / Ready", "Panic", "Volume", "Sustain", "Metro", "Record, Play, Stop", "Perform", "Fullscreen", "Prev, Next and the keyboard map"]],
    [/^Learn Steps/, ["Coach card", "Play on my piano", "Sticky notes", "1 Listen, 2 Wait for me, 3 Play in time", "Right, Left, Both", "Loop A–B", "All Acts and key steps"]],
    [/^Song Lab/, ["Upload MP3 / Audio", "Studio separation (most accurate)", "Cloud transcription (optional)", "Add video reference", "Try Sample Song", "Est. BPM", "Coach's plan", "Arrangement: Easy, Medium, Full", "Review notes", "Export practice MIDI"]],
    [/^Settings/, ["Sound & Touch", "Room & Effects", "Keyboard & Labels", "Metronome & Export", "MIDI, Storage & Diagnostics", "Hide settings", "Reset prefs"]],
  ] as const) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    for (const control of controls) await expect(dialog).toContainText(control);
    if (heading.source !== "^Settings") await dialog.getByRole("button", { name: "Next" }).click();
  }
  await dialog.getByRole("button", { name: "Skip tour" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Help" }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("phone tour shows the screen explanations and stays usable at 390x844", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Show me the basics" }).click();
  for (let i = 0; i < 2; i++) await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Next: see the screens" }).click();
  await expect(page.getByRole("heading", { name: /^Play screen/ })).toBeVisible();
  await expect(dialog).toContainText("Panic");
  await expect(dialog).toContainText("Fullscreen");
  await expect(dialog.getByRole("button", { name: "Next" })).toBeInViewport();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: /^Learn Steps/ })).toBeVisible();
  await expect(dialog).toContainText("2 Wait for me");
});
