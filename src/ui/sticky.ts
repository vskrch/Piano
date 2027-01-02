import type { PracticeAct, PracticeProgram, PracticeStep } from "../learn/lessons";
import { spellNote } from "../music/key";
import { isBlackKey, noteName, sargamName } from "../music/pitch";
import type { ParsedKey } from "./stand";

/** Pure helpers behind Sticky notes: a song written the way a beginner jots it on a sticky note. No React, no DOM. */

/**
 * How notes are written: plain letters with ♯, the exact key with its octave number (♯ or ♭), letters with ^ for a
 * black key, letters with the song key's ♯/♭, Do Re Mi, or Sa Re Ga.
 */
export type StickyLetters = "letters" | "exact" | "exactFlat" | "caret" | "signs" | "solfa" | "sargam";
/** One note of a few lines, one big line, or every note of the song. */
export type StickyLook = "note" | "line" | "song";
export interface StickyPrefs { look: StickyLook; letters: StickyLetters; fingers: boolean }

export const LETTER_CHOICES: Array<{ id: StickyLetters; label: string }> = [
  { id: "letters", label: "C D E" },
  { id: "exact", label: "C4 D4 E4 (exact key)" },
  { id: "exactFlat", label: "C4 D♭4 (exact key, flats)" },
  { id: "signs", label: "C D E with the song's ♯ and ♭" },
  { id: "caret", label: "C D E, ^ for black keys" },
  { id: "solfa", label: "Do Re Mi" },
  { id: "sargam", label: "Sa Re Ga" },
];
export const LOOK_CHOICES: Array<{ id: StickyLook; label: string }> = [
  { id: "note", label: "Sticky note" },
  { id: "line", label: "Big line" },
  { id: "song", label: "All lines" },
];

/** One written letter: its name, whether ^ goes above it, and its octave dots (above > 0, below < 0). */
export interface Written { name: string; caret: boolean; octave: number }

const SOLFA: Record<string, string> = { C: "Do", D: "Re", E: "Mi", F: "Fa", G: "Sol", A: "La", B: "Ti" };
const WHITE_LETTER = ["C", "", "D", "", "E", "F", "", "G", "", "A", "", "B"];

/** The bottom of the octave that holds most of the tune; its notes are written without dots. */
export function homeOctave(steps: readonly PracticeStep[], tonic = 0): number {
  const count = new Map<number, number>();
  for (const step of steps) {
    const tune = step.cues.filter((c) => c.hand === "RH");
    for (const c of tune.length ? tune : step.cues) {
      const base = c.midi - ((((c.midi - tonic) % 12) + 12) % 12);
      count.set(base, (count.get(base) ?? 0) + 1);
    }
  }
  let best = 60 + tonic;
  let most = 0;
  for (const [base, n] of count) if (n > most || (n === most && base < best)) [best, most] = [base, n];
  return best;
}

/** Ways of writing that name the octave, so they need no dots. */
const isExact = (letters: StickyLetters): boolean => letters === "exact" || letters === "exactFlat";
const signed = (name: string): string => name.replace("#", "♯").replace("b", "♭");

/** Writes one key. `sa` is the pitch class of Sa, the song's key note unless the song says otherwise. White keys keep the letter printed on the keyboard; a black key takes its letter from the song's key. */
export function writeNote(midi: number, letters: StickyLetters, key: ParsedKey, home: number, sa = key?.tonic ?? 0): Written {
  if (isExact(letters)) return { name: signed(noteName(midi, letters === "exactFlat" ? "flats" : "sharps")), caret: false, octave: 0 };
  const octave = Math.floor((midi - home) / 12);
  if (letters === "sargam") return { name: sargamName(midi, sa), caret: false, octave };
  if (letters === "letters") return { name: signed(noteName(midi, "sharps")).replace(/-?\d+$/, ""), caret: false, octave };
  const black = isBlackKey(midi);
  const spelled = spellNote(midi, key);
  const letter = black ? spelled[0]! : WHITE_LETTER[((midi % 12) + 12) % 12]!;
  if (letters === "signs") return { name: letter + (black ? spelled[1]! : ""), caret: false, octave };
  return { name: letters === "solfa" ? SOLFA[letter]! : letter, caret: black, octave };
}

/** The octave bottom that goes with a way of writing: Sa Re Ga counts octaves from Sa, the others from C. */
export const homeFor = (steps: readonly PracticeStep[], letters: StickyLetters, key: ParsedKey, sa = key?.tonic ?? 0): number =>
  homeOctave(steps, letters === "sargam" ? sa : 0);

/** Notes played together. A folded repeat (×2) keeps the step of every pass. */
export interface StickyToken { steps: number[]; hold: boolean }
export interface StickyWord { tokens: StickyToken[]; times: number }
export interface StickyLine {
  words: StickyWord[];
  /** Start and end (exclusive) of the line's steps, for all passes. */
  start: number;
  end: number;
  /** How many times the line is played, and the steps in one pass. */
  times: number;
  length: number;
}

const MAX_LINE = 12;
const MAX_WORD = 5;
const LINES_PER_NOTE = 5;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const samePitches = (a: PracticeStep, b: PracticeStep): boolean => a.notes.length === b.notes.length && a.notes.every((n, i) => n === b.notes[i]);

function sameTune(steps: readonly PracticeStep[], a: number, b: number, length: number): boolean {
  for (let i = 0; i < length; i++) if (!samePitches(steps[a + i]!, steps[b + i]!)) return false;
  return true;
}

/** How much a step starts a bar (1) or half a bar (0.5), counted in fours from the start of its phrase. */
function barStart(steps: readonly PracticeStep[], phrase: number, at: number, beatMs: number): number {
  const beats = (steps[at]!.startMs - steps[phrase]!.startMs) / beatMs;
  const near = (every: number) => Math.abs(beats / every - Math.round(beats / every)) * every < 0.2;
  return near(4) ? 1 : near(2) ? 0.5 : 0;
}

/** Everything the splitter weighs: the wait after each step, and where the phrase and its beats fall. */
interface Rhythm { steps: readonly PracticeStep[]; wait: readonly number[]; phrase: number; beatMs: number }

/** Splits [start, end) until every piece has at most `max` steps: at a long wait first, then on a bar, then near the middle. */
function splitLong(r: Rhythm, start: number, end: number, max: number): Array<[number, number]> {
  if (end - start <= max) return [[start, end]];
  const usual = Math.max(1, median(r.wait.slice(start, end)));
  const middle = (start + end) / 2;
  let at = -1;
  let best = -Infinity;
  for (let i = start + 2; i <= end - 2; i++) {
    const score = r.wait[i - 1]! / usual + 0.6 * barStart(r.steps, r.phrase, i, r.beatMs) - Math.abs(i - middle) / (end - start);
    if (score > best) [at, best] = [i, score];
  }
  return [...splitLong(r, start, at, max), ...splitLong(r, at, end, max)];
}

function wordsOf(r: Rhythm, start: number, end: number): Array<[number, number]> {
  const usual = median(r.wait.slice(start, Math.max(start + 1, end - 1)));
  const out: Array<[number, number]> = [];
  let from = start;
  for (let i = start + 1; i <= end; i++) {
    if (i < end && (r.wait[i - 1]! < usual * 1.5 || i - from < 2)) continue;
    out.push(...splitLong(r, from, i, MAX_WORD));
    from = i;
  }
  return out;
}

/**
 * The song as short lines of small letter groups: a line per phrase, a gap where the tune waits, and ×2 where a group
 * or a whole line comes again straight away. Every step of `span` (the whole song by default) appears in exactly one token.
 */
export function stickyLines(program: PracticeProgram, span: { start: number; end: number } = { start: 0, end: program.steps.length }): StickyLine[] {
  const { steps } = program;
  const wait = steps.map((s, i) => (steps[i + 1] ? steps[i + 1]!.startMs - s.startMs : s.durationMs));
  const phrases = (program.acts.length ? program.acts.map((a) => [a.stepStart, a.stepEnd] as const) : [[0, steps.length] as const])
    .map(([a, b]) => [Math.max(a, span.start), Math.min(b, span.end)] as const);
  const spans = phrases.filter(([a, b]) => b > a).flatMap(([phrase, end]) => {
    const rhythm: Rhythm = { steps, wait, phrase, beatMs: 60_000 / Math.max(40, program.bpm) };
    return splitLong(rhythm, phrase, end, MAX_LINE).map(([a, b]) => ({ start: a, end: b, rhythm }));
  });
  const lines: StickyLine[] = [];
  for (const { start, end, rhythm } of spans) {
    const length = end - start;
    const last = lines.at(-1);
    if (last && last.length === length && last.end === start && sameTune(steps, last.start, start, length)) {
      for (const word of last.words) for (const token of word.tokens) {
        const pass = token.steps.slice(0, word.times);
        token.steps.push(...pass.map((s) => s + length * last.times));
      }
      last.times += 1;
      last.end = end;
      continue;
    }
    const usual = median(wait.slice(start, end));
    const words: StickyWord[] = [];
    let previous: [number, number] | null = null;
    for (const [a, b] of wordsOf(rhythm, start, end)) {
      const word = words.at(-1);
      if (word && previous && b - a > 1 && b - a === previous[1] - previous[0] && sameTune(steps, previous[0], a, b - a)) {
        word.tokens.forEach((t, i) => t.steps.push(a + i));
        word.times += 1;
      } else {
        words.push({ times: 1, tokens: Array.from({ length: b - a }, (_, i) => ({ steps: [a + i], hold: a + i < end - 1 && wait[a + i]! >= usual * 2.5 })) });
      }
      previous = [a, b];
    }
    lines.push({ words, start, end, times: 1, length });
  }
  return lines;
}

/** Groups lines into notes of at most five, sized evenly so the last note is never a leftover line. */
export function stickyPages(lines: readonly StickyLine[]): StickyLine[][] {
  const count = Math.ceil(lines.length / LINES_PER_NOTE);
  return Array.from({ length: count }, (_, i) => lines.slice(Math.round((i * lines.length) / count), Math.round(((i + 1) * lines.length) / count)));
}

/** Which line holds a step; past the end it stays on the last line. */
export function lineAt(lines: readonly StickyLine[], index: number): number {
  const at = lines.findIndex((l) => index < l.end);
  return at < 0 ? Math.max(0, lines.length - 1) : at;
}

/** Which time through a repeated line the step is on, from 1. */
export const passOf = (line: StickyLine, index: number): number =>
  Math.min(line.times, Math.max(1, Math.floor((index - line.start) / line.length) + 1));

/** Which time through a repeated group the step is on, from 1; null when the step is outside the group. */
export function wordPass(word: StickyWord, index: number): number | null {
  for (const token of word.tokens) {
    const at = token.steps.indexOf(index);
    if (at >= 0) return (at % word.times) + 1;
  }
  return null;
}

/** "now" for the note to play, "done" once this pass of the line has no more of it, "" otherwise. */
export function tokenState(token: StickyToken, line: StickyLine, index: number): "now" | "done" | "" {
  if (token.steps.includes(index)) return "now";
  const passEnd = line.start + passOf(line, index) * line.length;
  return token.steps.some((s) => s > index && s < passEnd) || line.start > index ? "" : "done";
}

/** The marks a song really uses, so the help line explains nothing else. */
export function legend(steps: readonly PracticeStep[], lines: readonly StickyLine[], letters: StickyLetters, key: ParsedKey, home: number, sa?: number): string[] {
  const notes = steps.flatMap((s) => s.notes.map((n) => writeNote(n, letters, key, home, sa)));
  const words = lines.flatMap((l) => l.words);
  return [
    notes.some((n) => n.caret) ? "^ black key" : "",
    notes.some((n) => n.octave > 0) ? "dot above: higher" : "",
    notes.some((n) => n.octave < 0) ? "dot below: lower" : "",
    words.some((w) => w.tokens.some((t) => t.hold)) ? ".. hold" : "",
    lines.some((l) => l.times > 1) || words.some((w) => w.times > 1) ? "×2 repeat" : "",
  ].filter(Boolean);
}

const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** How a part of the song is listed: "2 · Part B · 0:14 · G G F G", so it can be recognised by its first notes. */
export function partLabel(program: PracticeProgram, act: PracticeAct, write: (midi: number) => Written): string {
  const opening = program.steps.slice(act.stepStart, Math.min(act.stepEnd, act.stepStart + 5))
    .map((s) => { const w = write(s.notes.at(-1)!); return w.name + (w.caret ? "^" : ""); });
  return [act.title.replace(/^Act /, ""), program.source === "lesson" ? "" : clock(act.startMs), opening.join(" ")].filter(Boolean).join(" · ");
}

const PREFS = "piano61.sticky.v1";
const has = <T extends string>(choices: ReadonlyArray<{ id: T }>, id: unknown): id is T => choices.some((c) => c.id === id);

/**
 * The way of writing picked on the sheet itself, or null to follow the names on the keys. Older versions saved the "^"
 * default along with any other choice, so a saved "^" without the `picked` mark was never picked.
 */
export function pickedLetters(store?: Pick<Storage, "getItem">): StickyLetters | null {
  try {
    const saved = JSON.parse((store ?? localStorage).getItem(PREFS) ?? "null") as { letters?: unknown; picked?: unknown } | null;
    if (!saved || !has(LETTER_CHOICES, saved.letters) || saved.picked === false) return null;
    return saved.letters === "caret" && saved.picked !== true ? null : saved.letters;
  } catch {
    return null;
  }
}

/** Saved choices; anything missing or unreadable falls back to `letters` on a sticky note. */
export function loadStickyPrefs(letters: StickyLetters = "caret", store?: Pick<Storage, "getItem">): StickyPrefs {
  const fallback: StickyPrefs = { look: "note", letters, fingers: false };
  try {
    const saved = JSON.parse((store ?? localStorage).getItem(PREFS) ?? "null") as Partial<StickyPrefs> | null;
    if (!saved) return fallback;
    return {
      look: has(LOOK_CHOICES, saved.look) ? saved.look : fallback.look,
      letters: pickedLetters(store) ?? fallback.letters,
      fingers: saved.fingers === true,
    };
  } catch {
    return fallback;
  }
}

export function saveStickyPrefs(prefs: StickyPrefs, store?: Pick<Storage, "setItem">, picked = true): void {
  try {
    (store ?? localStorage).setItem(PREFS, JSON.stringify({ ...prefs, picked }));
  } catch {
    return; // storage disabled: the choice lasts for this visit
  }
}
