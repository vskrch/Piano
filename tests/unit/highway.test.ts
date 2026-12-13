import { describe, expect, it } from "vitest";
import { COURSE_LESSONS } from "../../src/learn/course";
import { layoutKeyboard } from "../../src/ui/geometry";
import { highwayBars } from "../../src/ui/highway";

const lesson = COURSE_LESSONS.find((l) => l.id === "step-16-two-hands")!;
const layout = layoutKeyboard({ width: 1000, height: 300, startMidi: 36, endMidi: 84 });
const scope = { start: 0, end: lesson.steps.length };

describe("note highway", () => {
  it("lands the current step on the keys and stacks the next ones above it", () => {
    const bars = highwayBars(lesson, layout, scope, "right", { height: 200, mode: "follow", stepIndex: 0, nowSec: 0, pxPerSec: 80, speed: 1 });
    const current = bars.filter((b) => b.current);
    expect(current.map((b) => b.midi).sort()).toEqual([48, 52, 55, 60]);
    expect(current.every((b) => Math.abs(b.y + b.h - 200) < 1e-9)).toBe(true);
    expect(current.filter((b) => b.auto).map((b) => b.midi).sort()).toEqual([48, 52, 55]);
    const c4 = layout.keys.find((k) => k.midi === 60)!.rect;
    const bar = current.find((b) => b.midi === 60)!;
    expect(bar.x).toBeGreaterThanOrEqual(c4.x);
    expect(bar.x + bar.w).toBeLessThanOrEqual(c4.x + c4.w);
    const next = bars.find((b) => !b.current)!;
    expect(next.y + next.h).toBeLessThan(200);
  });

  it("falls with playback time and skips keys that are off screen", () => {
    const view = { height: 200, mode: "clock" as const, stepIndex: 0, nowSec: 0, pxPerSec: 80, speed: 1 };
    const atStart = highwayBars(lesson, layout, scope, "both", view);
    const later = highwayBars(lesson, layout, scope, "both", { ...view, nowSec: 0.5 });
    const first = (bars: typeof atStart) => bars.find((b) => b.midi === 67)!;
    expect(first(later).y - first(atStart).y).toBeCloseTo(40, 6);
    expect(atStart.every((b) => !b.current && !b.auto)).toBe(true);
    const narrow = layoutKeyboard({ width: 400, height: 300, startMidi: 60, endMidi: 72 });
    expect(highwayBars(lesson, narrow, scope, "both", view).every((b) => b.midi >= 60)).toBe(true);
    expect(highwayBars(lesson, layout, { start: 2, end: 2 }, "both", view)).toEqual([]);
    expect(highwayBars(lesson, layout, scope, "both", { ...view, nowSec: 999 })).toEqual([]);
  });
});
