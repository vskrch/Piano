import type { PracticeProgram, PracticeStep } from "./lessons";

/** arrange.ts's `reviseStep`, passed in because arrange.ts calls this module (no import cycle). */
export type ReviseStep = (program: PracticeProgram, index: number, pitches: readonly (number | null)[]) => PracticeProgram;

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
const MIN_CONTEXT_SINGLE = 6;
const DURATION_TOLERANCE = 0.35;

/** One melody note: the pitch the tune plays at a step, which run of consecutive tune steps it sits in. */
interface Melodic {
  step: number;
  midi: number;
  durationMs: number;
  flagged: boolean;
  run: number;
  /** A single-note step can be corrected; a melody note sharing its step with a bass note can only be confirmed. */
  single: boolean;
}

function melodic(step: PracticeStep): { midi: number; durationMs: number; single: boolean } | null | "skip" {
  const rh = step.cues.filter(c => c.hand === "RH");
  if (!rh.length) return "skip";
  if (rh.length !== 1) return null;
  const pitches = step.strikes?.map(s => s.midi) ?? step.notes;
  const at = pitches.length === 1 ? 0 : pitches.findIndex(m => m === rh[0]!.midi);
  if (at < 0 || pitches.indexOf(pitches[at]!) !== pitches.lastIndexOf(pitches[at]!)) return null;
  return { midi: pitches[at]!, durationMs: step.strikes?.[at]?.durationMs ?? step.durationMs, single: pitches.length === 1 };
}

function sequence(steps: readonly PracticeStep[]): Melodic[] {
  const out: Melodic[] = [];
  let run = 0;
  steps.forEach((step, i) => {
    const m = melodic(step);
    if (m === "skip") return;
    if (m === null) { run++; return; }
    out.push({ step: i, midi: m.midi, durationMs: m.durationMs, flagged: step.reviewReason !== undefined, run, single: m.single });
  });
  return out;
}

/**
 * The pitch the repeats of `seq[i]`'s phrase predict, or undefined when there is not enough agreeing evidence.
 * A counterpart is an unflagged note whose surrounding tune (up to four notes each side, at least two on each side
 * until the repeat ends) has the same intervals (one constant transposition) and similar durations.
 */
function predict(seq: readonly Melodic[], i: number): number | undefined {
  const me = seq[i]!;
  let predicted: number | undefined;
  let counterparts = 0;
  let strongest = 0;
  for (let j = 0; j < seq.length; j++) {
    const other = seq[j]!;
    if (j === i || other.flagged) continue;
    if (Math.abs(other.durationMs - me.durationMs) > DURATION_TOLERANCE * me.durationMs) continue;
    let shift: number | undefined;
    const matched = [0, 0];
    // Each side is read outward from the note and ends at the first note that differs: a phrase boundary, where the
    // two repeats may lead in or out differently. A flagged neighbour is doubtful too, so it ends the context.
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
    if (shift === undefined || before < MIN_PER_SIDE || after < MIN_PER_SIDE) continue;
    const p = other.midi - shift;
    if (counterparts > 0 && p !== predicted) return undefined;
    predicted = p;
    counterparts++;
    strongest = Math.max(strongest, before + after);
  }
  return counterparts >= 2 || (counterparts === 1 && strongest >= MIN_CONTEXT_SINGLE) ? predicted : undefined;
}

/**
 * A second pass over the flagged melody notes. Songs repeat phrases, so a flagged note whose surrounding phrase also
 * occurs unflagged elsewhere is checked against those repeats. When they all agree, a note that matches is marked
 * "likely right" and a different one is corrected; both keep a flag, because only a person clears one. A correction
 * is refused when its pitch class is outside the song's key or appears nowhere else in the tune, which is what a
 * transposed repeat of a scale run gets wrong. A flag with no clear evidence, or with repeats that disagree, is
 * left alone, and an unflagged step is never touched.
 */
export function resolveFlags<P extends PracticeProgram>(program: P, revise: ReviseStep): { program: P; confirmed: number; corrected: number } {
  const seq = sequence(program.steps);
  const key = keyPitchClasses(program.keySignature);
  const used = new Set(seq.filter(n => !n.flagged).map(n => n.midi % 12));
  let result: P = program;
  let confirmed = 0;
  let corrected = 0;
  const mark = (index: number, reviewReason: string, midi?: number): void => {
    const steps = midi === undefined ? [...result.steps] : [...revise(result, index, [midi]).steps];
    steps[index] = { ...steps[index]!, reviewReason };
    result = { ...result, steps };
  };
  seq.forEach((me, i) => {
    const current = program.steps[me.step]!.reviewReason;
    if (!me.flagged || current === REPEAT_CONFIRMED || current === REPEAT_CORRECTED) return;
    const p = predict(seq, i);
    if (p === undefined) return;
    if (p === me.midi) {
      mark(me.step, REPEAT_CONFIRMED);
      confirmed++;
    } else if (me.single && p >= 21 && p <= 108 && (key?.has(p % 12) ?? true) && used.has(p % 12)) {
      mark(me.step, REPEAT_CORRECTED, p);
      corrected++;
    }
  });
  return { program: result, confirmed, corrected };
}
