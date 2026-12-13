import { MIDI_MAX, MIDI_MIN, noteName } from "../music/pitch";
import type { FingerCue, PracticeAct, PracticeProgram, PracticeStep } from "./lessons";
import { assignFingering, recognizeChord, type DetectedTone } from "./transcribe";

/** Practice versions of a song: tune only, tune with left-hand bass on chord changes, or every detected note. */
export type Arrangement = "melody" | "melody-bass" | "full";

export const ARRANGEMENT_LABELS: Record<Arrangement, string> = {
  melody: "Easy · Melody",
  "melody-bass": "Medium · Melody + Bass",
  full: "Full · All notes",
};

const CLUSTER_MS = 60;

function clusters(tones: readonly DetectedTone[]): DetectedTone[][] {
  const sorted = [...tones].sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  const out: DetectedTone[][] = [];
  for (const t of sorted) {
    const last = out.at(-1);
    if (last && t.startMs - last[0]!.startMs <= CLUSTER_MS) last.push(t);
    else out.push([t]);
  }
  return out;
}

/**
 * The tune as one line: per onset, the highest clearly-present note ("skyline"), skipping quieter onsets that
 * only accompany a melody note still ringing above them, ignoring bass-only onsets, and pulling isolated octave
 * jumps back next to their neighbours. A legato melody note may overlap the previous one; it is not quieter.
 */
export function extractMelody(tones: readonly DetectedTone[]): DetectedTone[] {
  const melody: DetectedTone[] = [];
  for (const group of clusters(tones)) {
    const loudest = Math.max(...group.map((t) => t.confidence));
    const present = group.filter((t) => t.confidence >= loudest * 0.5).sort((a, b) => b.midi - a.midi);
    const top = present[0]!;
    const prev = melody.at(-1);
    const held = prev && prev.startMs + prev.durationMs > top.startMs + 50;
    if (held && prev.midi > top.midi && top.confidence < prev.confidence * 0.9) continue;
    if (top.midi < 48 && (!prev || prev.midi >= 48)) continue;
    melody.push(top);
  }
  // A note far from the median of its two neighbours each side is an octave error when moving it by an octave
  // lands it among them; this also mends runs of two misplaced notes.
  for (let i = 0; i < melody.length; i++) {
    const around = [melody[i - 2], melody[i - 1], melody[i + 1], melody[i + 2]].filter((t): t is DetectedTone => t != null).map((t) => t.midi).sort((a, b) => a - b);
    if (around.length < 2) continue;
    const local = (around[Math.floor((around.length - 1) / 2)]! + around[Math.ceil((around.length - 1) / 2)]!) / 2;
    const b = melody[i]!;
    if (Math.abs(b.midi - local) <= 9) continue;
    const moved = b.midi + (b.midi > local ? -12 : 12);
    if (Math.abs(moved - local) <= 7) melody[i] = { ...b, midi: moved, note: noteName(moved) };
  }
  return melody;
}

/** Octaves to move a melody so its middle sits in comfortable right-hand range (around C4-E5). */
export function comfortShift(melody: readonly DetectedTone[]): number {
  if (!melody.length) return 0;
  const sorted = melody.map((t) => t.midi).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  let shift = 0;
  while (median + shift < 60 && sorted.at(-1)! + shift + 12 <= MIDI_MAX) shift += 12;
  while (median + shift > 79 && sorted[0]! + shift - 12 >= MIDI_MIN) shift -= 12;
  return shift;
}

/**
 * One left-hand bass note per bar where the harmony changes: the lowest note heard at the start of the bar, in
 * the octave nearest the previous bass note (between E2 and B3) so the left hand moves as little as possible.
 */
export function bassLine(tones: readonly DetectedTone[], bpm: number): Array<{ startMs: number; midi: number; chord?: string }> {
  const barMs = (60_000 / Math.max(40, bpm)) * 4;
  const out: Array<{ startMs: number; midi: number; chord?: string }> = [];
  const bars = new Map<number, DetectedTone[]>();
  for (const t of tones) {
    const bar = Math.floor(t.startMs / barMs);
    const list = bars.get(bar) ?? [];
    list.push(t);
    bars.set(bar, list);
  }
  for (const bar of [...bars.keys()].sort((a, b) => a - b)) {
    const notes = bars.get(bar)!;
    const lowest = notes.reduce((lo, t) => (t.midi < lo.midi ? t : lo));
    const pc = ((lowest.midi % 12) + 12) % 12;
    const options = [36, 48].map((c) => c + pc).filter((m) => m >= 40 && m <= 59);
    const previous = out.at(-1)?.midi ?? 48;
    const root = options.reduce((best, m) => (Math.abs(m - previous) < Math.abs(best - previous) ? m : best));
    const chord = recognizeChord(notes.map((t) => t.midi));
    if (out.at(-1)?.midi === root) continue;
    out.push({ startMs: Math.round(lowest.startMs), midi: root, ...(chord ? { chord } : {}) });
  }
  return out;
}

export interface Section {
  label: string;
  repeat: boolean;
  stepStart: number;
  stepEnd: number;
}

function similarity(a: number[], b: number[]): number {
  if (!a.length && !b.length) return 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return 1 - d[a.length]![b.length]! / Math.max(a.length, b.length);
}

/**
 * Splits a step list into phrases at rests (or every 8 bars) and labels phrases with the same melodic shape the
 * same letter, so a learner sees "A, B, A (repeat)".
 */
export function findSections(steps: readonly PracticeStep[], bpm: number): Section[] {
  if (!steps.length) return [];
  const beatMs = 60_000 / Math.max(40, bpm);
  // A breath between sung phrases is about a beat; shorter gaps are articulation.
  const restMs = Math.max(450, beatMs * 0.9);
  const maxMs = beatMs * 32;
  const bounds: number[] = [0];
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1]!;
    const start = steps[bounds.at(-1)!]!.startMs;
    const gap = steps[i]!.startMs - (prev.startMs + prev.durationMs);
    if ((gap > restMs && i - bounds.at(-1)! >= 4) || steps[i]!.startMs - start > maxMs) bounds.push(i);
  }
  const ranges = bounds.map((s, i) => [s, bounds[i + 1] ?? steps.length] as const);
  // Merge phrases too short to practise on their own into the previous one.
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const last = merged.at(-1);
    if (last && e - s < 4) last[1] = e;
    else merged.push([s, e]);
  }
  const shapes = merged.map(([s, e]) => steps.slice(s + 1, e).map((st, k) => st.notes.at(-1)! - steps[s + k]!.notes.at(-1)!));
  const labels: string[] = [];
  const firstOf = new Map<string, number>();
  return merged.map(([s, e], i) => {
    let label = "";
    for (let j = 0; j < i; j++) {
      if (similarity(shapes[i]!, shapes[j]!) >= 0.7) {
        label = labels[j]!;
        break;
      }
    }
    if (!label) label = String.fromCharCode(65 + new Set(labels).size);
    labels.push(label);
    const repeat = firstOf.has(label);
    if (!repeat) firstOf.set(label, i);
    return { label, repeat, stepStart: s, stepEnd: e };
  });
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Acts from sections: "Act 2 · Part B" with the time span, chords and a difficulty grade. */
export function sectionActs(steps: PracticeStep[], sections: readonly Section[]): PracticeAct[] {
  return sections.map((sec, i) => {
    const slice = steps.slice(sec.stepStart, sec.stepEnd);
    for (const st of slice) st.actIndex = i;
    const chords: string[] = [];
    for (const st of slice) if (st.chord && chords.at(-1) !== st.chord) chords.push(st.chord);
    const poly = slice.filter((s) => s.notes.length > 1).length;
    const range = Math.max(...slice.flatMap((s) => s.notes)) - Math.min(...slice.flatMap((s) => s.notes));
    const difficulty: PracticeAct["difficulty"] = poly > slice.length * 0.35 || range > 12 ? "Challenging" : poly > 0 || range > 7 ? "Moderate" : "Easy";
    const first = slice[0]!;
    const last = slice.at(-1)!;
    return {
      index: i,
      title: `Act ${i + 1} · Part ${sec.label}${sec.repeat ? " (repeat)" : ""}`,
      summary: `${fmt(first.startMs)}–${fmt(last.startMs + last.durationMs)} · ${slice.length} ${slice.length === 1 ? "step" : "steps"}${chords.length ? ` · ${chords.slice(0, 4).join(" – ")}` : ""}`,
      startMs: first.startMs,
      endMs: last.startMs + last.durationMs,
      stepStart: sec.stepStart,
      stepEnd: sec.stepEnd,
      chords,
      difficulty,
    };
  });
}

function rhStep(index: number, t: DetectedTone, anchor: number): { step: PracticeStep; anchor: number } {
  const f = assignFingering([t.midi], anchor, 48);
  const cue: FingerCue = { ...f.cues[0]!, hand: "RH" };
  return {
    step: { index, actIndex: 0, notes: [cue.midi], cues: [cue], label: cue.note, startMs: Math.round(t.startMs), durationMs: Math.max(120, Math.min(2400, Math.round(t.durationMs))), velocity: t.velocity },
    anchor: f.anchorRh,
  };
}

/**
 * A practice version of a song. Melody arrangements put the tune in the right hand (moved by octaves into easy
 * range); "melody-bass" adds a left-hand bass note on each harmony change; "full" keeps every detected note.
 */
export function arrangeSong(
  base: PracticeProgram,
  tones: readonly DetectedTone[],
  level: Arrangement,
): PracticeProgram & { arrangement: Arrangement; octaveShift: number } {
  let steps: PracticeStep[];
  let octaveShift = 0;
  if (level === "full") {
    steps = base.steps.map((s) => ({ ...s, cues: s.cues.map((c) => ({ ...c })), notes: [...s.notes] }));
  } else {
    const melody = extractMelody(tones);
    octaveShift = comfortShift(melody);
    let anchor = 60;
    steps = melody.map((t, i) => {
      const r = rhStep(i, { ...t, midi: t.midi + octaveShift }, anchor);
      anchor = r.anchor;
      return r.step;
    });
    if (level === "melody-bass") {
      for (const b of bassLine(tones, base.bpm)) {
        const cue: FingerCue = { midi: b.midi, note: noteName(b.midi), finger: 5, hand: "LH" };
        const near = steps.find((s) => Math.abs(s.startMs - b.startMs) <= 120);
        if (near) {
          near.cues = [cue, ...near.cues.filter((c) => c.midi !== b.midi)];
          near.notes = near.cues.map((c) => c.midi);
          if (b.chord) { near.chord = b.chord; near.label = `${b.chord} · ${near.label}`; }
        } else {
          steps.push({ index: 0, actIndex: 0, notes: [b.midi], cues: [cue], label: b.chord ?? cue.note, startMs: b.startMs, durationMs: 600, velocity: 70, ...(b.chord ? { chord: b.chord } : {}) });
        }
      }
      steps.sort((a, b) => a.startMs - b.startMs);
      steps.forEach((s, i) => { s.index = i; });
    }
  }
  const sections = findSections(steps, base.bpm);
  const acts = sectionActs(steps, sections);
  const note = octaveShift > 0 ? " · melody moved up an octave for easy playing" : octaveShift < 0 ? " · melody moved down an octave" : "";
  return {
    ...base,
    id: `${base.id}-${level}`,
    subtitle: `${base.keySignature} · ${base.bpm} BPM · ${acts.length} ${acts.length === 1 ? "Act" : "Acts"} · ${steps.length} steps${note}`,
    steps,
    acts,
    arrangement: level,
    octaveShift,
  };
}
