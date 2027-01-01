import { expect, test, type Page } from "@playwright/test";

async function openReview(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("piano61.welcome.v1", "done"));
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles("tests/fixtures/practice-melody.mp3");
  await page.getByRole("button", { name: "Review notes", exact: true }).click();
  await expect(page.locator(".note-review")).toBeVisible({ timeout: 60_000 });
}

test("Ask AI stays hidden until an AI helper is set up", async ({ page }) => {
  await openReview(page);
  await expect(page.getByRole("button", { name: "Ask AI" })).toHaveCount(0);
  const settings = page.locator(".ai-settings");
  await expect(settings.getByText("AI helper settings")).toBeVisible();
  await settings.getByText("AI helper settings").click();
  await expect(settings.getByLabel("API key")).toHaveAttribute("type", "password");
  await expect(settings.getByText("never audio or the song title")).toBeVisible();
  await settings.getByLabel("Base URL").fill("http://example.com/v1");
  await settings.getByLabel("Model").fill("some-model");
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByRole("status")).toContainText("https base URL");
  expect(await page.evaluate(() => localStorage.getItem("piano61.ai.v1"))).toBeNull();
});

test("a saved helper is stored on this device and can be cleared", async ({ page }) => {
  await openReview(page);
  const settings = page.locator(".ai-settings");
  await settings.getByText("AI helper settings").click();
  await settings.getByLabel("Base URL").fill("http://localhost:11434/v1");
  await settings.getByLabel("Model").fill("llama3.2");
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByRole("status")).toHaveText("Saved on this device.");
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("piano61.ai.v1")))!)).toEqual({
    baseUrl: "http://localhost:11434/v1", model: "llama3.2", apiKey: "",
  });
  await settings.getByRole("button", { name: "Clear" }).click();
  await expect(settings.getByLabel("Model")).toHaveValue("");
  expect(await page.evaluate(() => localStorage.getItem("piano61.ai.v1"))).toBeNull();
});
