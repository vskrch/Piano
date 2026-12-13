import { test, expect } from "@playwright/test";

test("GitHub Pages base serves an installable, offline-capable PWA", async ({ page, context }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("piano61.welcome.v1", "done"));

  await page.goto("./", { waitUntil: "networkidle" });
  await expect(page).toHaveTitle(/Piano61/);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "manifest.webmanifest");

  const manifest = await page.evaluate(async () => (await fetch("manifest.webmanifest")).json());
  expect(manifest.start_url).toBe("./");
  expect(manifest.scope).toBe("./");
  expect(manifest.display).toBe("standalone");

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const registration = await page.evaluate(async () => {
    const ready = await navigator.serviceWorker.ready;
    return { scope: ready.scope, script: ready.active?.scriptURL ?? "" };
  });
  expect(registration.scope).toMatch(/\/Piano\/$/);
  expect(registration.script).toMatch(/\/Piano\/sw\.js$/);
  expect(await page.evaluate(async () => (await fetch("packs/practice-grand/manifest.json")).ok)).toBe(true);

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#root")).not.toBeEmpty();
  await context.setOffline(false);

  expect(pageErrors).toEqual([]);
});
