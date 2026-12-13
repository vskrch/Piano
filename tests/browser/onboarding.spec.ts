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
