import { test, expect } from "@playwright/test";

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

test("Learn Steps offers Yamaha-style practice steps and lets the app play the other hand", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  const steps = page.getByRole("radiogroup", { name: "Practice step" });
  const hands = page.getByRole("radiogroup", { name: "Hand to practise" });
  await expect(steps.getByRole("radio", { name: "2 Wait for me" })).toHaveAttribute("aria-checked", "true");
  await expect(hands.getByRole("radio", { name: "Both hands" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("canvas.highway")).toBeVisible();

  await page.getByRole("button", { name: /First Two-Hand Piece/ }).click();
  await expect(page.getByText("Step 6 · First Two-Hand Piece")).toBeVisible();
  await expect(page.locator('.key.target.lh[data-midi="48"]')).toBeVisible();

  await hands.getByRole("radio", { name: "Right hand" }).click();
  await expect(hands.getByRole("radio", { name: "Right hand" })).toHaveAttribute("aria-checked", "true");
  // The opening C3 belongs to the left hand, so the app plays it and moves on to the right hand's E4.
  await expect(page.locator('.key.target[data-midi="64"]')).toBeVisible({ timeout: 5_000 });
  await expect(page.locator(".key.target.lh")).toHaveCount(0);

  await hands.getByRole("radio", { name: "Left hand" }).click();
  await expect(page.locator('.key.target.lh[data-midi="48"]')).toBeVisible();
  await expect(page.locator('.key.target:not(.lh)')).toHaveCount(0);
});

test("Play in time counts in, plays the passage and grades it with stars", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /Act 1 · Home Position/ }).click();
  await page.getByRole("radiogroup", { name: "Practice step" }).getByRole("radio", { name: "3 Play in time" }).click();
  await page.getByRole("button", { name: "Count in & play" }).click();
  await expect(page.getByText(/Count in: 1 · 2 · 3 · 4/)).toBeVisible({ timeout: 170_000 });
  const result = page.locator(".result-card");
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(result).toContainText("0 perfect · 0 good · 6 missed");
  await expect(result.getByRole("img", { name: "0 of 3 stars" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Count in & play" })).toBeVisible();
});

test("backgrounding pauses a play-along and keeps the run", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /Act 1 · Home Position/ }).click();
  await page.getByRole("radiogroup", { name: "Practice step" }).getByRole("radio", { name: "3 Play in time" }).click();
  await page.getByRole("button", { name: "Count in & play" }).click();
  await expect(page.getByText(/Count in: 1 · 2 · 3 · 4/)).toBeVisible({ timeout: 170_000 });

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.getByText(/Practice paused when the window lost focus/)).toBeVisible();
  await page.getByRole("button", { name: "Resume practice" }).click();
  await expect(page.getByText(/Practice paused when the window lost focus/)).toBeHidden();

  const result = page.locator(".result-card");
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(result).toContainText("0 perfect · 0 good · 6 missed");
});

test("Sa Re Ga labels follow the key of the lesson", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Key labels").selectOption("sargam");
  await expect(page.locator('.key[data-midi="60"]')).toContainText("Sa");
  await expect(page.locator('.key[data-midi="64"]')).toContainText("Ga");
  await page.getByRole("button", { name: "Hide settings" }).click();

  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /G Position: Ode to Joy/ }).click();
  await expect(page.getByText("Step 11 · G Position: Ode to Joy")).toBeVisible();
  await expect(page.locator('.key[data-midi="67"]')).toContainText("Sa");
  await expect(page.locator('.key[data-midi="66"]')).toContainText("Ni");
});

test("Song Lab switches arrangement levels and embeds the reference video on request", async ({ page }) => {
  await page.route("https://www.youtube-nocookie.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>stub</title>" }),
  );
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByRole("button", { name: "Try Sample Song" }).click();
  const levels = page.getByRole("radiogroup", { name: "Arrangement" });
  await expect(levels.getByRole("radio", { name: "Easy · Melody" })).toHaveAttribute("aria-checked", "true");
  await levels.getByRole("radio", { name: "Full · All notes" }).click();
  await expect(levels.getByRole("radio", { name: "Full · All notes" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Transcribed key steps").getByRole("button").first()).toBeVisible();
  await levels.getByRole("radio", { name: "Medium · Melody + Bass" }).click();
  await expect(levels.getByRole("radio", { name: "Medium · Melody + Bass" })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "Change song" }).click();
  await page.getByLabel("YouTube URL").fill("https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Add video reference" }).click();
  await page.getByRole("button", { name: "Watch here" }).click();
  await expect(page.getByTitle("YouTube reference video")).toHaveAttribute(
    "src",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&enablejsapi=1&origin=http%3A%2F%2F127.0.0.1%3A4177",
  );
});
