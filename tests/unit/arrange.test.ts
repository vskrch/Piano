import { describe, expect, it } from "vitest";
import { arrangeSong, bassLine, comfortShift, extractMelody, findSections } from "../../src/learn/arrange";
import { fingeringProblems } from "../../src/learn/course";
import { makePracticeMap, type DetectedTone } from "../../src/learn/transcribe";
import { cleanTones } from "../../src/learn/modelTranscription";
import { noteName } from "../../src/music/pitch";

const tone = (midi: number, startMs: number, durationMs: number, confidence = 0.8): DetectedTone => ({
  midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + durationMs, durationMs, velocity: 90, confidence,
});

/** Four bars at 120 BPM: a tune on top, a held chord each bar, an off-beat chord under a held tune note. */
function song(tune: number[], chordRoots: number[], offsetMs = 0): DetectedTone[] {
  const out: DetectedTone[] = [];
  tune.forEach((m, i) => out.push(tone(m, offsetMs + i * 500, i % 4 === 3 ? 900 : 450)));
  chordRoots.forEach((root, bar) => {
    for (const m of [root, root + 4, root + 7]) out.push(tone(m, offsetMs + bar * 2000, 1900, 0.6));
    for (const m of [root + 4, root + 7]) out.push(tone(m, offsetMs + bar * 2000 + 1750, 200, 0.55));
  });
  return out;
}

const A = [72, 74, 76, 72, 72, 74, 76, 72];
const B = [76, 77, 79, 79, 76, 77, 79, 79];

describe("model clean-up", () => {
  it("joins sung notes the model split, keeps real re-strikes, drops glide ghosts", () => {
    const withOnset = (t: DetectedTone, onset: number) => ({ ...t, onset });
    const cleaned = cleanTones([
      withOnset(tone(60, 290, 163), 0.98), withOnset(tone(60, 453, 429), 0.66),
      withOnset(tone(62, 900, 300), 0.97), withOnset(tone(62, 1200, 300), 0.95),
      withOnset(tone(64, 1500, 160, 0.24), 0.51), withOnset(tone(64, 1670, 400), 0.98),
    ]);
    expect(cleaned.map((t) => `${t.midi}@${t.startMs}/${t.durationMs}`)).toEqual(["60@290/592", "62@900/300", "62@1200/300", "64@1670/400"]);
    expect(cleanTones([tone(60, 0, 100), tone(60, 100, 100)])).toHaveLength(2);
  });
});

describe("song arranger", () => {
  it("keeps the tune and drops the accompaniment", () => {
    const melody = extractMelody(song([...A, ...B], [48, 53, 48, 55]));
    expect(melody.map((t) => t.midi)).toEqual([...A, ...B]);
  });

  it("skips bass-only onsets and repairs isolated octave errors", () => {
    const tones = [tone(36, 0, 400), tone(64, 500, 400), tone(79, 1000, 400), tone(65, 1500, 400), tone(67, 2000, 400)];
    expect(extractMelody(tones).map((t) => t.midi)).toEqual([64, 67, 65, 67]);
  });

  it("moves low tunes into easy right-hand range", () => {
    expect(comfortShift([tone(48, 0, 1), tone(50, 0, 1), tone(52, 0, 1)])).toBe(12);
    expect(comfortShift([tone(86, 0, 1), tone(88, 0, 1), tone(84, 0, 1)])).toBe(-12);
    expect(comfortShift([tone(64, 0, 1)])).toBe(0);
    expect(comfortShift([])).toBe(0);
  });

  it("adds a left-hand bass note only when the harmony changes", () => {
    const bass = bassLine(song([...A, ...B], [48, 53, 53, 55]), 120);
    expect(bass.map((b) => b.midi)).toEqual([48, 53, 55]);
    expect(bass.map((b) => b.chord)).toEqual(["C", "F", "G"]);
  });

  it("labels repeated phrases so the act map reads A, B, A", () => {
    const tones = [...song(A, [48, 53]), ...song(B, [48, 55], 5000), ...song(A, [48, 53], 10000)];
    const base = makePracticeMap(tones, { durationSec: 15, bpm: 120, title: "ABA", source: "audio" }).program;
    const melody = arrangeSong(base, tones, "melody");
    const labels = findSections(melody.steps, 120).map((s) => `${s.label}${s.repeat ? "'" : ""}`);
    expect(labels).toEqual(["A", "B", "A'"]);
    expect(melody.acts.map((a) => a.title)).toEqual(["Act 1 · Part A", "Act 2 · Part B", "Act 3 · Part A (repeat)"]);
    expect(melody.acts.at(-1)!.stepEnd).toBe(melody.steps.length);
    expect(melody.steps.every((s) => s.cues.every((c) => c.hand === "RH"))).toBe(true);
    expect(fingeringProblems(melody)).toEqual([]);
  });

  it("builds easy, medium and full practice versions", () => {
    const tones = song([...A, ...B].map((m) => m - 24), [36, 41, 36, 43]);
    const base = makePracticeMap(tones, { durationSec: 8, bpm: 120, title: "Low song", source: "audio" }).program;
    const easy = arrangeSong(base, tones, "melody");
    expect(easy.octaveShift).toBe(12);
    expect(easy.subtitle).toMatch(/moved up an octave/);
    const medium = arrangeSong(base, tones, "melody-bass");
    expect(medium.steps.some((s) => s.cues.some((c) => c.hand === "LH"))).toBe(true);
    expect(medium.steps.map((s) => s.index)).toEqual(medium.steps.map((_, i) => i));
    expect(medium.steps.some((s) => s.chord)).toBe(true);
    const full = arrangeSong(base, tones, "full");
    expect(full.steps.length).toBe(base.steps.length);
    expect(full.arrangement).toBe("full");
    expect(findSections([], 100)).toEqual([]);
  });
});
