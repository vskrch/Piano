import { accompanimentNotes, type CoachSnapshot, type HandChoice } from "../learn/coach";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import type { PracticeMode } from "../learn/session";
import { displayKey, keySignature, parseKey, spellNote } from "../music/key";
import { MIDI_MAX, MIDI_MIN, isBlackKey } from "../music/pitch";

/** Pure helpers behind the Stand view: what to show, where, and which keys to light. No React, no DOM. */

export type ParsedKey = { tonic: number; mode: "major" | "minor" } | null;
export interface Span { start: number; end: number }

/** The step to show as NOW: the one sounding while a clock runs, else the coach's. Null once the run is done. */
export function nowIndex(coach: CoachSnapshot, playStep: number | null): number | null {
  if (playStep != null) return playStep;
  return coach.completed ? null : coach.stepIndex;
}

/** Up to `count` steps after `index`, never past the end of the scope. */
export function nextSteps(program: PracticeProgram, scope: Span, index: number, count: number): PracticeStep[] {
  const from = Math.max(index + 1, scope.start);
  return program.steps.slice(from, Math.min(scope.end, from + Math.max(0, count)));
}

/** The steps the tune strip renders: `radius` either side of `index`, clamped to the scope (end exclusive). */
export function stripWindow(scope: Span, index: number, radius: number): Span {
  const at = Math.min(Math.max(index, scope.start), Math.max(scope.start, scope.end - 1));
  return { start: Math.max(scope.start, at - radius), end: Math.min(scope.end, at + radius + 1) };
}

/** "B♭ major · 2♭ (B♭ E♭)", plus " · or G minor" when the detector was unsure and had a runner-up. */
export function keyChip(signature: string, confidence?: number, alternative?: string): string {
  const key = parseKey(signature);
  if (!key) return signature;
  if (confidence === 0 && !alternative) return "Key unknown";
  const sig = keySignature(key.tonic, key.mode);
  const base = `${displayKey(signature)} · ${sig.label}${sig.altered.length ? ` (${sig.altered.join(" ")})` : ""}`;
  return confidence != null && confidence < 0.5 && alternative ? `${base} · or ${displayKey(alternative)}` : base;
}

/** "Whole song", the act's title, or "Steps 4–9" (1-based, inclusive) when the learner picked a range. */
export function scopeLabel(program: PracticeProgram, coach: CoachSnapshot): string {
  if (coach.range) return `Steps ${coach.range.start + 1}–${coach.range.end}`;
  if (coach.activeActIndex != null) return program.acts[coach.activeActIndex]?.title ?? "Whole song";
  return "Whole song";
}

/** "Step 3 of 12": the coach's place in Wait mode, the sounding step's place in the scope otherwise. */
export function progressText(coach: CoachSnapshot, scope: Span, playStep: number | null): string {
  if (playStep == null) return `Step ${Math.min(coach.totalInScope, coach.stepInAct + 1)} of ${coach.totalInScope}`;
  const total = scope.end - scope.start;
  return `Step ${Math.min(total, Math.max(1, playStep - scope.start + 1))} of ${total}`;
}

/** "♩ 76 × 75%": the song's tempo at the chosen speed. */
export const tempoText = (bpm: number, speed: number): string => `♩ ${Math.round(bpm)} × ${Math.round(speed * 100)}%`;

export const handName = (hand: HandChoice): string => (hand === "right" ? "Right hand" : hand === "left" ? "Left hand" : "Both hands");

export interface NowNote {
  midi: number;
  name: string;
  finger: number;
  hand: "RH" | "LH";
  /** "RH 3". */
  badge: string;
  /** True for the hand the app plays: shown dimmed with "app plays". */
  auto: boolean;
}

/** The step's notes spelled for the key, with finger badges; `auto` marks the notes the app plays for the learner. */
export function nowNotes(step: PracticeStep, hand: HandChoice, mode: PracticeMode, key: ParsedKey): NowNote[] {
  const appPlays = new Set(mode === "listen" ? [] : accompanimentNotes(step, hand));
  return step.cues.map((c) => ({
    midi: c.midi,
    name: spellNote(c.midi, key),
    finger: c.finger,
    hand: c.hand,
    badge: `${c.hand} ${c.finger}`,
    auto: appPlays.has(c.midi),
  }));
}

/** Compact strip/next text for a step: "C4 E4 G4" and "R3 R1 L5". */
export function stepSummary(step: PracticeStep, key: ParsedKey): { names: string; fingers: string } {
  return {
    names: step.cues.map((c) => spellNote(c.midi, key)).join(" "),
    fingers: step.cues.map((c) => `${c.hand === "RH" ? "R" : "L"}${c.finger}`).join(" "),
  };
}

/** "Heard: C4 E4"; null when the mic heard nothing. */
export function heardText(heard: readonly number[] | null, key: ParsedKey): string | null {
  return heard?.length ? `Heard: ${heard.map((m) => spellNote(m, key)).join(" ")}` : null;
}

export interface KeyGeom { midi: number; left: number; width: number; black: boolean }

const WHITE_COUNT = Array.from({ length: MIDI_MAX - MIDI_MIN + 1 }, (_, i) => MIDI_MIN + i).filter((m) => !isBlackKey(m)).length;
const BLACK_RATIO = 0.6;

/** Percentage geometry of the 61 keys: white keys equal width, black keys narrower and centred on the seam. */
export function keyMapGeometry(): KeyGeom[] {
  const white = 100 / WHITE_COUNT;
  const out: KeyGeom[] = [];
  let whites = 0;
  for (let midi = MIDI_MIN; midi <= MIDI_MAX; midi += 1) {
    if (isBlackKey(midi)) {
      const width = white * BLACK_RATIO;
      out.push({ midi, left: whites * white - width / 2, width, black: true });
    } else {
      out.push({ midi, left: whites * white, width: white, black: false });
      whites += 1;
    }
  }
  return out;
}

/** The label under a C key ("C2"…"C7"), or null for any other key. */
export const cLabel = (midi: number): string | null => (midi % 12 === 0 ? `C${midi / 12 - 1}` : null);

export interface KeyMark {
  /** Which hand's colour fills the key now. */
  fill?: "RH" | "LH";
  finger?: number;
  /** The app plays this one (dimmer fill). */
  auto?: boolean;
  /** Outlined: part of the next step. */
  next?: boolean;
  /** Blue: the mic heard it. */
  heard?: boolean;
}

/** What to draw on each key: the current step's fills, the next step's outlines, and what the mic heard. */
export function keyMarks(now: PracticeStep | null, next: PracticeStep | undefined, heard: readonly number[] | null, auto: readonly number[]): Map<number, KeyMark> {
  const marks = new Map<number, KeyMark>();
  const mark = (midi: number): KeyMark => {
    const m = marks.get(midi) ?? {};
    marks.set(midi, m);
    return m;
  };
  for (const n of next?.notes ?? []) mark(n).next = true;
  for (const c of now?.cues ?? []) Object.assign(mark(c.midi), { fill: c.hand, finger: c.finger, auto: auto.includes(c.midi) });
  for (const m of heard ?? []) mark(m).heard = true;
  return marks;
}

/** Page-turner pedals send arrows or PageUp/PageDown: -1 back, 1 next, null for any other key. */
export function pedalDelta(key: string): -1 | 1 | null {
  if (key === "ArrowRight" || key === "ArrowDown" || key === "PageDown") return 1;
  if (key === "ArrowLeft" || key === "ArrowUp" || key === "PageUp") return -1;
  return null;
}

export interface KeyEventLike { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean; target: unknown }

/** The step a key press asks for, or null when it is not a pedal key, a modifier is held, or the learner is typing. */
export function pedalStep(e: KeyEventLike): -1 | 1 | null {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
  const t = e.target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown } | null;
  const tag = t?.tagName?.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return null;
  if (tag === "INPUT") return null;
  // Radio groups handle their own arrow keys (step mode picker).
  if (typeof t?.closest === "function" && t.closest('[role="radiogroup"]')) return null;
  return pedalDelta(e.key);
}
