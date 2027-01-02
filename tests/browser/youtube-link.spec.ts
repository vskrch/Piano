import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

// The guided first-run tour has its own spec; established-user tests skip it.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("piano61.welcome.v1", "done"));
});

test("Song Lab transcribes a YouTube link on-device through the local audio helper", async ({ page }) => {
  const audio = readFileSync("tests/fixtures/practice-melody.mp3");
  await page.route("**/__piano61/youtube-audio?v=dQw4w9WgXcQ", (route) =>
    route.fulfill({ status: 200, contentType: "audio/mpeg", body: audio }),
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("YouTube URL").fill("https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Transcribe from link" }).click();
  await expect(page.getByText("Transcribed with on-device AI.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("YouTube video dQw4w9WgXcQ", { exact: true })).toBeVisible();
  await expect(page.getByText(/cannot take audio from YouTube/)).toHaveCount(0);
  const steps = page.getByLabel("Transcribed key steps");
  await expect(steps.getByRole("button")).toHaveCount(7);
  await expect(steps).toContainText("C4");
});

test("Song Lab reports a local YouTube helper error cleanly", async ({ page }) => {
  await page.route("**/__piano61/youtube-audio?v=dQw4w9WgXcQ", (route) =>
    route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "YouTube refused this video." }) }),
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("YouTube URL").fill("https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Transcribe from link" }).click();
  await expect(page.getByRole("alert")).toContainText("YouTube refused this video.");
});
