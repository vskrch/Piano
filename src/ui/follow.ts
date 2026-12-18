import { foldOctave } from "../learn/coach";
import { MIDI_MAX, MIDI_MIN, clampTo61, isBlackKey } from "../music/pitch";

/** The lowest key a window must show for `lowest`: a black key needs the white key below it. */
const windowFloor = (lowest: number): number => (isBlackKey(lowest) ? lowest - 1 : lowest);

/** Whether all `notes` fit one keyboard window of `spanSemi` semitones. */
export function fitsWindow(notes: readonly number[], spanSemi: number): boolean {
  if (!notes.length) return true;
  return Math.max(...notes) - windowFloor(Math.min(...notes)) <= spanSemi;
}

/**
 * Where the keyboard window should start so the soonest notes are visible. `notes` are ordered soonest first: the
 * longest prefix that fits is shown, and a window that already shows it stays put (no jitter while the music moves
 * inside it). Otherwise the window centres on that prefix, starting on a white key.
 */
export function followStart(prevStart: number, notes: readonly number[], spanSemi: number): number {
  let fit = 0;
  while (fit < notes.length && fitsWindow(notes.slice(0, fit + 1), spanSemi)) fit += 1;
  if (fit === 0) return prevStart;
  const shown = notes.slice(0, fit);
  const minNote = windowFloor(Math.min(...shown));
  const maxNote = Math.max(...shown);
  if (minNote >= prevStart && maxNote <= prevStart + spanSemi) return prevStart;
  const centered = Math.round((minNote + maxNote - spanSemi) / 2);
  const start = Math.max(MIDI_MIN, maxNote - spanSemi, Math.min(MIDI_MAX - spanSemi, minNote, centered));
  if (!isBlackKey(start)) return start;
  return start - 1 >= maxNote - spanSemi ? start - 1 : start + 1;
}

/** Keys sounding at `nowSec`, then those that start within the next `lookaheadSec`, each in onset order, once. */
export function upcomingNotes(notes: readonly { midi: number; on: number; off: number }[], nowSec: number, lookaheadSec: number): number[] {
  const byOnset = [...notes].sort((a, b) => a.on - b.on);
  const sounding = byOnset.filter((n) => n.on <= nowSec && n.off > nowSec);
  const coming = byOnset.filter((n) => n.on > nowSec && n.on <= nowSec + lookaheadSec);
  return [...new Set([...sounding, ...coming].map((n) => n.midi))];
}

/** Where the keyboard window should be at `nowSec`: notes outside the 61 keys are folded onto them first. */
export function windowAt(
  prevStart: number,
  notes: readonly { midi: number; on: number; off: number }[],
  nowSec: number,
  lookaheadSec: number,
  spanSemi: number,
): number {
  const soon = upcomingNotes(notes.map((n) => ({ ...n, midi: clampTo61(n.midi) })), nowSec, lookaheadSec);
  return followStart(prevStart, soon, spanSemi);
}

/** The key the coach should see for a played `midi`: with any-octave on, the nearest pending target of its pitch class. */
export function foldForCoach(midi: number, anyOctave: boolean, targets: readonly number[], matched: readonly number[]): number {
  return anyOctave ? foldOctave(midi, targets.filter((n) => !matched.includes(n))) : midi;
}

const ANY_OCTAVE_PREF = "piano61.anyOctave";
type FlagStore = Pick<Storage, "getItem" | "setItem">;

/** The "any octave counts" preference; off unless saved on, and off when storage is unavailable. */
export function loadAnyOctave(store?: FlagStore): boolean {
  try {
    const s = store ?? localStorage;
    return s.getItem(ANY_OCTAVE_PREF) === "1";
  } catch {
    return false;
  }
}

export function saveAnyOctave(on: boolean, store?: FlagStore): void {
  try {
    (store ?? localStorage).setItem(ANY_OCTAVE_PREF, on ? "1" : "0");
  } catch {
    return; // storage disabled: the choice lasts for this visit
  }
}

/** The scrollLeft that centres a pill (at `pillLeft`, `pillWidth` wide) in a box `boxWidth` wide. */
export const centerScroll = (pillLeft: number, pillWidth: number, boxWidth: number): number =>
  Math.max(0, pillLeft - (boxWidth - pillWidth) / 2);
