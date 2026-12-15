import type { PracticeProgram, PracticeStep } from "./lessons";
import { clampTo61, noteName } from "../music/pitch";

/** arrange.ts's `reviseSteps`, passed in because arrange.ts calls this module (no import cycle). */
export type ReviseSteps = (program: PracticeProgram, edits: readonly { index: number; pitches: readonly number[]; keepHand?: boolean }[]) => PracticeProgram;

/** The repeats back the note, but repeated mistakes are correlated, so only a person clears this flag. */
export const REPEAT_CONFIRMED = "Matches the repeated phrase. Likely right.";
/** The note was changed to match the repeats; a changed note is never silent. */
export const REPEAT_CORRECTED = "Changed to match the repeated phrase. Check by ear.";

const NOTE_ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
/** Natural minor plus the raised sixth and seventh of the melodic and harmonic forms. */
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 9, 10, 11];

/** Pitch classes of a "C Major" / "A Minor" key name, or undefined when the name is not one. */
function keyPitchClasses(keySignature: string): Set<number> | undefined {
  const [root, mode] = keySignature.split(" ");
  const tonic = NOTE_ROOTS.indexOf(root ?? "");
  if (tonic < 0 || (mode !== "Major" && mode !== "Minor")) return undefined;
  return new Set((mode === "Major" ? MAJOR_SCALE : MINOR_SCALE).map(d => (tonic + d) % 12));
}

const WINDOW = 4;
const MIN_PER_SIDE = 2;
const MIN_CONTEXT_SINGLE = 5;
const DURATION_TOLERANCE = 0.35;

/** One melody note: the pitch the tune plays at a step, which run of consecutive tune steps it sits in. */
interface Melodic {
  step: number;
  midi: number;
  durationMs: number;
  flagged: boolean;
  run: number;
  /** Where the tune note sits among the step's strikes (0 for a single-note step). */
  at: number;
}

function melodic(step: PracticeStep): { midi: number; durationMs: number; at: number } | null | "skip" {
  const rh = step.cues.filter(c => c.hand === "RH");
  if (!rh.length) return "skip";
  if (rh.length !== 1) return null;
  const pitches = step.strikes?.map(s => s.midi) ?? step.notes;
  const at = pitches.length === 1 ? 0 : pitches.findIndex(m => m === rh[0]!.midi);
  if (at < 0 || pitches.indexOf(pitches[at]!) !== pitches.lastIndexOf(pitches[at]!)) return null;
  return { midi: pitches[at]!, durationMs: step.strikes?.[at]?.durationMs ?? step.durationMs, at };
}

function sequence(steps: readonly PracticeStep[]): Melodic[] {
  const out: Melodic[] = [];
  let run = 0;
  steps.forEach((step, i) => {
    const m = melodic(step);
    if (m === "skip") return;
    if (m === null) { run++; return; }
    out.push({ step: i, midi: m.midi, durationMs: m.durationMs, flagged: step.reviewReason !== undefined, run, at: m.at });
  });
  return out;
}

interface Match {
  /** The constant transposition from `seq[i]`'s tune to `seq[j]`'s. */
  shift: number;
  /** How many notes around the note agree. */
  context: number;
}

/**
 * Whether the tune around `seq[j]` repeats the tune around `seq[i]`: up to four notes each side (at least two on each
 * side) with the same intervals (one constant transposition) and similar durations. Each side is read outward from the
 * note and ends at the first note that differs: a phrase boundary, where the two repeats may lead in or out
 * differently. A flagged neighbour is doubtful too, so it ends the context.
 */
function match(seq: readonly Melodic[], i: number, j: number): Match | undefined {
  const me = seq[i]!;
  const other = seq[j]!;
  if (Math.abs(other.durationMs - me.durationMs) > DURATION_TOLERANCE * me.durationMs) return undefined;
  let shift: number | undefined;
  const matched = [0, 0];
  for (const dir of [-1, 1]) {
    for (let k = dir; Math.abs(k) <= WINDOW; k += dir) {
      const a = seq[i + k];
      const b = seq[j + k];
      if (!a || !b || a.run !== me.run || b.run !== other.run) break;
      if (a.flagged || b.flagged) break;
      const delta = b.midi - a.midi;
      if ((shift ??= delta) !== delta || Math.abs(b.durationMs - a.durationMs) > DURATION_TOLERANCE * a.durationMs) break;
      matched[dir < 0 ? 0 : 1]!++;
    }
  }
  const [before, after] = matched as [number, number];
  return shift === undefined || before < MIN_PER_SIDE || after < MIN_PER_SIDE ? undefined : { shift, context: before + after };
}

/**
 * The pitch the repeats of `seq[i]`'s phrase predict, or undefined when there is not enough agreeing evidence.
 * A counterpart is an unflagged note whose surrounding tune matches (see `match`).
 */
function predict(seq: readonly Melodic[], i: number): number | undefined {
  let predicted: number | undefined;
  let counterparts = 0;
  let strongest = 0;
  for (let j = 0; j < seq.length; j++) {
    if (j === i || seq[j]!.flagged) continue;
    const found = match(seq, i, j);
    if (!found) continue;
    const p = seq[j]!.midi - found.shift;
    if (counterparts > 0 && p !== predicted) return undefined;
    predicted = p;
    counterparts++;
    strongest = Math.max(strongest, found.context);
  }
  return counterparts >= 2 || (counterparts === 1 && strongest >= MIN_CONTEXT_SINGLE) ? predicted : undefined;
}

const MAX_REPEATS = 3;
const pitchClassName = (midi: number): string => noteName(midi).replace(/\d+$/, "");

/** Where the tune around a step repeats in the song, and which notes the tune uses: evidence to show a reviewer. */
export interface PhraseEvidence {
  /** Up to three other places the same tune recurs: the note found there (moved to this passage's pitch) and whether that place is itself flagged. */
  repeats: { note: string; flagged?: true }[];
  /** How many unflagged melody notes sit on each pitch class, by name without octave. */
  noteUse: Record<string, number>;
}

/** The repeat evidence for the melody note at `stepIndex` (no repeats when that step carries no single melody note). */
export function phraseEvidence(program: PracticeProgram, stepIndex: number): PhraseEvidence {
  const seq = sequence(program.steps);
  const noteUse: Record<string, number> = {};
  for (const n of seq) if (!n.flagged) noteUse[pitchClassName(n.midi)] = (noteUse[pitchClassName(n.midi)] ?? 0) + 1;
  const i = seq.findIndex(n => n.step === stepIndex);
  const found: { j: number; context: number; shift: number }[] = [];
  if (i >= 0) {
    for (let j = 0; j < seq.length; j++) {
      const m = j === i ? undefined : match(seq, i, j);
      if (m) found.push({ j, ...m });
    }
  }
  // Strongest agreement first, then the nearest in the song.
  found.sort((a, b) => b.context - a.context || Math.abs(a.j - i) - Math.abs(b.j - i));
  const repeats = found.slice(0, MAX_REPEATS).map(({ j, shift }) => ({
    note: noteName(seq[j]!.midi - shift),
    ...(seq[j]!.flagged ? { flagged: true as const } : {}),
  }));
  return { repeats, noteUse };
}

/**
 * A second pass over the flagged melody notes. Songs repeat phrases, so a flagged note whose surrounding phrase also
 * occurs unflagged elsewhere is checked against those repeats. When they all agree, a note that matches is marked
 * "likely right" and a different one is corrected; both keep a flag, because only a person clears one. A tune note
 * that shares its step with a bass note is corrected too: only its own pitch is replaced, and the bass and the hands stay.
 * A correction is refused when it would land on another note of the same step, when its pitch class is outside the
 * song's key, or when it appears nowhere else in the tune, which is what a transposed repeat of a scale run gets
 * wrong. A flag with no clear evidence, or with repeats that disagree, is
 * left alone, and an unflagged step is never touched.
 */
export function resolveFlags<P extends PracticeProgram>(program: P, revise: ReviseSteps): { program: P; confirmed: number; corrected: number } {
  const seq = sequence(program.steps);
  const key = keyPitchClasses(program.keySignature);
  const used = new Set(seq.filter(n => !n.flagged).map(n => n.midi % 12));
  // Every decision reads only the original program, so they are all made first and applied in one pass.
  const marks: { index: number; reviewReason: string }[] = [];
  const edits: { index: number; pitches: number[]; keepHand: true }[] = [];
  let confirmed = 0;
  let corrected = 0;
  seq.forEach((me, i) => {
    const current = program.steps[me.step]!.reviewReason;
    if (!me.flagged || current === REPEAT_CONFIRMED || current === REPEAT_CORRECTED) return;
    const p = predict(seq, i);
    if (p === undefined) return;
    if (p === me.midi) {
      marks.push({ index: me.step, reviewReason: REPEAT_CONFIRMED });
      confirmed++;
    } else if (p >= 21 && p <= 108 && (key?.has(p % 12) ?? true) && used.has(p % 12)) {
      const step = program.steps[me.step]!;
      const pitches = step.strikes?.map(s => s.midi) ?? [...step.notes];
      // The 61-key notes of a step are folded by octave, so two strikes an octave apart can collide there.
      if (pitches.some((m, k) => k !== me.at && clampTo61(m) === clampTo61(p))) return;
      pitches[me.at] = p;
      marks.push({ index: me.step, reviewReason: REPEAT_CORRECTED });
      edits.push({ index: me.step, pitches, keepHand: true });
      corrected++;
    }
  });
  if (!marks.length) return { program, confirmed, corrected };
  const revised = edits.length ? revise(program, edits) : program;
  const steps = [...revised.steps];
  for (const { index, reviewReason } of marks) steps[index] = { ...steps[index]!, reviewReason };
  return { program: { ...revised, steps } as P, confirmed, corrected };
}
