import { describe, expect, it } from "vitest";
import { reviseStep } from "../../src/learn/arrange";
import { makePracticeMap, type DetectedTone } from "../../src/learn/transcribe";
import { noteName } from "../../src/music/pitch";

function program() {
  const tones: DetectedTone[] = [
    { midi: 48, startMs: 100, durationMs: 500, velocity: 70, confidence: 0.8, hz: 0, note: noteName(48), endMs: 600 },
    { midi: 60, startMs: 120, durationMs: 200, velocity: 90, confidence: 0.8, hz: 0, note: noteName(60), endMs: 320 },
    { midi: 64, startMs: 1000, durationMs: 300, velocity: 80, confidence: 0.8, hz: 0, note: noteName(64), endMs: 1300 },
  ];
  return makePracticeMap(tones, { durationSec: 2, bpm: 120, title: "Review", source: "audio" }).program;
}

describe("reviseStep", () => {
  it("preserves attack timing and source data when changing or removing pitches", () => {
    const source = program();
    const before = structuredClone(source);
    const revised = reviseStep(source, 0, [null, 62]);
    expect(source).toEqual(before);
    expect(revised.steps[0]).toMatchObject({ notes: [62], startMs: 120, durationMs: 200, velocity: 90,
      strikes: [{ midi: 62, startMs: 120, durationMs: 200, velocity: 90 }] });
    expect(revised.steps[0]!.cues.map(c => c.midi)).toEqual([62]);
    expect(revised.acts[0]!.stepEnd).toBe(revised.steps.length);
  });

  it("clears review on unchanged notes without altering their original strikes", () => {
    const source = program();
    source.steps[0]!.reviewReason = "Check pitch";
    const strikes = source.steps[0]!.strikes!;
    const revised = reviseStep(source, 0, strikes.map(s => s.midi));
    expect(revised.steps[0]!.reviewReason).toBeUndefined();
    expect(revised.steps[0]!.strikes).toEqual(strikes);
    expect(source.steps[0]!.reviewReason).toBe("Check pitch");
  });

  it("removes an empty step and rebuilds indices and acts", () => {
    const source = program();
    const revised = reviseStep(source, 0, [null, null]);
    expect(revised.steps).toHaveLength(1);
    expect(revised.steps[0]).toMatchObject({ index: 0, notes: [64] });
    expect(revised.acts[0]).toMatchObject({ stepStart: 0, stepEnd: 1 });
    expect(source.steps).toHaveLength(2);
    expect(() => reviseStep(revised, 0, [null])).toThrow("Keep at least one note");
  });

  it("rejects invalid steps, stale pitch lists, and pitches outside the piano", () => {
    const source = program();
    expect(() => reviseStep(source, -1, [])).toThrow("Select a step");
    expect(() => reviseStep(source, 0.5, [])).toThrow("Select a step");
    expect(() => reviseStep(source, 0, [60])).toThrow("Select the step again");
    for (const pitch of [20, 109, 60.5, NaN]) {
      expect(() => reviseStep(source, 0, [pitch, 60])).toThrow("Choose a piano note");
    }
  });
});

it("rechecks hand span and updates the assigned hand after a pitch change", () => {
  const source = program();
  expect(reviseStep(source, 0, [60, 79]).steps[0]!.reviewReason).toContain("Wide chord");
  expect(reviseStep(source, 1, [45]).steps[1]!.cues[0]!.hand).toBe("LH");
});
