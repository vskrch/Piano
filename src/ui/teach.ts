import type { PracticeStep } from "../learn/lessons";
import { MIDI_MAX, MIDI_MIN, isBlackKey } from "../music/pitch";
import type { StickyLine } from "./sticky";

/** "Teach me": one short line at a time. Hear it, play it with the keys lit, play it without, then the whole tune. */
export type TeachStage = "hear" | "guided" | "solo" | "whole";
export interface TeachState {
  /** Position in the list of lines to learn. */
  at: number;
  stage: TeachStage;
  /** Times the learner has already tried this stage of this line. */
  tries: number;
  /** The learner's own try was shaky, so the line is being done again; the next own try moves on whatever happens. */
  again?: boolean;
}

/** Lessons play this much slower than the song at most, unless the learner chose slower still. */
export const TEACH_SPEED = 0.75;
/** With no right note for this long, the lights come back on their own. */
export const STUCK_MS = 6000;
const MAX_TRIES = 2;

/** The lines worth teaching: a line that comes back later in the song is learned once. */
export function linesToLearn(lines: readonly StickyLine[], steps: readonly PracticeStep[]): StickyLine[] {
  const known = new Set<string>();
  return lines.filter((line) => {
    const tune = steps.slice(line.start, line.start + line.length).map((s) => s.notes.join("+")).join(" ");
    if (known.has(tune)) return false;
    known.add(tune);
    return true;
  });
}

/** One time through the line, even when the note says ×2. */
export const teachRange = (line: StickyLine): { start: number; end: number } => ({ start: line.start, end: line.start + line.length });

/** Good enough to go on: at most one slip in a short line, one in five notes in a longer one. */
export const passed = (misses: number, length: number): boolean => misses <= Math.max(1, Math.floor(length / 5));

/**
 * What comes after a finished stage. A shaky try is repeated once with the lights on; after that the lesson moves on
 * anyway, so nobody is ever stuck on one line. Null when the whole tune has been played.
 */
export function nextTeach(s: TeachState, misses: number, length: number, lineCount: number): TeachState | null {
  if (s.stage === "whole") return null;
  if (s.stage === "hear") return { ...s, stage: "guided", tries: 0 };
  if (s.stage === "guided") {
    const tries = s.tries + 1;
    return passed(misses, length) || tries >= MAX_TRIES ? { ...s, stage: "solo", tries: 0 } : { ...s, tries };
  }
  if (!passed(misses, length) && !s.again) return { ...s, stage: "guided", tries: 0, again: true };
  return s.at + 1 < lineCount ? { at: s.at + 1, stage: "hear", tries: 0 } : { at: s.at, stage: "whole", tries: 0 };
}

/** Whether the keys to press are lit: always, except on the learner's own try, where a slip or a long wait brings them back. */
export const lightsOn = (stage: TeachStage | null, stepMisses: number, stuck: boolean): boolean =>
  (stage !== "solo" && stage !== "whole") || stepMisses > 0 || stuck;

/** Where to find a black key, or a line's first key counted from middle C; null when the letter already says enough. */
export function whereIs(midi: number, spelled: string, first: boolean): string | null {
  if (isBlackKey(midi)) return `the black key just ${spelled.includes("♭") ? "left" : "right"} of ${spelled[0]}`;
  if (!first || midi < MIDI_MIN || midi > MIDI_MAX) return null;
  if (midi === 60) return "middle C";
  let whites = 0;
  for (let m = Math.min(midi, 60) + 1; m <= Math.max(midi, 60); m++) if (!isBlackKey(m)) whites += 1;
  return `${whites} white key${whites === 1 ? "" : "s"} ${midi > 60 ? "right" : "left"} of middle C`;
}
