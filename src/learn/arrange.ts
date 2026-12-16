import { clampTo61, MIDI_MAX, MIDI_MIN, noteName } from "../music/pitch";
import { resolveFlags } from "./flagResolve";
import type { FingerCue, PracticeAct, PracticeProgram, PracticeStep } from "./lessons";
import { assignFingering, recognizeChord, type DetectedTone } from "./transcribe";

/** Practice versions of a song: tune only, tune with left-hand bass on chord changes, or every detected note. */
export type Arrangement = "melody" | "melody-bass" | "full" | "original" | "expressive";

export const ARRANGEMENT_LABELS: Record<Arrangement, string> = {
  melody: "Easy · Melody",
  "melody-bass": "Medium · Melody + Bass",
  full: "Full · All notes",
  original: "Original octave",
  expressive: "Expressive melody",
};

const CLUSTER_MS = 60;
/** Short or less confident sung notes disagree with a reference melody far more often, so they are worth checking by ear. */
const VOICE_REVIEW_CONFIDENCE = 0.65;
const VOICE_SHORT_NOTE_MS = 150;
const VOICE_SHORT_NOTE_CONFIDENCE = 0.8;
/** Studio-separated vocals are flagged by how far the tracked pitch sits from the key, not by network confidence.
 * End to end on 50 MUSDB18 excerpts, scored against clean-vocal truth, the Studio path flags 19.6% of scored notes, catches
 * 47.4% of the wrong ones and leaves 9.1% of scored notes wrong and unflagged; the standard path flags 18.2% of scored notes, catches
 * 28.9% and leaves 22.3% (docs/evidence/studio-separation.md). A threshold sweep only traded flags against caught errors. */
const STUDIO_PITCH_OFFSET = 0.35;
const STUDIO_OFF_FRACTION = 0.5;
const studioVoiceUnclear = (t: DetectedTone) => (t.pitchOffset! > STUDIO_PITCH_OFFSET || t.offFraction! > STUDIO_OFF_FRACTION);
/** A studio note whose features are missing or not finite falls back to the confidence rule. */
const hasStudioEvidence = (t: DetectedTone) => Number.isFinite(t.pitchOffset) && Number.isFinite(t.offFraction);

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
 * jumps back next to their neighbours. When the recording's weight sits in the middle register, short high mix
 * notes are replaced by the nearby lead note. A legato melody note may overlap the previous one; it is not quieter.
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
  // A bass-only recording has no note above the skip threshold. Rather than returning an empty
  // practice map, keep its highest line and let comfortShift move it into playing range.
  if (!melody.length) {
    for (const group of clusters(tones)) {
      melody.push(group.reduce((best, t) => (t.midi > best.midi ? t : best)));
    }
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
  return mergeLeadFragments(snapLeadRegister(melody, tones));
}

function medianMidi(notes: readonly number[]): number {
  const sorted = [...notes].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** True when sustained energy sits in the middle register rather than above it. */
function midRegisterLead(tones: readonly DetectedTone[]): boolean {
  let mid = 0;
  let high = 0;
  for (const tone of tones) {
    const weight = tone.durationMs * tone.confidence;
    if (tone.midi >= 57 && tone.midi <= 69) mid += weight;
    else if (tone.midi >= 70 && tone.midi <= 84) high += weight;
  }
  return mid > high * 1.15;
}

/**
 * Mixed recordings put high notes above the sung or played lead. When the middle register carries the song,
 * replace those high skyline notes with a nearby lead-register detection.
 */
function snapLeadRegister(melody: DetectedTone[], tones: readonly DetectedTone[]): DetectedTone[] {
  if (melody.length < 3) return melody;
  const skyCenter = medianMidi(melody.map((t) => t.midi));
  const mixedLead = midRegisterLead(tones);
  return melody.map((note, i) => {
    const farAboveLine = note.midi > skyCenter + 9;
    const shortHighMix = mixedLead && note.midi >= 70 && note.durationMs < 220;
    if (!farAboveLine && !shortHighMix) return note;
    const center = skyCenter;
    const windowStart = note.startMs - 40;
    const windowEnd = note.startMs + Math.max(note.durationMs, 80);
    const prev = i > 0 ? melody[i - 1]!.midi : center;
    const cands = tones.filter((t) => t.startMs >= windowStart && t.startMs <= windowEnd
      && t.midi >= 57 && t.midi <= 69 && t.durationMs >= 100);
    if (!cands.length) return note;
    cands.sort((a, b) => Math.abs(a.midi - center) - Math.abs(b.midi - center)
      || Math.abs(a.midi - prev) - Math.abs(b.midi - prev)
      || b.confidence - a.confidence);
    const pick = cands[0]!;
    return { ...pick, note: noteName(pick.midi) };
  });
}

/** Joins same-pitch fragments and drops isolated blips shorter than a sung syllable. */
function mergeLeadFragments(melody: DetectedTone[]): DetectedTone[] {
  const joined: DetectedTone[] = [];
  for (const tone of melody) {
    const prev = joined.at(-1);
    const fragment = prev != null && (prev.durationMs < 200 || tone.durationMs < 200);
    if (prev && fragment && prev.midi === tone.midi && tone.startMs - (prev.startMs + prev.durationMs) <= 90) {
      prev.durationMs = Math.max(prev.durationMs, tone.startMs + tone.durationMs - prev.startMs);
      prev.endMs = prev.startMs + prev.durationMs;
      prev.confidence = Math.max(prev.confidence, tone.confidence);
      continue;
    }
    joined.push({ ...tone });
  }
  const kept = joined.filter((tone, i) => tone.durationMs >= 90 || i === 0);
  return kept.length ? kept : melody;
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
type BassNote = Pick<DetectedTone, "startMs" | "midi" | "velocity" | "durationMs"> & { chord?: string };

export function bassLine(tones: readonly DetectedTone[], bpm: number): BassNote[] {
  const barMs = (60_000 / Math.max(40, bpm)) * 4;
  const out: BassNote[] = [];
  const bars = new Map<number, DetectedTone[]>();
  for (const t of tones) {
    const bar = Math.floor(t.startMs / barMs);
    const list = bars.get(bar) ?? [];
    list.push(t);
    bars.set(bar, list);
  }
  for (const bar of [...bars.keys()].sort((a, b) => a - b)) {
    const notes = bars.get(bar)!;
    const bass = notes.filter(t => t.midi < 60 && t.durationMs >= 100);
    const candidates = bass.length ? bass : notes;
    const lowest = candidates.reduce((lo, t) => t.midi < lo.midi ? t : lo);
    const pc = ((lowest.midi % 12) + 12) % 12;
    const options = [36, 48].map((c) => c + pc).filter((m) => m >= 40 && m <= 59);
    const previous = out.at(-1)?.midi ?? 48;
    const root = options.reduce((best, m) => (Math.abs(m - previous) < Math.abs(best - previous) ? m : best));
    const simultaneous = notes.filter(t => Math.abs(t.startMs - lowest.startMs) <= CLUSTER_MS);
    const sustained = simultaneous.filter(t => t.durationMs >= lowest.durationMs * 0.6);
    const chord = recognizeChord(sustained.map(t => t.midi)) ?? recognizeChord(simultaneous.map(t => t.midi));
    if (out.at(-1)?.midi === root && out.at(-1)?.chord === chord) continue;
    out.push({ startMs: Math.round(lowest.startMs), midi: root, durationMs: lowest.durationMs, velocity: lowest.velocity, ...(chord ? { chord } : {}) });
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
  // Melody+bass steps list the bass first, so the top note is a maximum, not the last array entry.
  const top = (st: { notes: number[] }) => Math.max(...st.notes);
  const shapes = merged.map(([s, e]) => steps.slice(s + 1, e).map((st, k) => top(st) - top(steps[s + k]!)));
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
  lead?: readonly DetectedTone[],
): PracticeProgram & { arrangement: Arrangement; octaveShift: number } {
  let steps: PracticeStep[];
  let octaveShift = 0;
  if (level === "full") {
    steps = base.steps.map((s) => ({ ...s, cues: s.cues.map((c) => ({ ...c })), notes: [...s.notes] }));
  } else {
    const melody = lead?.length ? lead : extractMelody(tones);
    // A lead-register line of the mix is checked against the note detector; the sung line has its own confidence.
    const byPitch = new Map<number, DetectedTone[]>();
    if (lead?.length) {
      for (const tone of tones) {
        if (tone.source) continue;
        const list = byPitch.get(tone.midi) ?? [];
        list.push(tone);
        byPitch.set(tone.midi, list);
      }
    }
    octaveShift = level === "original" || level === "expressive" ? 0 : comfortShift(melody);
    let anchor = 60;
    steps = melody.map((t, i) => {
      const r = rhStep(i, { ...t, midi: t.midi + octaveShift }, anchor);
      if (t.source === "voice" || t.inferredLead || level === "original" || level === "expressive") {
        r.step.strikes = [{ midi: level === "original" || level === "expressive" ? t.midi : r.step.notes[0]!, startMs: t.startMs, durationMs: t.durationMs, velocity: t.velocity }];
        r.step.startMs = t.startMs;
        r.step.durationMs = t.durationMs;
        if (t.inferredLead) r.step.reviewReason = "Melody inferred from accompaniment";
        else if (t.source === "voice" && (t.separation === "studio" && hasStudioEvidence(t) ? studioVoiceUnclear(t) : t.confidence < VOICE_REVIEW_CONFIDENCE || (t.durationMs < VOICE_SHORT_NOTE_MS && t.confidence < VOICE_SHORT_NOTE_CONFIDENCE))) r.step.reviewReason = "Sung pitch is unclear here";
      }
      if (!t.inferredLead && lead?.length && !t.source && !byPitch.get(t.midi)?.some(n => n.startMs < t.endMs && t.startMs < n.endMs)) {
        r.step.reviewReason = "Lead and note detectors disagree";
      } else if (!t.inferredLead && t.source !== "voice" && t.confidence < 0.4) r.step.reviewReason = "Weak pitch evidence";
      anchor = r.anchor;
      return r.step;
    });
    if (level === "melody-bass") {
      const inferred = new Set(melody.filter(t => t.inferredLead).map(t => `${t.midi}:${t.startMs}`));
      for (const b of bassLine(tones.filter(t => !t.source && !inferred.has(`${t.midi}:${t.startMs}`)), base.bpm)) {
        const cue: FingerCue = { midi: b.midi, note: noteName(b.midi), finger: 5, hand: "LH" };
        const near = steps.find(s => Math.abs(s.startMs - b.startMs) <= CLUSTER_MS);
        if (near) {
          if (near.notes.includes(b.midi) || near.cues.some(c => c.hand === "LH")) continue;
          near.strikes = [
            { midi: b.midi, startMs: b.startMs, durationMs: b.durationMs, velocity: b.velocity },
            ...(near.strikes ?? [{ midi: near.notes[0]!, startMs: near.startMs, durationMs: near.durationMs, velocity: near.velocity }]),
          ].sort((a, b) => a.startMs - b.startMs);
          near.startMs = near.strikes[0]!.startMs;
          // The bass onset can precede the melody, so keep the step's end at the last strike.
          near.durationMs = Math.max(...near.strikes.map(s => s.startMs + s.durationMs)) - near.startMs;
          near.cues = [cue, ...near.cues];
          near.notes = near.cues.map((c) => c.midi);
          if (b.chord) { near.chord = b.chord; near.label = `${b.chord} · ${near.label}`; }
        } else {
          steps.push({ index: 0, actIndex: 0, notes: [b.midi], cues: [cue], label: b.chord ?? cue.note, startMs: b.startMs, durationMs: b.durationMs, velocity: b.velocity, ...(b.chord ? { chord: b.chord } : {}) });
        }
      }
      steps.sort((a, b) => a.startMs - b.startMs);
      steps.forEach((s, i) => { s.index = i; });
    }
  }
  for (const step of steps) checkReach(step);
  const sections = findSections(steps, base.bpm);
  const acts = sectionActs(steps, sections);
  // An arrangement changes voicing, not tonality. Re-detecting from simplified top notes lets a
  // repeated chord tone pull the displayed key away from the transcription's actual key.
  const keySignature = base.keySignature;
  const note = octaveShift > 0 ? " · melody moved up an octave for easy playing" : octaveShift < 0 ? " · melody moved down an octave" : "";
  const arranged = {
    ...base,
    id: `${base.id}-${level}`,
    keySignature,
    subtitle: `${keySignature} · ${base.bpm} BPM · ${acts.length} ${acts.length === 1 ? "Act" : "Acts"} · ${steps.length} steps${note}`,
    steps,
    acts,
    arrangement: level,
    octaveShift,
  };
  // A second pass on every level: doubtful single-note tune steps are checked against the song's own repeats.
  // Chord and multi-note steps are never changed by it, so "full" keeps its chords as heard.
  return resolveFlags(arranged, reviseSteps).program;
}

function checkReach(step: PracticeStep): void {
  for (const hand of ["LH", "RH"] as const) {
    const notes = step.cues.filter(c => c.hand === hand).map(c => c.midi);
    if (notes.length > 5 || Math.max(...notes) - Math.min(...notes) > 12) {
      step.reviewReason = "Wide chord. Check the hand position or simplify it";
    }
  }
}

/** One change to one step: `pitches` holds a new midi per strike of the step, or null to remove that strike. */
export interface StepEdit {
  index: number;
  pitches: readonly (number | null)[];
  /** Keep every note in its hand (a new pitch in a step with other notes goes to the right hand), as the repeat check never changes hands. */
  keepHand?: boolean;
}

/** Applies one edit to `step`, a copy owned by the caller: whether the step is now gone, and whether anything but its flag changed. */
function reviseOne(program: PracticeProgram, step: PracticeStep, pitches: readonly (number | null)[], keepHand: boolean): { removed: boolean; changed: boolean } {
  const original = step.strikes ?? step.notes.map(midi => ({
    midi, startMs: step.startMs, durationMs: step.durationMs, velocity: step.velocity,
  }));
  if (pitches.length !== original.length) throw new Error("Select the step again.");
  const strikes = original.flatMap((strike, i) => {
    const midi = pitches[i];
    if (midi === null) return [];
    if (midi == null || !Number.isInteger(midi) || midi < 21 || midi > 108) throw new Error("Choose a piano note from A0 to C8.");
    return [{ ...strike, midi }];
  });
  if (strikes.some((strike, i) => strikes.slice(0, i).some(n => n.midi === strike.midi && n.startMs === strike.startMs)) &&
      pitches.some((m, i) => m !== original[i]!.midi)) throw new Error("Two notes have the same pitch and start. Remove one.");
  if (!strikes.length) return { removed: true, changed: true };
  delete step.reviewReason;
  if (pitches.every((m, i) => m === original[i]!.midi)) return { removed: false, changed: false };
  const notes = [...new Set(strikes.map(n => clampTo61(n.midi)))].sort((a, b) => a - b);
  const assigned = assignFingering(notes);
  if (step.cues.length === 1 && (keepHand || ["-melody", "-melody-bass", "-original", "-expressive"].some(suffix => program.id.endsWith(suffix)))) {
    assigned.cues[0]!.hand = step.cues[0]!.hand;
  }
  // A step that keeps its hands holds a melody note beside a bass note: the new pitch goes to the right hand, the rest
  // stay where they were, and the harmony label (set from the bass) is not re-guessed from two notes.
  const shared = keepHand && step.cues.length > 1;
  if (shared) {
    const handOf = new Map(step.cues.flatMap(c => [[c.midi, c.hand], [clampTo61(c.midi), c.hand]] as const));
    for (const cue of assigned.cues) cue.hand = handOf.get(cue.midi) ?? "RH";
  }
  const chord = shared ? step.chord : recognizeChord(notes);
  delete step.chord;
  if (chord) step.chord = chord;
  step.notes = notes;
  step.cues = assigned.cues;
  step.label = shared && chord ? `${chord} · ${assigned.cues.filter(c => c.hand === "RH").map(c => c.note).join(" + ")}` : chord ?? assigned.cues.map(c => c.note).join(" + ");
  step.strikes = strikes;
  step.startMs = strikes[0]!.startMs;
  step.durationMs = Math.max(...strikes.map(n => n.startMs + n.durationMs)) - step.startMs;
  step.velocity = Math.max(...strikes.map(n => n.velocity));
  checkReach(step);
  return { removed: false, changed: true };
}

/**
 * Keep the source performance intact. Edits apply only to this arrangement. Several edits (each step at most once,
 * indexes into `program`) are applied together, and the sections and acts are rebuilt once at the end.
 */
export function reviseSteps(program: PracticeProgram, edits: readonly StepEdit[]): PracticeProgram {
  const steps = program.steps.map(s => ({ ...s }));
  const removed = new Set<number>();
  const seen = new Set<number>();
  let changed = false;
  for (const { index, pitches, keepHand } of edits) {
    if (!program.steps[index] || !Number.isInteger(index) || seen.has(index)) throw new Error("Select a step to review.");
    seen.add(index);
    const result = reviseOne(program, steps[index]!, pitches, keepHand === true);
    if (result.removed) removed.add(index);
    changed ||= result.changed;
  }
  if (!changed) return { ...program, steps };
  if (removed.size === steps.length) throw new Error("Keep at least one note in the song.");
  const kept = removed.size ? steps.filter((_, i) => !removed.has(i)) : steps;
  kept.forEach((s, i) => { s.index = i; });
  const acts = sectionActs(kept, findSections(kept, program.bpm));
  return { ...program, steps: kept, acts, subtitle: `${program.keySignature} · ${program.bpm} BPM · ${acts.length} acts · ${kept.length} steps` };
}

/** Keep the source performance intact. Edits apply only to this arrangement. */
export function reviseStep(program: PracticeProgram, index: number, pitches: readonly (number | null)[]): PracticeProgram {
  return reviseSteps(program, [{ index, pitches }]);
}
