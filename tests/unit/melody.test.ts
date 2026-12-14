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
  it("preserves expressive steps and rests with a 90 ms minimum", () => {
    const result = melodyFromPitch(track([[60, 20], [61, 9], [62, 20], [Number.NaN, 15], [64, 8], [Number.NaN, 10], [65, 12]]), true);
    expect(keys(result.expressiveNotes!)).toEqual(["60@0-200", "61@200-290", "62@290-490", "65@820-940"]);
  });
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

  it("does not turn a chain of short slides into a key", () => {
    expect(keys(melodyFromPitch(track([[65, 5], [63, 5], [60, 30]])).notes)).toEqual(["60@0-400"]);
  });

  it("does not retrigger a held key after a short ornament", () => {
    expect(keys(melodyFromPitch(track([[60, 30], [63, 5], [60, 30]])).notes)).toEqual(["60@0-650"]);
  });

  it("retains a continuously voiced phrase with very wide vibrato", () => {
    expect(keys(melodyFromPitch(track([[vibrato(64, 1), 100]])).notes)).toEqual(["64@0-1000"]);
    for (const hz of [5, 6]) {
      expect(keys(melodyFromPitch(track([[(t) => 64 + Math.sin(2 * Math.PI * hz * t * 0.01), 100]])).notes)).toEqual(["64@0-1000"]);
    }
    expect(melodyFromPitch(track(Array.from({ length: 10 }, (_, i) => [i % 2 ? 63 : 65, 10] as [number, number]))).notes.map((n) => n.midi))
      .toEqual([65, 63, 65, 63, 65, 63, 65, 63, 65, 63]);
  });

  it("keeps wider smooth vibrato on its center while preserving deliberate short notes", () => {
    for (const hz of [5, 5.5, 6]) {
      expect(keys(melodyFromPitch(track([[(t) => 64 + 1.1 * Math.sin(2 * Math.PI * hz * t * 0.01), 100]])).notes)).toEqual(["64@0-1000"]);
    }
    expect(keys(melodyFromPitch(track([[60, 30], [61, 9], [60, 30]])).notes)).toEqual(["60@0-300", "61@300-390", "60@390-690"]);
  });

  it("does not mistake repeated short semitone steps for a tuning offset", () => {
    const runs = Array.from({ length: 12 }, (_, i) => [64 + i % 2, 9] as [number, number]);
    expect(Math.abs(tuningOffset(track(runs)))).toBeLessThan(1);
    expect(melodyFromPitch(track(runs)).notes.map((n) => n.midi)).toEqual(runs.map(([pitch]) => pitch));
  });

  it("keeps vibrato centered across a pitch change", () => {
    const wave = (center: number) => (t: number) => center + 1.1 * Math.sin(2 * Math.PI * 5 * t * 0.01);
    expect(melodyFromPitch(track([[wave(64), 54], [wave(67), 54]])).notes.map((n) => n.midi)).toEqual([64, 67]);
  });

  it("preserves a stepped trill and a rising glide", () => {
    const trill = Array.from({ length: 10 }, (_, i) => [i % 2 ? 67 : 64, 10] as [number, number]);
    expect(melodyFromPitch(track(trill)).notes.map((n) => n.midi)).toEqual(trill.map(([pitch]) => pitch));
    const notes = melodyFromPitch(track([[(t) => 60 + t * 0.04, 100]])).notes;
    expect(notes[0]?.midi).toBe(60);
    expect(notes.at(-1)?.midi).toBe(64);
  });

  it("retains directional movement in long glides without emitting sub-90 ms keys", () => {
    for (const [runs, direction] of [
      [[[(t: number) => 60 + 12 * t / 99, 100]], 1],
      [[[60, 30], [(t: number) => 60 + 8 * t / 59, 60], [68, 30]], 1],
      [[[68, 30], [(t: number) => 68 - 8 * t / 59, 60], [60, 30]], -1],
    ] as Array<[Array<[number | ((t: number) => number), number]>, number]>) {
      const notes = melodyFromPitch(track(runs)).notes;
      expect(direction * (notes.at(-1)!.midi - notes[0]!.midi)).toBeGreaterThanOrEqual(7);
      expect(notes.length).toBeGreaterThanOrEqual(3);
      expect(notes.every(note => note.durationMs >= 90)).toBe(true);
      expect(notes.length).toBeLessThanOrEqual(10);
    }
  });

  it("retains a sustained voiced run even when no individual key lasts 90 ms", () => {
    expect(keys(melodyFromPitch(track([[60, 7], [63, 7], [60, 7]])).notes)).toEqual(["60@0-210"]);
  });

  it("ignores breath, bleed and quiet frames and maps loudness to velocity", () => {
    const { notes } = melodyFromPitch(track([[60, 30, 0.2], [62, 30, 0.9, -40], [64, 30, 0.9, -30 + 1e-3], [65, 30, 0.6, -15]]));
    expect(notes.map((n) => [n.midi, n.velocity, n.confidence])).toEqual([[64, 45, 0.9], [65, 78, 0.6]]);
  });

  it("starts a phrase's first note at its quiet attack ramp", () => {
    const { notes } = melodyFromPitch(track([
      [Number.NaN, 10, 0.0, -50],
      [61.6, 1, 0.9, -35], [61.4, 1, 0.9, -34], [61.1, 1, 0.9, -33], [60.6, 1, 0.9, -32], [60.2, 1, 0.9, -31],
      [60, 30, 0.9, -6],
    ]));
    expect(notes.map((n) => n.midi)).toEqual([60]);
    expect(notes[0]!.startMs).toBe(100);
  });

  it("keeps a stationary attack at its level crossing", () => {
    const { notes } = melodyFromPitch(track([
      [Number.NaN, 10, 0.0, -50],
      [60.0, 2, 0.9, -35], [60.0, 2, 0.9, -33], [60.0, 2, 0.9, -31],
      [60, 30, 0.9, -6],
    ]));
    expect(notes.map((n) => n.midi)).toEqual([60]);
    expect(notes[0]!.startMs).toBe(160);
  });

  it("does not reach a note's start back past a rest", () => {
    const { notes } = melodyFromPitch(track([
      [60, 30], [Number.NaN, 10], [61.6, 2], [60.2, 2], [60, 30],
    ]));
    expect(notes.map((n) => n.midi)).toEqual([60, 60]);
    expect(notes[1]!.startMs).toBe(400);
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
