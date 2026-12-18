import { foldOctave } from "../learn/coach";
import type { HeardEvent } from "./detector";

export type VerdictKind = "pass" | "partial" | "wrong" | "unclear";

export interface Verdict {
  kind: VerdictKind;
  matched: number[];
  wrongNote: number | null;
  heard: number[];
}

/** Salience an unexpected note needs to spoil an otherwise correct strike. */
const SPOILS = 0.5;
/** Salience below which an unexpected note is too uncertain to call a mistake. */
const MISTAKE = 0.3;
/** Quieter than this the pitch evidence is not trustworthy (dBFS). */
const TOO_QUIET = -70;

export function judge(event: HeardEvent, expected: number[], alreadyMatched: number[] = []): Verdict {
  const heard = event.notes;
  const pending = expected.filter((n) => !alreadyMatched.includes(n));
  const matched = pending.filter((n) => heard.includes(n));
  let wrongNote: number | null = null;
  let best = 0;
  for (const n of heard) {
    const s = event.salience.get(n) ?? 0;
    if (!expected.includes(n) && !event.unsure?.includes(n) && s >= MISTAKE && s > best) {
      best = s;
      wrongNote = n;
    }
  }
  const spoiled = wrongNote !== null && best >= SPOILS;
  let kind: VerdictKind;
  if (event.levelDb < TOO_QUIET || heard.length === 0) kind = "unclear";
  else if (matched.length === pending.length && !spoiled) kind = "pass";
  else if (matched.length > 0) kind = "partial";
  else kind = wrongNote !== null ? "wrong" : "unclear";
  return { kind, matched, wrongNote, heard };
}

/**
 * The event as heard "in any octave": each heard note that is not expected but shares a pitch class with a pending
 * expected note becomes the nearest such pending note (an already-matched note stays neutral). Salience, cents and
 * `unsure` follow the note, merged onto the target (the strongest source wins; the target is unsure only when every
 * source was).
 */
export function foldHeard(event: HeardEvent, expected: readonly number[], alreadyMatched: readonly number[] = []): HeardEvent {
  const pending = expected.filter((n) => !alreadyMatched.includes(n));
  const targets = pending.length ? pending : expected;
  const sources = new Map<number, number[]>();
  for (const n of event.notes) {
    const target = foldOctave(n, targets);
    sources.set(target, [...(sources.get(target) ?? []), n]);
  }
  const notes = [...sources.keys()].sort((a, b) => a - b);
  const salience = new Map<number, number>();
  const cents = new Map<number, number>();
  const unsure: number[] = [];
  for (const [target, from] of sources) {
    const strongest = from.reduce((a, b) => ((event.salience.get(b) ?? 0) > (event.salience.get(a) ?? 0) ? b : a));
    salience.set(target, event.salience.get(strongest) ?? 0);
    const c = event.cents?.get(strongest);
    if (c !== undefined) cents.set(target, c);
    if (from.every((n) => event.unsure?.includes(n))) unsure.push(target);
  }
  const folded: HeardEvent = { ...event, notes, salience };
  if (event.cents) folded.cents = cents;
  if (event.unsure) folded.unsure = unsure;
  return folded;
}
