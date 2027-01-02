import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { encodeWav } from "../../src/engine/wav";

// The fake microphone plays E4, the first note of Ode to Joy, every 1.5 s.
const RATE = 48_000;
const strikes = Float32Array.from({ length: RATE * 12 }, (_, i) => {
  const t = (i / RATE) % 1.5;
  if (t >= 1.1) return 0;
  let v = 0;
  for (let k = 1; k <= 6; k++) v += (Math.sin(2 * Math.PI * 329.63 * k * t) / k) * Math.exp(-t * (2.5 + k));
  return 0.45 * v * Math.min(1, t / 0.002);
});
const wavPath = join(mkdtempSync(join(tmpdir(), "piano61-sticky-")), "e4.wav");
/** C D E F G E, a two-second breath, then G F E D C D: two parts of six notes. */
const twoParts = (() => {
  const beat = 0.5;
  const tune = [60, 62, 64, 65, 67, 64, 0, 0, 0, 0, 67, 65, 64, 62, 60, 62];
  const pcm = Float32Array.from({ length: Math.round(RATE * beat * tune.length) }, (_, i) => {
    const midi = tune[Math.floor(i / RATE / beat)]!;
    const t = (i / RATE) % beat;
    if (!midi) return 0;
    let v = 0;
    for (let k = 1; k <= 6; k++) v += (Math.sin(2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * k * t) / k ** 1.3) * Math.exp(-t * (2 + k));
    return 0.35 * v * Math.min(1, t / 0.004) * Math.min(1, (beat - t) / 0.05);
  });
  return Buffer.from(encodeWav(pcm, pcm, RATE));
})();
writeFileSync(wavPath, Buffer.from(encodeWav(strikes, strikes, RATE)));

test.use({
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wavPath}`] },
  permissions: ["microphone"],
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("piano61.welcome.v1", "done"));
});

const sheet = (page: Page) => page.getByRole("dialog", { name: "Sticky notes" });
const openOde = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /First Song: Ode to Joy/ }).click();
  await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
  await expect(sheet(page)).toBeVisible();
};
const now = (page: Page) => sheet(page).locator(".sn-token.now");

test("an MP3 opens straight as sticky notes over a lettered 61-key map", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "MP3 to sticky notes" }).click();
  await (await chooser).setFiles("tests/fixtures/practice-melody.mp3");
  await expect(sheet(page)).toBeVisible({ timeout: 90_000 });
  await expect(sheet(page).locator(".sn-key")).toHaveCount(61);
  await expect(sheet(page).locator(".sn-key.white").first()).toHaveText("C••");
  await expect(now(page)).toHaveCount(1);
  await sheet(page).getByRole("button", { name: "More" }).click();
  await sheet(page).getByRole("button", { name: "Tune + bass" }).click();
  await expect(sheet(page).getByRole("button", { name: "Tune + bass" })).toHaveAttribute("aria-pressed", "true");
  await sheet(page).getByRole("button", { name: "Close" }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Medium · Melody + Bass" })).toHaveAttribute("aria-checked", "true");
});

test("the note waits for the learner, repeats a line, and keeps the chosen look and letters", async ({ page }) => {
  await openOde(page);
  await expect(now(page)).toHaveAttribute("aria-label", "E, step 1");
  for (let i = 0; i < 2; i++) await sheet(page).getByRole("button", { name: "Forward one note" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "F, step 3");
  await page.keyboard.press("ArrowLeft");
  await expect(now(page)).toHaveAttribute("aria-label", "E, step 2");

  await sheet(page).getByRole("button", { name: "Repeat this line" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "E, step 1");
  await sheet(page).getByRole("button", { name: "Whole tune" }).click();
  await expect(sheet(page).getByRole("button", { name: "Repeat this line" })).toBeVisible();

  await sheet(page).getByRole("button", { name: "All lines" }).click();
  await sheet(page).getByRole("button", { name: "More" }).click();
  await sheet(page).getByLabel("Write notes as").selectOption("solfa");
  await expect(now(page)).toHaveText("Mi");
  await sheet(page).getByRole("button", { name: "Detailed stand view" }).click();
  const stand = page.getByRole("dialog", { name: "Stand view" });
  await expect(stand).toBeVisible();
  await stand.getByRole("button", { name: "Sticky notes" }).click();
  await expect(now(page)).toHaveText("Mi");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sticky notes", exact: true })).toBeFocused();
});

test("the note follows a real piano through the microphone and says which key was wrong", async ({ page }) => {
  await openOde(page);
  await sheet(page).getByRole("button", { name: "Listen to my piano" }).click();
  // E4 is right twice, then the tune wants F4 and the piano still plays E4.
  await expect(now(page)).toHaveAttribute("aria-label", "F, step 3", { timeout: 60_000 });
  await expect(sheet(page).locator(".sn-coach .no")).toContainText("to the right", { timeout: 20_000 });
});

test("one part of a song opens on its own, is taught on its own, and can be changed on the sheet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Song Lab" }).click();
  await page.getByLabel("Upload MP3 or audio file").setInputFiles({ name: "Two parts.wav", mimeType: "audio/wav", buffer: twoParts });
  const acts = page.getByLabel("Song Act Map");
  await acts.getByRole("button", { name: /^Act 2/ }).click({ timeout: 90_000 });
  await page.getByRole("button", { name: "Sticky notes for this part" }).click();
  const tokens = sheet(page).locator(".sn-token");
  await expect(tokens).toHaveCount(6);
  await expect(now(page)).toHaveAttribute("aria-label", "G, step 7");
  // The lesson covers this part only.
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await sheet(page).getByRole("button", { name: /^Skip to/ }).click();
  await expect(sheet(page).locator(".sn-stages")).toHaveText("The whole part");
  await expect(tokens).toHaveCount(6);
  for (let i = 0; i < 6; i++) await sheet(page).getByRole("button", { name: "I played it" }).click();
  await expect(sheet(page).locator(".sn-finished")).toBeVisible();
  await sheet(page).getByRole("button", { name: "Play it again" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "G, step 7");

  await sheet(page).getByRole("button", { name: "Repeat this line" }).click();
  await sheet(page).getByRole("button", { name: "Whole part" }).click();
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await page.keyboard.press("Escape");
  await expect(acts.getByRole("button", { name: /^Act 2/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
  const part = sheet(page).getByLabel("Part of the song");
  await expect(part).toHaveValue("1");
  await part.selectOption("0");
  await expect(now(page)).toHaveAttribute("aria-label", "C, step 1");
  await part.selectOption("");
  await expect(tokens).toHaveCount(12);
});

test("a learner the app cannot hear can tap to the end, and a loop starts over", async ({ page }) => {
  await openOde(page);
  const next = sheet(page).getByRole("button", { name: "Forward one note" });
  await sheet(page).getByLabel("Part of the song").selectOption("0");
  const count = await sheet(page).locator(".sn-token").count();
  for (let i = 1; i < count; i++) await next.click();
  await expect(sheet(page).locator(".sn-finished")).toHaveCount(0);
  await next.click();
  await expect(sheet(page).locator(".sn-finished")).toContainText("You played it!");
  await sheet(page).getByRole("button", { name: "Play it again" }).click();
  await sheet(page).getByRole("button", { name: "Repeat this line" }).click();
  await expect(sheet(page).getByRole("button", { name: "Whole part" })).toHaveAttribute("aria-pressed", "true");
  for (let i = 0; i < 8; i++) await next.click();
  await expect(now(page)).toHaveAttribute("aria-label", "E, step 1");
});

test("the whole lesson works from the keyboard, and focus never leaves the sheet", async ({ page }) => {
  await openOde(page);
  await sheet(page).getByRole("button", { name: "Teach me" }).focus();
  await page.keyboard.press("Enter");
  const focused = () => page.evaluate(() => document.activeElement?.closest(".sticky") ? document.activeElement.textContent : "outside");
  await expect.poll(focused).toBe("My turn ▶");
  await expect(sheet(page).locator(".sn-token.now")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect.poll(focused).toBe("I played it ▶");
  for (let i = 0; i < 8; i++) await page.keyboard.press("Enter");
  await expect(sheet(page).locator(".sn-stages [aria-current]")).toHaveText("On your own");
  await expect(sheet(page).locator(".sn-say")).toHaveAttribute("role", "status");
  // A pedal press during the praise must not undo the finished line.
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  await expect(sheet(page).locator(".sn-stages")).toContainText("Line 2 of");
  await sheet(page).getByRole("button", { name: "Stop teaching" }).click();
  await expect.poll(focused).toBe("Teach me");
  await sheet(page).getByRole("button", { name: "More" }).click();
  await expect(sheet(page).getByLabel("Speed", { exact: true })).toHaveText("100%");
});

test("Teach me still works in a browser that cannot play sound", async ({ page }) => {
  await page.goto("/?forceMissing=audio");
  await page.getByRole("tab", { name: "Learn Steps" }).click();
  await page.getByRole("button", { name: /First Song: Ode to Joy/ }).click();
  await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await expect(sheet(page).locator(".sn-stages [aria-current]")).toHaveText("Follow the light");
});

test("Hear it moves the note along with the music", async ({ page }) => {
  await openOde(page);
  await sheet(page).getByRole("button", { name: "Hear it" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "G, step 4", { timeout: 60_000 });
  await sheet(page).getByRole("button", { name: "Stop" }).click();
  await expect(sheet(page).getByRole("button", { name: "Hear it" })).toBeVisible();
});

test("Teach me plays a line, waits for the learner, then turns the lights off and on again", async ({ page }) => {
  await openOde(page);
  const lit = sheet(page).locator(".sn-key.fill-rh");
  const stage = sheet(page).locator(".sn-stages [aria-current]");
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await expect(stage).toHaveText("Listen");
  await expect(sheet(page).getByRole("button", { name: "My turn" })).toBeVisible({ timeout: 60_000 });
  await sheet(page).getByRole("button", { name: "My turn" }).click();
  await expect(stage).toHaveText("Follow the light");
  await expect(lit).toHaveCount(1);
  await expect(sheet(page).locator(".sn-coach")).toContainText("2 white keys right of middle C");
  const played = sheet(page).getByRole("button", { name: "I played it" });
  // Line 1 is E E F G G F E D.
  for (let i = 0; i < 8; i++) await played.click();
  await expect(stage).toHaveText("On your own");
  await expect(lit).toHaveCount(0);
  // Doing nothing for a while brings the light back.
  await expect(lit).toHaveCount(1, { timeout: 10_000 });
  for (let i = 0; i < 8; i++) await played.click();
  await expect(sheet(page).locator(".sn-stages")).toContainText("Line 2 of");
  await expect(stage).toHaveText("Listen");
  // Skipping ahead ends with the whole tune, and tapping through it reaches the end.
  const skip = sheet(page).getByRole("button", { name: /^Skip to/ });
  while (await skip.count()) await skip.click();
  await expect(sheet(page).locator(".sn-stages")).toHaveText("The whole tune");
  while (await played.count()) await played.click();
  await expect(sheet(page).locator(".sn-finished")).toContainText("You played it!");
  await sheet(page).getByRole("button", { name: "Play it again" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "E, step 1");
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await expect(stage).toHaveText("Listen");
  // Closing in the middle leaves the lesson page on the whole tune.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Loop A–B" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^All Acts/ })).toHaveAttribute("aria-pressed", "true");
});

test("Teach me goes on by itself when the piano is heard, in any octave", async ({ page }) => {
  await openOde(page);
  await sheet(page).getByRole("button", { name: "Teach me" }).click();
  await expect(sheet(page).getByRole("button", { name: "My turn" })).toBeVisible({ timeout: 60_000 });
  // The line plays to its end with nobody touching anything.
  await expect(sheet(page).locator(".sn-stages [aria-current]")).toHaveText("Follow the light", { timeout: 30_000 });
  await sheet(page).getByRole("button", { name: "Listen to my piano" }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "F, step 3", { timeout: 30_000 });
});

for (const [width, height] of [[1024, 768], [768, 1024], [844, 390], [390, 844], [320, 640]] as const) {
  test(`sticky notes fit ${width}x${height} and show the note to play`, async ({ page }) => {
    await openOde(page);
    await page.setViewportSize({ width, height });
    await expect(now(page)).toBeInViewport();
    // The keyboard glides to the note after the screen changes size.
    await expect.poll(() => page.evaluate(() => {
      const root = document.querySelector(".sticky")!;
      const outside = [...root.querySelectorAll("button, .sn-paper")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < -1 || r.right > innerWidth + 1;
      });
      const key = root.querySelector(".sn-key.fill-rh")!.getBoundingClientRect();
      return { outside: outside.length, wide: root.scrollWidth > innerWidth + 1, keyShown: key.left >= 0 && key.right <= innerWidth };
    })).toEqual({ outside: 0, wide: false, keyShown: true });
  });
}

test("the sheet follows the names on the keys, and a Telugu song opens with its exact keys", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("piano61.look", JSON.stringify({ theme: "dark", labels: "scientific" }));
    localStorage.setItem("piano61.sticky.v1", JSON.stringify({ look: "note", letters: "caret", fingers: false }));
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Learn" }).click();
  await page.getByRole("button", { name: /Vara Veena/ }).click();
  await page.getByRole("button", { name: "Sticky notes", exact: true }).click();
  await expect(now(page)).toHaveAttribute("aria-label", "E4, step 1");
  await sheet(page).getByRole("button", { name: "More" }).click();
  const write = sheet(page).getByLabel("Write notes as");
  await expect(write).toHaveValue("");
  await write.selectOption("sargam");
  await expect(now(page)).toHaveAttribute("aria-label", "Ga, step 1");
  await write.selectOption("");
  await expect(now(page)).toHaveAttribute("aria-label", "E4, step 1");
});
