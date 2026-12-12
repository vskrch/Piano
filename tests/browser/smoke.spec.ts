import { test, expect } from "@playwright/test";

test("boot, start, panic and keys", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Panic" })).toBeVisible();
  await expect(page.getByText("Development sound")).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "Ready" })).toBeVisible({ timeout: 170_000 });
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
  await page.mouse.up();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/handler p95/)).toBeVisible();
  const text = await page.getByText(/handler p95/).innerText();
  const match = text.match(/handler p95\s+([0-9]+(?:\.[0-9]+)?)/);
  expect(match).toBeTruthy();
  expect(Number(match?.[1])).toBeLessThan(5);
});

test("phone viewport keeps panic and keys", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Panic" })).toBeVisible();
  const keys = page.locator(".keys");
  await expect(keys).toBeVisible();
  const box = await keys.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(180);
});
