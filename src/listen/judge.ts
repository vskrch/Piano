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
