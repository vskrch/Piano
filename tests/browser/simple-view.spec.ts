import { expect, test } from "@playwright/test";

// A first visit: nothing stored, so the app starts in its simple view.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`first lesson is one tap away and every control stays reachable at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Start my first lesson" }).click();
    await expect(page.getByText("Step 1 · Meet Middle C")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sticky notes", exact: true })).toBeInViewport();
    await expect(page.getByRole("radiogroup", { name: "Hand to practise" })).toHaveCount(0);
    await expect(page.getByLabel("Key steps")).toBeHidden();

    await page.getByRole("button", { name: "Lessons" }).click();
    await expect(page.getByRole("button", { name: /First Two-Hand Piece/ })).toBeAttached();
    await page.getByRole("button", { name: "Hide lessons" }).click();

    await page.getByRole("button", { name: /More options/ }).click();
    await expect(page.getByRole("radiogroup", { name: "Hand to practise" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stand view" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Loop A–B" })).toBeVisible();

    await page.reload();
    await page.getByRole("tab", { name: "Learn Steps" }).click();
    await expect(page.getByRole("button", { name: "Fewer options" })).toBeAttached();
  });
}

test("Song Lab and Settings start small and open up on request", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Skip to free play" }).click();
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await expect(page.getByRole("button", { name: "Try Sample Song" })).toBeVisible();
  await expect(page.getByLabel("YouTube URL")).toBeHidden();
  await page.getByRole("button", { name: "More ways to add a song" }).click();
  await expect(page.getByLabel("YouTube URL")).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Simple view" }).click();
  await expect(page.getByLabel("Transpose")).toBeHidden();
  await expect(page.getByText("Room & Effects", { exact: true })).toBeHidden();
  await page.getByRole("tab", { name: "Effects" }).click();
  await expect(page.getByLabel("Reverb")).toBeVisible();
});
