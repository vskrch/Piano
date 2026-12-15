import { expect, it } from "vitest";
import { makePracticeMap, type DetectedTone } from "../../src/learn/transcribe";
import { referenceOnsets } from "./score";

it("scores the original pitches, including pitches outside the keyboard display", () => {
  const lead: DetectedTone[] = [60, 64, 100].map((midi, i) => ({ midi, note: "", hz: 0, startMs: i * 300, endMs: i * 300 + 200, durationMs: 200, confidence: 0.9, velocity: 90 }));
  const base = makePracticeMap(lead, { durationSec: 1, bpm: 120, title: "Octaves", source: "audio" }).program;
  expect(referenceOnsets(base, lead, lead)).toEqual([{ midi: 60, startMs: 0 }, { midi: 64, startMs: 300 }, { midi: 100, startMs: 600 }]);
});
