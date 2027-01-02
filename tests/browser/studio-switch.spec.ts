import { test, expect } from "@playwright/test";

test("Song Lab's Studio separation switch is off by default and its choice survives a reload", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("piano61.welcome.v1", "done"));
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();

  const studio = page.getByRole("checkbox", { name: "Studio separation (most accurate)" });
  await expect(studio).not.toBeChecked();
  await expect(page.getByText("Downloads about 165 MB once, then works offline.")).toBeVisible();
  await expect(studio).toHaveAccessibleDescription(/Takes a few minutes per song/);

  await studio.check();
  expect(await page.evaluate(() => localStorage.getItem("piano61.studio.v1"))).toBe('{"enabled":true}');

  await page.reload();
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await expect(page.getByRole("checkbox", { name: "Studio separation (most accurate)" })).toBeChecked();
});
