import { describe, expect, it } from "vitest";
import { fullRangeCounts, hitTest, layoutKeyboard } from "../../src/ui/geometry";

describe("geometry", () => {
  it("full range has 36 white and 25 black", () => {
    expect(fullRangeCounts()).toEqual({ white: 36, black: 25 });
  });

  it("black wins inside its rectangle", () => {
    const layout = layoutKeyboard({ width: 720, height: 240, startMidi: 48, endMidi: 72 });
    const black = layout.keys.find((k) => k.midi === 49)!;
    const cx = black.rect.x + black.rect.w / 2;
    const cy = black.rect.h / 2;
    expect(hitTest(layout, cx, cy)).toBe(49);
    expect(hitTest(layout, cx, black.rect.h + 4)).not.toBe(49);
  });

  it("edges hit some key", () => {
    const layout = layoutKeyboard({ width: 500, height: 200, startMidi: 36, endMidi: 60 });
    expect(hitTest(layout, 0, 10)).not.toBeNull();
    expect(hitTest(layout, 499, 10)).not.toBeNull();
  });
});
