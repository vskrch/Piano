import { noteName } from "../music/pitch";
import type { PracticeAct, PracticeProgram, PracticeStep } from "./lessons";

/** Which hand the learner plays; the app plays the other hand's notes. */
export type HandChoice = "both" | "right" | "left";

/** Notes the learner must play in a step for the chosen hand. */
export function requiredNotes(step: PracticeStep, hand: HandChoice): number[] {
  if (hand === "both") return step.notes;
  const want = hand === "right" ? "RH" : "LH";
  return step.cues.filter((c) => c.hand === want).map((c) => c.midi);
}

/** Notes the app plays for the learner in a step (the hand they are not practising). */
export function accompanimentNotes(step: PracticeStep, hand: HandChoice): number[] {
  if (hand === "both") return [];
  const mine = new Set(requiredNotes(step, hand));
  return step.notes.filter((m) => !mine.has(m));
}

/**
 * The pending note a played key stands for when octaves do not matter: the key itself if it is pending, else the
 * nearest pending note with the same pitch class (the lower one on a tie), else the key unchanged.
 */
export function foldOctave(midi: number, pending: readonly number[]): number {
  if (pending.includes(midi)) return midi;
  let best = midi;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const n of pending) {
    if ((((n - midi) % 12) + 12) % 12 !== 0) continue;
    const dist = Math.abs(n - midi);
    if (dist < bestDist || (dist === bestDist && n < best)) {
      best = n;
      bestDist = dist;
    }
  }
  return best;
}

export interface CoachSnapshot {
  programId: string;
  activeActIndex: number | null;
  /** A custom step range (end exclusive) set by the learner; null when practising an act or the whole piece. */
  range: { start: number; end: number } | null;
  /** True only for a whole-piece run from step 0: not an act, a range, a recheck or a jump. */
  wholeRun: boolean;
  loopAct: boolean;
  stepIndex: number;
  stepInAct: number;
  totalInScope: number;
  matchedNotes: number[];
  targetNotes: number[];
  /** Notes the app plays for the hand the learner is not practising. */
  autoNotes: number[];
  hand: HandChoice;
  hits: number;
  misses: number;
  streak: number;
  bestStreak: number;
  accuracy: number;
  completed: boolean;
  feedback: string;
  feedbackKind: "neutral" | "good" | "hint" | "done";
  /** Wrong notes on the current step; resets whenever the step changes. */
  stepMisses: number;
  /** min(3, stepMisses): how much extra help to show. */
  hintLevel: 0 | 1 | 2 | 3;
  /** Extra help text; null at levels 0 and 1 (level 1 uses the direction feedback). */
  hint: string | null;
  /** True once the learner may skip the current step for now (level 3). */
  canSkip: boolean;
  /** MIDI of the latest wrong note on the current step, until a correct note or a step change. */
  lastWrong: number | null;
  /** Steps in this run (or the last finished recheck) with a miss or a skip. */
  reviewCount: number;
  /** Steps completed in this run with no misses and no skip. */
  firstTry: number;
  /** Recheck progress; null outside recheck. `done` marks a recheck (not run) completion. */
  recheck: { position: number; total: number; fixed: number; done: boolean } | null;
}

interface StepOutcome {
  misses: number;
  skipped: boolean;
  done: boolean;
}

interface RecheckState {
  queue: number[];
  pos: number;
  done: boolean;
  outcomes: Map<number, StepOutcome>;
}

const SKIP_HINT = "Still tricky? Tap Show me to watch it, or Skip for now and we'll come back to it.";

export class PracticeCoach {
  program: PracticeProgram;
  activeActIndex: number | null = null;
  private range: { start: number; end: number } | null = null;
  private fullRun = true;
  loopAct = false;
  stepIndex = 0;
  hand: HandChoice = "both";
  private matched = new Set<number>();
  hits = 0;
  misses = 0;
  streak = 0;
  bestStreak = 0;
  completed = false;
  feedback = "Press the glowing key to begin.";
  feedbackKind: "neutral" | "good" | "hint" | "done" = "neutral";
  stepMisses = 0;
  lastWrong: number | null = null;
  private outcomes = new Map<number, StepOutcome>();
  private recheck: RecheckState | null = null;

  constructor(program: PracticeProgram) {
    this.program = program;
    this.reset();
  }

  setProgram(program: PracticeProgram, actIndex: number | null = null): CoachSnapshot {
    this.program = program;
    this.activeActIndex = actIndex;
    if (this.range) this.loopAct = false;
    this.range = null;
    return this.reset();
  }

  /** Practises only steps [start, end); a range that is empty after clamping clears the range instead. */
  setRange(start: number, end: number): CoachSnapshot {
    if (!Number.isFinite(start) || !Number.isFinite(end)) return this.clearRange();
    const clamp = (n: number) => Math.max(0, Math.min(this.program.steps.length, Math.floor(n)));
    const from = clamp(start);
    const to = clamp(end);
    if (to <= from) return this.clearRange();
    this.activeActIndex = null;
    this.range = { start: from, end: to };
    return this.reset();
  }

  /** Back to the whole piece (or the selected act); restarts the run only if a range was set. */
  clearRange(): CoachSnapshot {
    if (!this.range) return this.snapshot();
    this.range = null;
    return this.reset();
  }

  selectAct(actIndex: number | null, loopAct = this.loopAct): CoachSnapshot {
    const hadRange = this.range != null;
    this.range = null;
    if (actIndex != null && (actIndex < 0 || actIndex >= this.program.acts.length)) {
      this.activeActIndex = null;
    } else {
      this.activeActIndex = actIndex;
    }
    this.loopAct = hadRange ? false : loopAct;
    return this.reset();
  }

  /** Practise one hand (the app plays the other) or both; restarts the current step's matching. */
  setHand(hand: HandChoice): CoachSnapshot {
    this.hand = hand;
    this.matched.clear();
    return this.snapshot();
  }

  /** True when the current step has nothing for the learner to play (the other hand only). */
  isAutoStep(): boolean {
    const step = this.currentStep();
    return step != null && requiredNotes(step, this.hand).length === 0;
  }

  /** Moves past a step the app played on its own, without scoring it. */
  advanceAuto(): CoachSnapshot {
    if (!this.isAutoStep()) return this.snapshot();
    this.matched.clear();
    this.moveNext();
    return this.snapshot();
  }

  setLoopAct(loop: boolean): CoachSnapshot {
    this.loopAct = loop;
    return this.snapshot();
  }

  jumpToStep(index: number): CoachSnapshot {
    const clamped = Math.max(0, Math.min(this.program.steps.length - 1, Math.floor(index)));
    const targetStep = this.program.steps[clamped];
    if (!targetStep) return this.snapshot();
    const { start, end } = this.scopeBounds();
    if (clamped < start || clamped >= end) {
      const hadRange = this.range != null;
      this.range = null;
      if (hadRange) this.loopAct = false;
      if (this.activeActIndex != null) this.activeActIndex = targetStep.actIndex;
    }
    this.fullRun = false;
    this.stepIndex = clamped;
    this.matched.clear();
    this.completed = false;
    this.recheck = null;
    this.resetStepState();
    this.feedback = targetStep.tip ?? `Play ${targetStep.label}`;
    this.feedbackKind = "neutral";
    return this.snapshot();
  }

  /** Moves to the previous or next step of the current scope without scoring; never leaves the act or range. */
  stepBy(delta: number): CoachSnapshot {
    const { start, end } = this.scopeBounds();
    if (end <= start) return this.snapshot();
    const target = Math.max(start, Math.min(end - 1, this.stepIndex + Math.trunc(delta)));
    if (target === this.stepIndex) return this.snapshot();
    return this.jumpToStep(target);
  }

  scopeBounds(): { start: number; end: number } {
    if (this.range) return { ...this.range };
    if (this.activeActIndex != null) {
      const act: PracticeAct | undefined = this.program.acts[this.activeActIndex];
      if (act) return { start: act.stepStart, end: act.stepEnd };
    }
    return { start: 0, end: this.program.steps.length };
  }

  currentStep(): PracticeStep | null {
    const { start, end } = this.scopeBounds();
    if (this.recheck) {
      const queued = this.recheck.done ? undefined : this.program.steps[this.recheck.queue[this.recheck.pos]!];
      return queued ?? null;
    }
    if (this.completed || this.stepIndex < start || this.stepIndex >= end) return null;
    return this.program.steps[this.stepIndex] ?? null;
  }

  reset(): CoachSnapshot {
    const { start, end } = this.scopeBounds();
    this.fullRun = this.activeActIndex === null && this.range === null;
    this.stepIndex = start;
    this.matched.clear();
    this.hits = 0;
    this.misses = 0;
    this.streak = 0;
    this.recheck = null;
    this.outcomes.clear();
    this.resetStepState();
    this.completed = start >= end;
    const step = this.currentStep();
    this.feedback = step?.tip ?? (step ? `Play ${step.label}` : "No playable steps in this section.");
    this.feedbackKind = "neutral";
    return this.snapshot();
  }

  onNotePlayed(midi: number): { advanced: boolean; matched: boolean; snapshot: CoachSnapshot } {
    const step = this.currentStep();
    if (!step) return { advanced: false, matched: false, snapshot: this.snapshot() };
    const required = requiredNotes(step, this.hand);
    if (!required.length) return { advanced: false, matched: false, snapshot: this.snapshot() };
    const cues = step.cues.filter((c) => required.includes(c.midi));

    if (required.includes(midi)) {
      this.lastWrong = null;
      this.matched.add(midi);
      const allMatched = required.every((n) => this.matched.has(n));
      if (!allMatched) {
        const remaining = cues.filter((c) => !this.matched.has(c.midi)).map((c) => c.note);
        this.feedback = `Nice! Now add ${remaining.join(" + ")}`;
        this.feedbackKind = "good";
        return { advanced: false, matched: true, snapshot: this.snapshot() };
      }

      if (!this.recheck) {
        this.hits += 1;
        this.streak += 1;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      }
      this.outcomeFor(this.stepIndex).done = true;
      this.matched.clear();
      this.moveNext();
      return { advanced: true, matched: true, snapshot: this.snapshot() };
    }

    if (!this.recheck) {
      this.misses += 1;
      this.streak = 0;
    }
    this.stepMisses += 1;
    this.lastWrong = midi;
    this.outcomeFor(this.stepIndex).misses += 1;
    const missing = cues.filter((c) => !this.matched.has(c.midi));
    const target = missing[0] ?? cues[0];
    if (target) {
      const dir = midi < target.midi ? "higher (to the right)" : "lower (to the left)";
      this.feedback = `Played ${noteName(midi)} — try ${target.note} (${target.hand} finger ${target.finger}), ${dir}.`;
    } else {
      this.feedback = `Try ${step.label}.`;
    }
    this.feedbackKind = "hint";
    return { advanced: false, matched: false, snapshot: this.snapshot() };
  }

  /** Only after three misses on a step the learner has to play: skipping must never earn a clean run. */
  private canSkip(): boolean {
    return this.stepMisses >= 3 && this.currentStep() != null && !this.isAutoStep();
  }

  /** Moves on without counting a hit; the step is flagged for a later recheck. Needs `canSkip`. */
  skipStep(): CoachSnapshot {
    if (!this.canSkip()) return this.snapshot();
    this.outcomeFor(this.stepIndex).skipped = true;
    if (!this.recheck) this.streak = 0;
    this.matched.clear();
    this.moveNext();
    return this.snapshot();
  }

  /** Indices of steps with a miss or a skip, in step order: this run, or the last finished recheck. */
  trickySteps(): number[] {
    const source = this.recheck?.done ? this.recheck.outcomes : this.outcomes;
    return [...source.entries()]
      .filter(([, o]) => o.misses > 0 || o.skipped)
      .map(([index]) => index)
      .sort((a, b) => a - b);
  }

  /** Replays only the tricky steps. Main-run counters are untouched. Needs a finished run or recheck. */
  startRecheck(): CoachSnapshot {
    const queue = this.trickySteps();
    const finished = this.recheck ? this.recheck.done : this.completed;
    if (!queue.length || !finished) return this.snapshot();
    this.recheck = { queue, pos: 0, done: false, outcomes: new Map() };
    this.stepIndex = queue[0]!;
    this.matched.clear();
    this.resetStepState();
    this.completed = false;
    const count = `${queue.length} tricky step${queue.length === 1 ? "" : "s"}`;
    this.feedback = `Recheck: ${count}. Play ${this.program.steps[queue[0]!]!.label}.`;
    this.feedbackKind = "neutral";
    return this.snapshot();
  }

  private outcomeFor(index: number): StepOutcome {
    const outcomes = this.recheck ? this.recheck.outcomes : this.outcomes;
    let outcome = outcomes.get(index);
    if (!outcome) {
      outcome = { misses: 0, skipped: false, done: false };
      outcomes.set(index, outcome);
    }
    return outcome;
  }

  private resetStepState(): void {
    this.stepMisses = 0;
    this.lastWrong = null;
  }

  private recheckFixed(rc: RecheckState): number {
    const reached = rc.done ? rc.queue.length : rc.pos;
    return rc.queue.slice(0, reached).filter((i) => {
      const o = rc.outcomes.get(i);
      return !o || (o.misses === 0 && !o.skipped);
    }).length;
  }

  private hintText(step: PracticeStep, level: number): string | null {
    if (level < 2) return null;
    if (level >= 3) return SKIP_HINT;
    const cues = step.cues.filter((c) => requiredNotes(step, this.hand).includes(c.midi) && !this.matched.has(c.midi));
    const what = cues.length
      ? cues.map((c) => `${c.note} with ${c.hand} finger ${c.finger}`).join(" and ")
      : step.label;
    return `Listen first: tap Hear it, then play ${what}.`;
  }

  private moveNext(): void {
    this.resetStepState();
    const rc = this.recheck;
    if (rc) {
      if (rc.pos + 1 < rc.queue.length) {
        rc.pos += 1;
        this.stepIndex = rc.queue[rc.pos]!;
        const next = this.program.steps[this.stepIndex]!;
        this.feedback = next.tip ?? `Great! Next: ${next.label}`;
        this.feedbackKind = "good";
      } else {
        rc.done = true;
        this.completed = true;
        this.feedback = `Recheck done: ${this.recheckFixed(rc)} of ${rc.queue.length} right first time.`;
        this.feedbackKind = "done";
      }
      return;
    }
    const { start, end } = this.scopeBounds();
    if (this.stepIndex + 1 < end) {
      this.stepIndex += 1;
      const next = this.currentStep();
      this.feedback = next?.tip ?? (next ? `Great! Next: ${next.label}` : "Well done!");
      this.feedbackKind = "good";
    } else if (this.loopAct && end > start) {
      this.stepIndex = start;
      this.feedback = "Looping section — great flow!";
      this.feedbackKind = "good";
    } else {
      this.stepIndex = end;
      this.completed = true;
      this.feedback = `Completed with ${this.accuracy()}% accuracy!`;
      this.feedbackKind = "done";
    }
  }

  accuracy(): number {
    const total = this.hits + this.misses;
    if (total === 0) return 100;
    return Math.round((this.hits / total) * 100);
  }

  snapshot(): CoachSnapshot {
    const { start, end } = this.scopeBounds();
    const step = this.currentStep();
    const rc = this.recheck;
    const hintLevel = Math.min(3, this.stepMisses) as 0 | 1 | 2 | 3;
    const position = rc ? (rc.done ? rc.queue.length : rc.pos) : null;
    return {
      programId: this.program.id,
      activeActIndex: this.activeActIndex,
      range: this.range ? { ...this.range } : null,
      wholeRun: this.fullRun && this.recheck === null,
      loopAct: this.loopAct,
      stepIndex: this.stepIndex,
      stepInAct: position ?? Math.max(0, this.stepIndex - start),
      totalInScope: rc ? rc.queue.length : Math.max(0, end - start),
      matchedNotes: [...this.matched],
      targetNotes: step ? requiredNotes(step, this.hand) : [],
      autoNotes: step ? accompanimentNotes(step, this.hand) : [],
      hand: this.hand,
      hits: this.hits,
      misses: this.misses,
      streak: this.streak,
      bestStreak: this.bestStreak,
      accuracy: this.accuracy(),
      completed: this.completed,
      feedback: this.feedback,
      feedbackKind: this.feedbackKind,
      stepMisses: this.stepMisses,
      hintLevel,
      hint: step ? this.hintText(step, hintLevel) : null,
      canSkip: this.canSkip(),
      lastWrong: this.lastWrong,
      reviewCount: this.trickySteps().length,
      firstTry: [...this.outcomes.values()].filter((o) => o.done && o.misses === 0 && !o.skipped).length,
      recheck: rc && position != null ? { position, total: rc.queue.length, fixed: this.recheckFixed(rc), done: rc.done } : null,
    };
  }
}
