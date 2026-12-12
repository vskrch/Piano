import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PointerRouter } from "../../src/input/pointers";
import {
  acceptsPointer,
  coalescedClientPoints,
  localFromClient,
} from "../../src/input/surface";
import { resolveAttack, validateManifest } from "../../src/packs/manifest";
import { hitTest, layoutDualRow, layoutKeyboard, traversedKeys } from "../../src/ui/geometry";

function keyCenter(layout: ReturnType<typeof layoutKeyboard>, midi: number) {
  const key = layout.keys.find((k) => k.midi === midi && !k.black) ?? layout.keys.find((k) => k.midi === midi);
  if (!key) throw new Error(`missing ${midi}`);
  return { x: key.rect.x + key.rect.w * 0.5, y: key.rect.y + key.rect.h * 0.8 };
}

describe("quality loop input and coverage", () => {
  it("covers interior samples of every overview key", () => {
    const layout = layoutKeyboard({ width: 1200, height: 280, startMidi: 36, endMidi: 96 });
    let hits = 0;
    let total = 0;
    for (const key of layout.keys) {
      for (const fx of [0.2, 0.5, 0.8]) {
        for (const fy of key.black ? [0.2, 0.4] : [0.75, 0.9]) {
          total += 1;
          const x = key.rect.x + key.rect.w * fx;
          const y = key.rect.y + key.rect.h * fy;
          if (hitTest(layout, x, y) === key.midi) hits += 1;
        }
      }
    }
    expect(total).toBeGreaterThan(200);
    expect(hits / total).toBeGreaterThan(0.99);
  });

  it("interpolates a fast white-key glide without dropping traversed notes", () => {
    const layout = layoutKeyboard({ width: 720, height: 240, startMidi: 48, endMidi: 72 });
    const a = keyCenter(layout, 60);
    const b = keyCenter(layout, 67);
    const path = traversedKeys(layout, a.x, a.y, b.x, b.y);
    expect(path[0]).toBe(60);
    expect(path.at(-1)).toBe(67);
    expect(path).toEqual(expect.arrayContaining([60, 62, 64, 65, 67]));
  });

  it("router emits release-then-attack along a glide", () => {
    const layout = layoutKeyboard({ width: 720, height: 240, startMidi: 48, endMidi: 72 });
    const events: string[] = [];
    const router = new PointerRouter(
      {
        down: (_id, midi) => events.push(`on:${midi}`),
        up: (id) => events.push(`up:${id}`),
      },
      (x, y) => hitTest(layout, x, y),
      () => 96,
    );
    const a = keyCenter(layout, 60);
    const b = keyCenter(layout, 67);
    router.down(1, a.x, a.y);
    router.move(1, b.x, b.y);
    router.up(1);
    expect(events.filter((e) => e.startsWith("on:")).map((e) => e.slice(3))).toEqual(
      expect.arrayContaining(["60", "62", "64", "65", "67"]),
    );
  });

  it("ignores extra mouse buttons and maps cached origin", () => {
    expect(acceptsPointer(0, "mouse")).toBe(true);
    expect(acceptsPointer(2, "mouse")).toBe(false);
    expect(acceptsPointer(0, "touch")).toBe(true);
    expect(localFromClient(40, 80, { left: 10, top: 20 })).toEqual({ x: 30, y: 60 });
  });

  it("uses coalesced move samples when present", () => {
    const pts = coalescedClientPoints({
      clientX: 9,
      clientY: 8,
      getCoalescedEvents: () => [
        { clientX: 1, clientY: 2 },
        { clientX: 3, clientY: 4 },
      ],
    });
    expect(pts).toEqual([
      { clientX: 1, clientY: 2 },
      { clientX: 3, clientY: 4 },
    ]);
  });

  it("keeps handler-proxy hit and zone resolve p95 under 5 ms", () => {
    const layout = layoutDualRow({ width: 720, height: 280, leftStart: 36, rightStart: 60, octaves: 2 });
    const man = validateManifest(JSON.parse(readFileSync(resolve("public/packs/fixture-sine/manifest.json"), "utf8")));
    const times: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const x = 10 + (i % 700);
      const y = 10 + (i % 250);
      const t0 = performance.now();
      const midi = hitTest(layout, x, y);
      if (midi != null) resolveAttack(man, midi, 1 + (i % 127));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    expect(p95).toBeLessThan(5);
  });

  it("note-on pointer handlers do not read layout", () => {
    const src = readFileSync(resolve("src/ui/App.tsx"), "utf8");
    const keysBlock = src.slice(src.indexOf('className="keys"'));
    expect(keysBlock.includes("getBoundingClientRect")).toBe(false);
    expect(src.includes("getCoalescedEvents") || src.includes("coalescedClientPoints")).toBe(true);
    expect(src.includes("Metro level") || src.includes('aria-label="Metro level"')).toBe(true);
    expect(src.includes("Fullscreen")).toBe(true);
    expect(src.includes("dualStart")).toBe(true);
    const log = src.slice(src.indexOf("const logEvent"), src.indexOf("const refreshSurface"));
    expect(log.includes("persistJournalChunk")).toBe(false);
    expect(log.includes("queuePersist") || log.includes("requestAnimationFrame")).toBe(true);
  });
});
