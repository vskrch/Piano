import { describe, expect, it } from "vitest";
import { arrangeSong, reviseStep } from "../../src/learn/arrange";
import { REPEAT_CONFIRMED, REPEAT_CORRECTED, resolveFlags } from "../../src/learn/flagResolve";
import type { FingerCue, PracticeProgram, PracticeStep } from "../../src/learn/lessons";
import { makePracticeMap, type DetectedTone } from "../../src/learn/transcribe";
import { noteName } from "../../src/music/pitch";

interface N { midi: number; ms?: number; flag?: string; hand?: "RH" | "LH" }

function step(index: number, startMs: number, n: N): PracticeStep {
  const cue: FingerCue = { midi: n.midi, note: noteName(n.midi), finger: 2, hand: n.hand ?? "RH" };
  return {
    index, actIndex: 0, notes: [n.midi], cues: [cue], label: cue.note, startMs, durationMs: n.ms ?? 400, velocity: 90,
    ...(n.flag ? { reviewReason: n.flag } : {}),
  };
}

function program(notes: readonly N[], keySignature = "C Major", id = "song-melody"): PracticeProgram {
  let t = 0;
  const steps = notes.map((n, i) => { const s = step(i, t, n); t += (n.ms ?? 400) + 50; return s; });
  return {
    id, title: "t", subtitle: "", source: "audio", level: "Custom", bpm: 100, keySignature,
    suggestedStartMidi: 60, handTip: "", acts: [], steps,
  };
}

const REFRAIN = [64, 67, 69, 67, 64, 62, 60, 62];
const FLAG = "Sung pitch is unclear here";
const phrase = (notes: readonly number[], shift = 0): N[] => notes.map(midi => ({ midi: midi + shift }));
/** A different tune between refrains, so each refrain's edges see the same neighbours only where the song repeats. */
const verse = (seed: number): N[] => [0, 3, 5, 8, 10].map(i => ({ midi: 55 + ((i * seed) % 11) }));
const pitches = (p: PracticeProgram): number[] => p.steps.map(s => s.notes[0]!);

describe("repeat-consistency resolver", () => {
  const withRefrains = (edit: (notes: N[]) => void): PracticeProgram => {
    const notes = [...phrase(REFRAIN), ...verse(7), ...phrase(REFRAIN), ...verse(5), ...phrase(REFRAIN)];
    edit(notes);
    return program(notes);
  };

  it("corrects a planted wrong pitch from the repeats and keeps it flagged for a check by ear", () => {
    const base = withRefrains(notes => { notes[13 + 3] = { midi: 72, flag: FLAG }; });
    const { program: out, corrected, confirmed } = resolveFlags(base, reviseStep);
    expect([corrected, confirmed]).toEqual([1, 0]);
    expect(out.steps[16]!.notes).toEqual([67]);
    expect(out.steps[16]!.cues[0]).toMatchObject({ midi: 67, note: "G4", hand: "RH" });
    expect(out.steps[16]!.strikes?.[0]?.midi).toBe(67);
    expect(out.steps[16]!.reviewReason).toBe(REPEAT_CORRECTED);
    expect(REPEAT_CORRECTED).toContain("Check by ear");
    expect(out.steps[16]!.startMs).toBe(base.steps[16]!.startMs);
    expect(base.steps[16]!.notes).toEqual([72]);
  });

  it("marks a flagged note that already matches the repeats as likely right, without clearing the flag", () => {
    const base = withRefrains(notes => { notes[13 + 2] = { midi: 69, flag: FLAG }; });
    const { program: out, confirmed, corrected } = resolveFlags(base, reviseStep);
    expect([confirmed, corrected]).toEqual([1, 0]);
    expect(out.steps[15]!.reviewReason).toBe(REPEAT_CONFIRMED);
    expect(REPEAT_CONFIRMED).toBe("Matches the repeated phrase. Likely right.");
    expect(pitches(out)).toEqual(pitches(base));
    expect(base.steps[15]!.reviewReason).toBe(FLAG);
  });

  it("leaves the step alone when the repeats disagree", () => {
    const base = withRefrains(notes => {
      notes[13 + 3] = { midi: 72, flag: FLAG };
      notes[3] = { midi: 65 };
    });
    const { program: out, confirmed, corrected } = resolveFlags(base, reviseStep);
    expect([confirmed, corrected]).toEqual([0, 0]);
    expect(out).toBe(base);
  });

  it("does nothing without a single repeated phrase", () => {
    const base = program([...phrase(REFRAIN), ...verse(7)].map((n, i) => (i === 3 ? { ...n, flag: FLAG } : n)));
    const { program: out, confirmed, corrected } = resolveFlags(base, reviseStep);
    expect([confirmed, corrected]).toEqual([0, 0]);
    expect(out).toBe(base);
  });

  it("accepts one counterpart only with six matching context notes", () => {
    const weak = program([...phrase(REFRAIN.slice(0, 5)), ...verse(7), ...phrase(REFRAIN.slice(0, 5)).map((n, i) => (i === 2 ? { ...n, midi: 72, flag: FLAG } : n))]);
    expect(resolveFlags(weak, reviseStep).corrected).toBe(0);
    const strong = program([...phrase(REFRAIN), ...verse(7), ...phrase(REFRAIN).map((n, i) => (i === 3 ? { ...n, midi: 72, flag: FLAG } : n))]);
    const out = resolveFlags(strong, reviseStep);
    expect(out.corrected).toBe(1);
    expect(out.program.steps[16]!.notes).toEqual([67]);
  });

  it("resolves a final refrain sung a fourth higher against the earlier ones", () => {
    const notes = [...phrase(REFRAIN), ...verse(7), ...phrase(REFRAIN), ...verse(5), ...phrase(REFRAIN, 5)];
    notes[26 + 3] = { midi: 76, flag: FLAG };
    const { program: out, corrected, confirmed } = resolveFlags(program(notes), reviseStep);
    expect([corrected, confirmed]).toEqual([1, 0]);
    expect(out.steps[29]!.notes).toEqual([72]);
    expect(out.steps[29]!.reviewReason).toBe(REPEAT_CORRECTED);
  });

  it("confirms a transposed refrain note that already matches", () => {
    const notes = [...phrase(REFRAIN), ...verse(7), ...phrase(REFRAIN), ...verse(5), ...phrase(REFRAIN, 5)];
    notes[26 + 3] = { midi: 72, flag: FLAG };
    const out = resolveFlags(program(notes), reviseStep);
    expect([out.confirmed, out.corrected]).toEqual([1, 0]);
    expect(out.program.steps[29]!.reviewReason).toBe(REPEAT_CONFIRMED);
  });

  it("refuses repeats whose rhythm is too different", () => {
    const notes = [...phrase(REFRAIN), ...verse(7), ...phrase(REFRAIN), ...verse(5), ...phrase(REFRAIN)].map((n, i) => (i >= 26 ? { ...n, ms: 900 } : i >= 13 ? { ...n, ms: 380 } : n));
    notes[16] = { midi: 72, ms: 400, flag: FLAG };
    const { program: out } = resolveFlags(program(notes), reviseStep);
    expect(pitches(out)[16]).toBe(67);
    const slow = notes.map((n, i) => (i === 16 ? { ...n, ms: 400 } : { ...n, ms: 2000 }));
    expect(resolveFlags(program(slow), reviseStep).program.steps[16]!.notes).toEqual([72]);
  });

  it("ends the context at a flagged neighbour instead of reading past it", () => {
    const run = (...flagged: [number, number][]) => resolveFlags(withRefrains(notes => { for (const [at, midi] of flagged) notes[at] = { midi, flag: FLAG }; }), reviseStep);
    expect(run([16, 72], [17, 70]).corrected).toBe(0);
    expect(run([16, 72], [18, 71]).corrected).toBe(0);
    const spaced = run([16, 72], [30, 70]);
    expect(spaced.corrected).toBe(2);
    expect([pitches(spaced.program)[16], pitches(spaced.program)[30]]).toEqual([67, 64]);
  });

  it("does not turn a correction into a second correction or a confirmed note when run again", () => {
    const base = withRefrains(notes => { notes[13 + 3] = { midi: 72, flag: FLAG }; notes[2] = { midi: 69, flag: FLAG }; });
    const once = resolveFlags(base, reviseStep);
    const again = resolveFlags(once.program, reviseStep);
    expect([again.confirmed, again.corrected]).toEqual([0, 0]);
    expect(again.program.steps.map(s => s.reviewReason)).toEqual(once.program.steps.map(s => s.reviewReason));
  });

  it("refuses a correction whose pitch class is outside the song's key", () => {
    const blue = [64, 67, 69, 66, 69, 67, 64, 62];
    const notes = [...phrase(blue), ...phrase([60, 60, 62, 64, 62]), ...phrase(blue), ...phrase([62, 64, 64, 60, 60]), ...phrase(blue)];
    notes[26 + 3] = { midi: 80, flag: FLAG };
    const refused = resolveFlags(program(notes, "C Major"), reviseStep);
    expect(refused.corrected).toBe(0);
    expect(refused.program.steps[29]!.notes).toEqual([80]);
    expect(refused.program.steps[29]!.reviewReason).toBe(FLAG);
    const allowed = resolveFlags(program(notes, "G Major"), reviseStep);
    expect(allowed.corrected).toBe(1);
    expect(allowed.program.steps[29]!.notes).toEqual([66]);
  });

  it("refuses a correction to a pitch class used nowhere else in the tune", () => {
    const X = [64, 67, 69, 72, 69, 67, 64, 62];
    const build = (verse: number[]) => {
      const notes = [...phrase(X), ...phrase(verse), ...phrase(X), ...phrase([62, 64, 64, 60, 60]), ...phrase(X, 5)];
      notes[26 + 3] = { midi: 80, flag: FLAG };
      return notes;
    };
    for (const key of ["C Major", "unknown"]) {
      const out = resolveFlags(program(build([60, 60, 62, 64, 62]), key), reviseStep);
      expect(out.corrected).toBe(0);
      expect(out.program.steps[29]!.notes).toEqual([80]);
    }
    const heardElsewhere = resolveFlags(program(build([60, 65, 62, 64, 62]), "C Major"), reviseStep);
    expect(heardElsewhere.corrected).toBe(1);
    expect(heardElsewhere.program.steps[29]!.notes).toEqual([77]);
  });

  it("applies a minor key's raised sixth and seventh, and ignores an unreadable key name", () => {
    const X = [64, 67, 69, 72, 69, 67, 64, 62];
    const notes = [...phrase(X), ...phrase([60, 60, 62, 64, 62]), ...phrase(X), ...phrase([62, 64, 64, 60, 60]), ...phrase(X, 7)];
    notes[26 + 3] = { midi: 80, flag: FLAG };
    expect(resolveFlags(program(notes, "A Minor"), reviseStep).corrected).toBe(1);
    expect(resolveFlags(program(notes, "unknown"), reviseStep).corrected).toBe(1);
    expect(resolveFlags(program(notes, "C# Minor"), reviseStep).corrected).toBe(0);
  });

  it("marks a melody note that shares its step with a bass note, but leaves a different one on such a step unchanged", () => {
    const base = withRefrains(notes => { notes[15] = { midi: 69, flag: FLAG }; notes[18] = { midi: 71, flag: FLAG }; });
    const steps = base.steps.map(s => (s.index === 15 || s.index === 18
      ? { ...s, notes: [45, s.notes[0]!], cues: [{ midi: 45, note: noteName(45), finger: 5 as const, hand: "LH" as const }, s.cues[0]!] }
      : s));
    const out = resolveFlags({ ...base, steps }, reviseStep);
    expect([out.confirmed, out.corrected]).toEqual([1, 0]);
    expect(out.program.steps[15]!.reviewReason).toBe(REPEAT_CONFIRMED);
    expect(out.program.steps[18]!.notes).toEqual([45, 71]);
    expect(out.program.steps[18]!.reviewReason).toBe(FLAG);
  });

  it("does not use chords as evidence or change them", () => {
    const chord = (s: PracticeStep): PracticeStep => ({
      ...s, notes: [s.notes[0]!, s.notes[0]! + 4],
      cues: [s.cues[0]!, { ...s.cues[0]!, midi: s.notes[0]! + 4, note: noteName(s.notes[0]! + 4), finger: 4 }],
    });
    const base = withRefrains(notes => { notes[13 + 3] = { midi: 72, flag: FLAG }; });
    const steps = base.steps.map(s => (s.index === 15 ? chord(s) : s));
    const out = resolveFlags({ ...base, steps }, reviseStep);
    expect(out.corrected + out.confirmed).toBe(0);
    expect(out.program.steps[15]).toBe(steps[15]);
  });

  it("never changes an unflagged step, over random programs", () => {
    let seed = 12345;
    const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    let touched = 0;
    for (let trial = 0; trial < 200; trial++) {
      const motif = Array.from({ length: 3 + Math.floor(rand() * 5) }, () => 55 + Math.floor(rand() * 20));
      const notes: N[] = [];
      for (let r = 0; r < 4; r++) {
        notes.push(...phrase(motif, Math.floor(rand() * 3)));
        for (let k = 0; k < Math.floor(rand() * 4); k++) notes.push({ midi: 50 + Math.floor(rand() * 30) });
      }
      const flagged = new Set<number>();
      notes.forEach((n, i) => { if (rand() < 0.2) { flagged.add(i); n.flag = FLAG; if (rand() < 0.5) n.midi += 1 + Math.floor(rand() * 4); } });
      const before = program(notes);
      const { program: out, confirmed, corrected } = resolveFlags(before, reviseStep);
      touched += confirmed + corrected;
      out.steps.forEach((s, i) => {
        if (!flagged.has(i)) expect(s).toEqual(before.steps[i]);
      });
      expect(out.steps.length).toBe(before.steps.length);
      expect(out.steps.every((s, i) => !flagged.has(i) || s.reviewReason !== undefined)).toBe(true);
      expect(out.steps.filter(s => s.reviewReason === REPEAT_CONFIRMED).length).toBe(confirmed);
      expect(out.steps.filter(s => s.reviewReason === REPEAT_CORRECTED).length).toBe(corrected);
    }
    expect(touched).toBeGreaterThan(0);
  });

  it("stays fast on 2,000 steps with hundreds of flags", () => {
    const notes: N[] = [];
    for (let i = 0; i < 250; i++) notes.push(...phrase(REFRAIN));
    notes.forEach((n, i) => { if (i % 9 === 4) { n.flag = FLAG; n.midi += 5; } });
    expect(notes).toHaveLength(2000);
    const started = performance.now();
    const out = resolveFlags(program(notes), reviseStep);
    const elapsedMs = performance.now() - started;
    console.log(`resolveFlags on 2,000 steps with ${out.corrected} corrections: ${elapsedMs.toFixed(0)} ms`);
    // A loose bound for slow, instrumented runners: it catches an order-of-magnitude or complexity regression only.
    expect(elapsedMs).toBeLessThan(10_000);
    expect(out.corrected).toBeGreaterThan(150);
    expect(pitches(out.program)).toEqual(Array.from({ length: 250 }, () => REFRAIN).flat());
  }, 30_000);
});

describe("flag accuracy on synthetic songs with repeats and planted errors", () => {
  const voice = (midi: number, startMs: number, confidence: number): DetectedTone => ({
    midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + 400, durationMs: 400, velocity: 90, confidence, source: "voice",
  });
  /** Truth: refrain, verse, refrain, verse, refrain. Planted: doubtful, wrong notes in the refrains. */
  const truth = [...REFRAIN, 55, 58, 60, 63, 65, ...REFRAIN, 56, 59, 61, 64, 66, ...REFRAIN];
  const planted = new Map([[3, 72], [31, 73]]);
  const heard = truth.map((m, i) => voice(planted.get(i) ?? m, i * 500, planted.has(i) ? 0.3 : 0.9));
  const base = makePracticeMap(heard, { durationSec: 22, bpm: 120, title: "Repeats", source: "audio" }).program;

  it("fixes planted errors in melody arrangements without introducing any", () => {
    for (const level of ["melody", "original", "expressive"] as const) {
      const out = arrangeSong(base, [], level, heard);
      const shift = out.steps[0]!.notes[0]! - truth[0]!;
      const errors = out.steps.filter((s, i) => (s.strikes?.[0]?.midi ?? s.notes[0]!) - (level === "melody" ? shift : 0) !== truth[i]).length;
      const flags = out.steps.filter(s => s.reviewReason !== undefined && s.reviewReason !== REPEAT_CORRECTED).length;
      expect(errors).toBe(0);
      expect(flags).toBe(0);
      expect(out.steps.filter(s => s.reviewReason === REPEAT_CORRECTED).length).toBeGreaterThan(0);
    }
  });

  it("is applied by arrangeSong for melody versions, with the changed notes still flagged", () => {
    const easy = arrangeSong(base, [], "melody", heard);
    const reasons = easy.steps.map(s => s.reviewReason);
    expect(reasons.filter(r => r === REPEAT_CORRECTED).length).toBeGreaterThan(0);
    expect(reasons.filter(r => r === FLAG)).toHaveLength(0);
    expect(easy.steps.map(s => s.notes[0])).toHaveLength(truth.length);
  });

  it("leaves the full arrangement exactly as heard", () => {
    const full = arrangeSong(base, [], "full", heard);
    expect(full.steps.map(s => s.reviewReason)).toEqual(base.steps.map(s => s.reviewReason));
    expect(full.steps.map(s => s.notes)).toEqual(base.steps.map(s => s.notes));
  });
});
