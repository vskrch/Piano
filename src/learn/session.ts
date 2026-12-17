import type { AttackToken } from "../../contracts/engine";
import { accompanimentNotes, requiredNotes, type HandChoice } from "./coach";
import { clampTo61 } from "../music/pitch";
import type { PracticeProgram } from "./lessons";

/**
 * Yamaha-style lesson steps: Listen (the app plays it), Timing (play along at tempo; timing is scored) and
 * Waiting (the music waits for the right keys).
 */
export type PracticeMode = "listen" | "timing" | "wait";

export interface PlannedNote {
  id: string;
  midi: number;
  velocity: number;
  /** Seconds from the start of the passage. */
  on: number;
  off: number;
  stepIndex: number;
}

export interface ExpectedNote {
  midi: number;
  t: number;
  stepIndex: number;
}

export interface Scope {
  start: number;
  end: number;
}

const passageTime = (program: PracticeProgram, scope: Scope, stepIndex: number, speed: number) =>
  (program.steps[stepIndex]!.startMs - program.steps[scope.start]!.startMs) / 1000 / Math.max(0.1, speed);

/** The speeds the quick buttons offer; any speed in [MIN_SPEED, MAX_SPEED] is valid. */
export const SPEED_PRESETS = [0.5, 0.75, 1] as const;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 1.5;

/** Keeps a speed inside [MIN_SPEED, MAX_SPEED], in whole 5% steps. */
export function clampSpeed(speed: number): number {
  const clamped = Math.max(MIN_SPEED, Math.min(MAX_SPEED, Number.isFinite(speed) ? speed : 1));
  return Math.round(clamped * 20) / 20;
}

/** One 5% step slower (-1) or faster (1). */
export function nudgeSpeed(speed: number, dir: 1 | -1): number {
  return clampSpeed(clampSpeed(speed) + dir * 0.05);
}

/**
 * The step the music has reached `nowSec` into the passage: the last step in `scope` due by then (with a small
 * allowance so a step flips as its note sounds). `scope.start` during the count-in or for an empty scope.
 */
export function stepAtTime(program: PracticeProgram, scope: Scope, speed: number, nowSec: number): number {
  const rate = clampSpeed(speed);
  let at = scope.start;
  for (let i = scope.start; i < scope.end; i++) {
    if (passageTime(program, scope, i, rate) > nowSec + 0.03) break;
    at = i;
  }
  return at;
}

/** Notes the app plays over a passage: everything (listen) or only the hand the learner is not playing. */
export function planNotes(
  program: PracticeProgram,
  scope: Scope,
  opts: { hand: HandChoice; include: "all" | "accompaniment"; speed: number },
): PlannedNote[] {
  const out: PlannedNote[] = [];
  for (let i = scope.start; i < scope.end; i++) {
    const step = program.steps[i]!;
    const on = passageTime(program, scope, i, opts.speed);
    const length = Math.max(0.12, (step.durationMs * 0.92) / 1000 / Math.max(0.1, opts.speed));
    const notes = opts.include === "all" ? step.notes : accompanimentNotes(step, opts.hand);
    if (step.strikes) {
      const scale = 1000 * Math.max(0.1, opts.speed);
      step.strikes.forEach((strike, j) => {
        if (!notes.includes(clampTo61(strike.midi))) return;
        const start = on + (strike.startMs - step.startMs) / scale;
        out.push({ id: `plan-${i}-${strike.midi}-${j}`, midi: strike.midi, velocity: strike.velocity,
          on: start, off: start + strike.durationMs / scale, stepIndex: i });
      });
      continue;
    }
    for (const midi of notes) out.push({ id: `plan-${i}-${midi}`, midi, velocity: step.velocity, on, off: on + length, stepIndex: i });
  }
  return out;
}

/** Notes the learner should play, with their times, for timing scoring. */
export function expectedNotes(program: PracticeProgram, scope: Scope, hand: HandChoice, speed: number): ExpectedNote[] {
  const out: ExpectedNote[] = [];
  for (let i = scope.start; i < scope.end; i++) {
    const t = passageTime(program, scope, i, speed);
    for (const midi of requiredNotes(program.steps[i]!, hand)) out.push({ midi, t, stepIndex: i });
  }
  return out;
}

/** Length of a passage in seconds, including its last note. */
export function passageSeconds(program: PracticeProgram, scope: Scope, speed: number): number {
  if (scope.end <= scope.start) return 0;
  let endMs = 0;
  for (let i = scope.start; i < scope.end; i++) {
    const step = program.steps[i]!;
    for (const n of step.strikes ?? [step]) endMs = Math.max(endMs, n.startMs + n.durationMs);
  }
  return (endMs - program.steps[scope.start]!.startMs) / 1000 / Math.max(0.1, speed);
}

export interface NoteTarget {
  noteOn(token: AttackToken, velocity: number, when?: number): void;
  noteOff(token: AttackToken, when?: number): void;
  /** Silences a note at once (no damper sound), including one scheduled for the future. */
  cancelNote(token: AttackToken, when?: number): void;
}

/**
 * Plays planned notes on the audio clock. A timer calls pump(); each note is scheduled a short lookahead ahead
 * with its exact audio time, so timer jitter never reaches the sound and the voice allocator only sees notes that
 * are about to sound.
 */
export class LookaheadPlayer {
  private notes: PlannedNote[] = [];
  private next = 0;
  private origin = 0;
  private scheduled: Array<{ token: AttackToken; on: number; off: number }> = [];

  constructor(private readonly target: NoteTarget, private readonly lookahead = 0.25) {}

  start(notes: readonly PlannedNote[], originTime: number): void {
    this.notes = [...notes].sort((a, b) => a.on - b.on);
    this.next = 0;
    this.origin = originTime;
    this.scheduled = [];
  }

  pump(now: number): number {
    let count = 0;
    while (this.next < this.notes.length && this.origin + this.notes[this.next]!.on <= now + this.lookahead) {
      const n = this.notes[this.next++]!;
      const token: AttackToken = { id: n.id, origin: "playback", sourceId: "lesson", note: n.midi };
      const on = Math.max(now, this.origin + n.on);
      const off = Math.max(on + 0.05, this.origin + n.off);
      this.target.noteOn(token, n.velocity, on);
      this.target.noteOff(token, off);
      this.scheduled.push({ token, on, off });
      count += 1;
    }
    this.scheduled = this.scheduled.filter((s) => s.off > now);
    return count;
  }

  /** Stops playback: sounding notes release naturally, notes not yet started never sound. */
  stop(now: number): void {
    for (const s of this.scheduled) {
      if (s.on > now) this.target.cancelNote(s.token, now);
      else if (s.off > now) this.target.noteOff(s.token, now);
    }
    this.scheduled = [];
    this.next = this.notes.length;
  }

  /** The planned step sounding at `now`, for highlighting. */
  stepAt(now: number): number | null {
    let step: number | null = null;
    for (const n of this.notes) {
      if (this.origin + n.on <= now) step = n.stepIndex;
      else break;
    }
    return step;
  }

  finished(now: number): boolean {
    const last = this.notes.at(-1);
    return this.next >= this.notes.length && (!last || this.origin + last.off <= now);
  }
}

export type Judgement = "perfect" | "good" | "early" | "late" | "wrong";

export interface TimingResult {
  total: number;
  perfect: number;
  good: number;
  missed: number;
  extra: number;
  early: number;
  late: number;
  /** 0..1: perfect counts fully, good counts 0.6. */
  score: number;
  stars: number;
  meanOffsetMs: number;
}

/** Timing windows (seconds) in line with rhythm-game practice: ±75 ms perfect, ±150 ms good, ±300 ms counted. */
export const TIMING_WINDOWS = { perfect: 0.075, good: 0.15, match: 0.3 };

export function starsFor(score: number): number {
  return score >= 0.9 ? 3 : score >= 0.75 ? 2 : score >= 0.5 ? 1 : 0;
}

/** Scores a play-along: each played key is matched to the nearest unplayed expected note of the same pitch. */
export class TimingJudge {
  private used: boolean[];
  private grades: Judgement[] = [];
  private offsets: number[] = [];
  extra = 0;

  private readonly anyOctave: boolean;

  /** `anyOctave`: a key matches an expected note of the same pitch class in any octave. */
  constructor(private readonly expected: readonly ExpectedNote[], opts: { anyOctave?: boolean } = {}) {
    this.used = expected.map(() => false);
    this.anyOctave = opts.anyOctave === true;
  }

  /** `anyOctave` overrides the constructor's setting for this key (the app reads its preference per event). */
  onPlayed(midi: number, t: number, anyOctave: boolean = this.anyOctave): Judgement {
    let best = -1;
    let bestErr = Number.POSITIVE_INFINITY;
    this.expected.forEach((e, i) => {
      if (this.used[i] || (e.midi !== midi && !(anyOctave && (e.midi - midi) % 12 === 0))) return;
      const err = Math.abs(t - e.t);
      if (err < bestErr && err <= TIMING_WINDOWS.match) {
        bestErr = err;
        best = i;
      }
    });
    if (best < 0) {
      this.extra += 1;
      return "wrong";
    }
    this.used[best] = true;
    const offset = t - this.expected[best]!.t;
    this.offsets.push(offset);
    const grade: Judgement = bestErr <= TIMING_WINDOWS.perfect ? "perfect" : bestErr <= TIMING_WINDOWS.good ? "good" : offset < 0 ? "early" : "late";
    this.grades.push(grade);
    return grade;
  }

  finish(): TimingResult {
    const total = this.expected.length;
    const count = (g: Judgement) => this.grades.filter((x) => x === g).length;
    const perfect = count("perfect");
    const good = count("good");
    const early = count("early");
    const late = count("late");
    const hits = perfect + good + early + late;
    // Wrong keys cost a little so mashing every key cannot score.
    const raw = total ? (perfect + 0.6 * good) / total : 0;
    const score = Math.max(0, raw - (total ? (0.25 * this.extra) / total : 0));
    const meanOffsetMs = this.offsets.length ? (this.offsets.reduce((s, x) => s + x, 0) / this.offsets.length) * 1000 : 0;
    return { total, perfect, good, missed: total - hits, extra: this.extra, early, late, score, stars: starsFor(score), meanOffsetMs };
  }
}

/** Stars for Waiting mode, from note accuracy (percent). */
export function waitStars(accuracy: number): number {
  return accuracy >= 95 ? 3 : accuracy >= 80 ? 2 : accuracy >= 60 ? 1 : 0;
}

/** One concrete next step after a play-along, in plain words. */
export function adviceFor(result: TimingResult, speed: number): string {
  if (result.total === 0) return "Nothing to play in this part for that hand. Try both hands.";
  if (result.stars === 3) return speed < 1 ? "Excellent! Try it a little faster." : "Excellent! Move on to the next part.";
  if (result.missed > result.total * 0.3) return "Many notes were missed. Practise in Waiting mode first, then come back.";
  if (result.extra > result.total * 0.3) return "Several wrong keys. Watch the glowing keys and keep your fingers on their home keys.";
  if (result.meanOffsetMs > 60) return "You are a little late. Listen to the count-in and play right on the beat.";
  if (result.meanOffsetMs < -60) return "You are rushing. Wait for each beat before pressing.";
  const slower = Math.max(MIN_SPEED, speed - 0.25);
  return slower < speed ? `Good! Slow down to ${Math.round(slower * 100)}% and aim for every note on time.` : "Good! Keep going until it feels easy.";
}

export interface LessonRecord {
  stars: number;
  bestScore: number;
  modes: PracticeMode[];
  updated: number;
}
export type ProgressMap = Record<string, LessonRecord>;

/** Merges a finished attempt; keeps the best stars and score. */
export function recordResult(progress: ProgressMap, lessonId: string, mode: PracticeMode, stars: number, score: number, now = Date.now()): ProgressMap {
  const prev = progress[lessonId];
  const modes = prev?.modes.includes(mode) ? prev.modes : [...(prev?.modes ?? []), mode];
  return {
    ...progress,
    [lessonId]: { stars: Math.max(prev?.stars ?? 0, stars), bestScore: Math.max(prev?.bestScore ?? 0, score), modes, updated: now },
  };
}

/** Reads stored progress defensively: anything malformed is dropped, never thrown. */
export function parseProgress(raw: string | null): ProgressMap {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const out: ProgressMap = {};
    for (const [id, rec] of Object.entries(data as Record<string, unknown>)) {
      const r = rec as Partial<LessonRecord>;
      if (id.length > 80 || !r || typeof r !== "object") continue;
      if (typeof r.stars !== "number" || !Array.isArray(r.modes)) continue;
      out[id] = {
        stars: Math.max(0, Math.min(3, Math.round(r.stars))),
        bestScore: typeof r.bestScore === "number" ? Math.max(0, Math.min(1, r.bestScore)) : 0,
        modes: r.modes.filter((m): m is PracticeMode => m === "listen" || m === "timing" || m === "wait"),
        updated: typeof r.updated === "number" ? r.updated : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}
