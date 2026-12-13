import { describe, expect, it } from "vitest";
import { arrangeSong } from "../../src/learn/arrange";
import { melodyFromPitch, tuningOffset } from "../../src/learn/melody";
import { isSungLine } from "../../src/learn/modelTranscription";
import { makePracticeMap, type DetectedTone } from "../../src/learn/transcribe";
import type { PitchTrack } from "../../src/learn/vocalPitch";
import { noteName } from "../../src/music/pitch";

/** Pitch track from [pitch(frame) or NaN, frames, confidence, dB] runs at the tracker's 10 ms hop. */
function track(runs: Array<[pitch: number | ((t: number) => number), frames: number, confidence?: number, db?: number]>): PitchTrack {
  const midi: number[] = [];
  const confidence: number[] = [];
  const levelDb: number[] = [];
  for (const [pitch, frames, conf = 0.9, db = -6] of runs) {
    for (let t = 0; t < frames; t++) {
      midi.push(typeof pitch === "number" ? pitch : pitch(t));
      confidence.push(Number.isNaN(pitch) ? 0 : conf);
      levelDb.push(db);
    }
  }
  return { midi: Float32Array.from(midi), confidence: Float32Array.from(confidence), levelDb: Float32Array.from(levelDb) };
}

const keys = (notes: readonly DetectedTone[]) => notes.map((n) => `${n.midi}@${n.startMs}-${n.endMs}`);
const vibrato = (centre: number, depth: number) => (t: number) => centre + depth * Math.sin(2 * Math.PI * 5.5 * t * 0.01);

describe("sung melody", () => {
  it("keeps a wide vibrato on one key and reads the tuning from its centre", () => {
    const sung = track([[vibrato(64, 0.6), 100]]);
    expect(Math.abs(tuningOffset(sung))).toBeLessThan(5);
    const { notes, tuningCents } = melodyFromPitch(sung);
    expect(keys(notes)).toEqual(["64@0-1000"]);
    expect(notes[0]).toMatchObject({ note: noteName(64), source: "voice", velocity: 97, confidence: 0.9 });
    expect(Math.abs(tuningCents)).toBeLessThan(5);
  });

  it("follows step changes and rests at their own times", () => {
    const { notes } = melodyFromPitch(track([[60, 30], [62, 30], [Number.NaN, 20], [64.1, 40]]));
    expect(keys(notes)).toEqual(["60@0-300", "62@300-600", "64@800-1200"]);
  });

  it("compensates a recording tuned off A440 so held notes do not flicker between keys", () => {
    const sharp = track([[60.45, 50], [62.45, 50], [64.45, 50]]);
    expect(tuningOffset(sharp)).toBeCloseTo(45, 0);
    const { notes, tuningCents } = melodyFromPitch(sharp);
    expect(tuningCents).toBe(45);
    expect(notes.map((n) => n.midi)).toEqual([60, 62, 64]);
    expect(tuningOffset(track([[Number.NaN, 40]]))).toBe(0);
  });

  it("folds slides and grace notes into a neighbour and drops isolated blips", () => {
    const { notes } = melodyFromPitch(track([
      [61, 5], [60, 30], [61, 5], [62, 30], // slide into 60 and a grace between 60 and 62
      [Number.NaN, 30], [67, 6], [Number.NaN, 30], // a 60 ms blip on its own
    ]));
    expect(keys(notes)).toEqual(["60@0-400", "62@400-700"]);
  });

  it("ignores breath, bleed and quiet frames and maps loudness to velocity", () => {
    const { notes } = melodyFromPitch(track([[60, 30, 0.2], [62, 30, 0.9, -40], [64, 30, 0.9, -30 + 1e-3], [65, 30, 0.6, -15]]));
    expect(notes.map((n) => [n.midi, n.velocity, n.confidence])).toEqual([[64, 45, 0.9], [65, 78, 0.6]]);
  });
});

const played = (midi: number, startMs: number, durationMs: number, confidence = 0.9): DetectedTone => ({
  midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + durationMs, durationMs, velocity: 90, confidence,
});
const sungNote = (...args: Parameters<typeof played>): DetectedTone => ({ ...played(...args), source: "voice" });

describe("sung line check", () => {
  const rate = 1000;
  const mix = new Float32Array(10 * rate).fill(0.5);
  const line = Array.from({ length: 10 }, (_, i) => sungNote(60 + (i % 3), i * 1000, 600));

  it("accepts a voice that carries the tune through the song", () => {
    expect(isSungLine(line, new Float32Array(mix.length).fill(0.3), mix, rate)).toBe(true);
  });

  it("rejects too few notes, too little singing or separation bleed", () => {
    const voice = new Float32Array(mix.length).fill(0.3);
    expect(isSungLine(line.slice(0, 7), voice, mix, rate)).toBe(false);
    expect(isSungLine(line.map((n) => ({ ...n, durationMs: 100, endMs: n.startMs + 100 })), voice, mix, rate)).toBe(false);
    expect(isSungLine(line, new Float32Array(mix.length).fill(0.1), mix, rate)).toBe(false);
    expect(isSungLine(line, voice, new Float32Array(mix.length), rate)).toBe(false);
  });
});

describe("arranging a sung tune", () => {
  const backing: DetectedTone[] = [0, 2000].flatMap((at) => [45, 52, 57].map((midi) => played(midi, at, 1900, 0.7)));
  const sung = [sungNote(69, 0, 400), sungNote(71, 500, 400, 0.4), sungNote(72, 1000, 900), sungNote(69, 2000, 900)];
  const tones = [...backing, ...sung];
  const base = makePracticeMap(tones, { durationSec: 4, bpm: 120, title: "Sung", source: "audio" }).program;

  it("plays the sung notes and asks for a check only where the voice is unclear", () => {
    const easy = arrangeSong(base, tones, "melody", sung);
    expect(easy.steps.map((s) => s.notes[0]! - easy.octaveShift)).toEqual([69, 71, 72, 69]);
    expect(easy.steps.map((s) => s.reviewReason ?? "")).toEqual(["", "Sung pitch is unclear here", "", ""]);
  });

  it("flags long notes below 0.65 confidence and short notes below 0.8, and no others", () => {
    const line = [sungNote(69, 0, 600, 0.6), sungNote(71, 1000, 120, 0.75), sungNote(72, 2000, 600, 0.7), sungNote(74, 3000, 120, 0.85)];
    const steps = arrangeSong(base, [...backing, ...line], "melody", line).steps;
    expect(steps.map((s) => s.reviewReason ?? "")).toEqual(["Sung pitch is unclear here", "Sung pitch is unclear here", "", ""]);
  });

  it("builds the left-hand bass from the instruments, never the voice", () => {
    const medium = arrangeSong(base, tones, "melody-bass", sung);
    const lh = medium.steps.flatMap((s) => s.cues.filter((c) => c.hand === "LH").map((c) => c.midi));
    expect(lh.length).toBeGreaterThan(0);
    expect(lh.every((midi) => midi < 60)).toBe(true);
  });
});
