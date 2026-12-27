import { describe, expect, it } from "vitest";
import { arrangeSong, bassLine, comfortShift, extractMelody, findSections, reviseStep } from "../../src/learn/arrange";
import { fingeringProblems } from "../../src/learn/course";
import { makePracticeMap, recognizeChord, type DetectedTone } from "../../src/learn/transcribe";
import { cleanTones } from "../../src/learn/modelTranscription";
import { planNotes, passageSeconds } from "../../src/learn/session";
import { noteName } from "../../src/music/pitch";

const tone = (midi: number, startMs: number, durationMs: number, confidence = 0.8): DetectedTone => ({
  midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + durationMs, durationMs, velocity: 90, confidence,
});

it("keeps original octaves and exact strikes in original and expressive melodies", () => {
  const lead = [{ ...tone(28, 100, 3000), source: "voice" as const }];
  const base = makePracticeMap(lead, { durationSec: 4, bpm: 120, title: "Original", source: "audio" }).program;
  for (const level of ["original", "expressive"] as const) {
    const program = arrangeSong(base, lead, level, lead);
    expect(program.octaveShift).toBe(0);
    expect(program.steps[0]!.strikes?.[0]).toMatchObject({ midi: 28, startMs: 100, durationMs: 3000 });
    expect(program.steps[0]!.notes).toEqual([40]);
    expect(program.steps[0]!.cues[0]!.hand).toBe("RH");
    expect(reviseStep(program, 0, [40]).steps[0]!.cues[0]!.hand).toBe("RH");
  }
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

  it("follows a mid lead when higher mix notes sit above it", () => {
    const lead = [62, 65, 64, 62, 60, 62];
    const tones: DetectedTone[] = [];
    lead.forEach((midi, i) => {
      tones.push(tone(midi, i * 500, 420, 0.72));
      tones.push(tone(midi + 14, i * 500 + 20, 150, 0.84));
      tones.push(tone(45, i * 500, 480, 0.6));
    });
    expect(extractMelody(tones).map((t) => t.midi)).toEqual(lead);
  });

  it("joins split syllables and drops a leftover blip", () => {
    const tones = [
      tone(60, 0, 400), tone(62, 500, 400), tone(64, 1000, 400),
      tone(65, 1500, 50), tone(65, 1580, 280), tone(67, 2100, 40),
    ];
    expect(extractMelody(tones).map((t) => `${t.midi}/${t.durationMs}`)).toEqual(["60/400", "62/400", "64/400", "65/360"]);
  });

  it("keeps a playable line when every detected note is below the melody range", () => {
    const bassOnly = [tone(36, 0, 500), tone(41, 600, 500), tone(43, 1200, 500)];
    expect(extractMelody(bassOnly).map((t) => t.midi)).toEqual([36, 41, 43]);
    const base = makePracticeMap(bassOnly, { durationSec: 2, bpm: 120, title: "Bass", source: "audio" }).program;
    expect(arrangeSong(base, bassOnly, "melody").steps).toHaveLength(3);
  });

  it("moves low tunes into easy right-hand range", () => {
    expect(comfortShift([tone(48, 0, 1), tone(50, 0, 1), tone(52, 0, 1)])).toBe(12);
    expect(comfortShift([tone(86, 0, 1), tone(88, 0, 1), tone(84, 0, 1)])).toBe(-12);
    expect(comfortShift([tone(64, 0, 1)])).toBe(0);
    expect(comfortShift([])).toBe(0);
  });

  it("keeps the transcription key when simplifying an arrangement", () => {
    const tones = song([...A, ...B], [48, 53, 48, 55]);
    const base = makePracticeMap(tones, { durationSec: 8, bpm: 120, title: "Key", source: "audio" }).program;
    const easy = arrangeSong(base, tones, "melody");
    const full = arrangeSong(base, tones, "full");
    expect(easy.keySignature).toBe(base.keySignature);
    expect(full.keySignature).toBe(base.keySignature);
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

  it("keeps the recording key and follows a mixed-recording lead line", () => {
    const jumping = Array.from({ length: 24 }, (_, i) => tone(i % 2 === 0 ? 74 : 57, i * 180, 160, 0.7));
    const lead = [60, 62, 64, 65, 64, 62, 60, 62].map((midi, i) => tone(midi, 200 + i * 400, 320));
    const base = makePracticeMap(jumping, { durationSec: 5, bpm: 100, title: "Mix", source: "audio" }).program;
    const easy = arrangeSong(base, jumping, "melody", lead);
    expect(easy.keySignature).toBe(base.keySignature);
    expect(easy.steps.map((step) => step.notes[0])).toEqual(lead.map((tone) => tone.midi));
    const ignored = arrangeSong(base, jumping, "melody");
    expect(ignored.steps[0]!.notes[0]).not.toBe(lead[0]!.midi);
  });

  it("does not schedule one pitch twice in the same step", () => {
    const tones = [tone(60, 0, 300), tone(60, 10, 280), tone(64, 0, 300)];
    const base = makePracticeMap(tones, { durationSec: 1, bpm: 120, title: "Split", source: "audio" }).program;
    expect(base.steps[0]!.strikes?.map((s) => s.midi)).toEqual([60, 64]);
  });

  it("keeps a melody+bass step long enough for its earliest strike", () => {
    const tones = song(A, [48, 53]);
    const base = makePracticeMap(tones, { durationSec: 4, bpm: 120, title: "Hands", source: "audio" }).program;
    const medium = arrangeSong(base, tones, "melody-bass");
    for (const step of medium.steps) {
      for (const strike of step.strikes ?? []) {
        expect(strike.startMs + strike.durationMs).toBeLessThanOrEqual(step.startMs + step.durationMs + 1e-9);
      }
    }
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

it("keeps independent attacks, dynamics and long releases in Full at half speed", () => {
  const tones = [tone(48, 100, 3000), tone(60, 110, 200), tone(64, 130, 240), { ...tone(67, 150, 200), velocity: 51 }, tone(72, 500, 100)];
  const base = makePracticeMap(tones, { durationSec: 4, bpm: 120, title: "Roll", source: "audio" }).program;
  const full = arrangeSong(base, tones, "full");
  const scope = { start: 0, end: full.steps.length };
  const notes = planNotes(full, scope, { hand: "both", include: "all", speed: 0.5 });
  expect(notes).toHaveLength(5);
  expect(notes[3]).toMatchObject({ midi: 67, velocity: 51, on: 0.1, off: 0.5 });
  expect(passageSeconds(full, scope, 0.5)).toBe(6);
});

it("preserves out-of-range bass in Full audio while suggesting playable keys", () => {
  const tones = [tone(28, 0, 800), tone(40, 0, 400), tone(99, 500, 300)];
  const base = makePracticeMap(tones, { durationSec: 1, bpm: 120, title: "Octaves", source: "audio" }).program;
  const full = arrangeSong(base, tones, "full");
  expect(full.steps.map(s => s.notes)).toEqual([[40], [87]]);
  const scope = { start: 0, end: 2 };
  expect(planNotes(full, scope, { hand: "both", include: "all", speed: 1 }).map(n => n.midi)).toEqual([28, 40, 99]);
  expect(planNotes(full, scope, { hand: "right", include: "accompaniment", speed: 1 }).map(n => n.midi)).toEqual([28, 40]);
});

it("does not invent triads from two pitches or sequential melody notes", () => {
  const tones = [tone(60, 0, 200), tone(64, 400, 200), tone(67, 800, 200)];
  const map = makePracticeMap(tones, { durationSec: 1, bpm: 120, title: "Solo", source: "audio" });
  expect(map.summary.dominantChords).toEqual([]);
  expect(recognizeChord([60, 67])).toBeUndefined();
  expect(recognizeChord([60, 64, 67, 70])).toBe("C7");
});

it("keeps the bass attack and dynamics independent of the melody in one-hand practice", () => {
  const tones = [tone(72, 0, 180), { ...tone(48, 40, 900), velocity: 47 }, tone(74, 500, 200)];
  const base = makePracticeMap(tones, { durationSec: 1, bpm: 120, title: "Duet", source: "audio" }).program;
  const medium = arrangeSong(base, tones, "melody-bass");
  const notes = planNotes(medium, { start: 0, end: 1 }, { hand: "right", include: "accompaniment", speed: 0.5 });
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ midi: 48, velocity: 47, on: 0.08 });
  expect(notes[0]!.off).toBeCloseTo(1.88);
});

it("preserves voice durations in melody arrangements", () => {
  const lead = [
    { ...tone(60, 100, 90), source: "voice" as const },
    { ...tone(62, 190, 3000), source: "voice" as const },
  ];
  const tones = [{ ...tone(48, 120, 500), velocity: 47 }];
  const base = makePracticeMap(tones, { durationSec: 4, bpm: 120, title: "Voice", source: "audio" }).program;
  for (const level of ["melody", "melody-bass"] as const) {
    const program = arrangeSong(base, tones, level, lead);
    const notes = planNotes(program, { start: 0, end: program.steps.length }, { hand: "both", include: "all", speed: 1 });
    expect(notes.filter(n => n.midi >= 60).map(n => [n.midi, n.on, n.off])).toEqual([[60, 0, 0.09], [62, 0.09, 3.09]]);
    expect(program.steps.at(-1)!.durationMs).toBe(3000);
    if (level === "melody") expect(program.steps[0]!.durationMs).toBe(90);
    if (level === "melody-bass") expect(notes.find(n => n.midi === 48)).toMatchObject({ velocity: 47, on: 0.02, off: 0.52 });
  }
});

it("preserves inferred lead timing, marks it for review and does not duplicate its source as bass", () => {
  const source = tone(36, 100, 3000);
  const lead = [{ ...source, inferredLead: true as const }];
  const base = makePracticeMap([source], { durationSec: 4, bpm: 120, title: "Inferred", source: "audio" }).program;
  for (const level of ["melody", "melody-bass"] as const) {
    const program = arrangeSong(base, [source], level, lead);
    expect(program.octaveShift).toBe(24);
    expect(program.steps).toHaveLength(1);
    expect(program.steps[0]).toMatchObject({ startMs: 100, durationMs: 3000, reviewReason: "Melody inferred from accompaniment" });
    expect(program.steps[0]!.strikes).toEqual([{ midi: 60, startMs: 100, durationMs: 3000, velocity: source.velocity }]);
    expect(program.steps[0]!.cues.every(c => c.hand === "RH")).toBe(true);
  }
  const otherBass = tone(43, 100, 500);
  const medium = arrangeSong(base, [source, otherBass], "melody-bass", lead);
  expect(medium.steps[0]!.cues.some(c => c.hand === "LH" && c.midi === 43)).toBe(true);
});
