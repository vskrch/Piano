import { noteName } from "../music/pitch";
import type { PracticeAct, PracticeProgram, PracticeStep } from "./lessons";

export interface CoachSnapshot {
  programId: string;
  activeActIndex: number | null;
  loopAct: boolean;
  stepIndex: number;
  stepInAct: number;
  totalInScope: number;
  matchedNotes: number[];
  targetNotes: number[];
  hits: number;
  misses: number;
  streak: number;
  bestStreak: number;
  accuracy: number;
  completed: boolean;
  feedback: string;
  feedbackKind: "neutral" | "good" | "hint" | "done";
}

export class PracticeCoach {
  program: PracticeProgram;
  activeActIndex: number | null = null;
  loopAct = false;
  stepIndex = 0;
  private matched = new Set<number>();
  hits = 0;
  misses = 0;
  streak = 0;
  bestStreak = 0;
  completed = false;
  feedback = "Press the glowing key to begin.";
  feedbackKind: "neutral" | "good" | "hint" | "done" = "neutral";

  constructor(program: PracticeProgram) {
    this.program = program;
    this.reset();
  }

  setProgram(program: PracticeProgram, actIndex: number | null = null): CoachSnapshot {
    this.program = program;
    this.activeActIndex = actIndex;
    return this.reset();
  }

  selectAct(actIndex: number | null, loopAct = this.loopAct): CoachSnapshot {
    if (actIndex != null && (actIndex < 0 || actIndex >= this.program.acts.length)) {
      this.activeActIndex = null;
    } else {
      this.activeActIndex = actIndex;
    }
    this.loopAct = loopAct;
    return this.reset();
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
    if (this.activeActIndex != null && (clamped < start || clamped >= end)) {
      this.activeActIndex = targetStep.actIndex;
    }
    this.stepIndex = clamped;
    this.matched.clear();
    this.completed = false;
    this.feedback = targetStep.tip ?? `Play ${targetStep.label}`;
    this.feedbackKind = "neutral";
    return this.snapshot();
  }

  scopeBounds(): { start: number; end: number } {
    if (this.activeActIndex != null) {
      const act: PracticeAct | undefined = this.program.acts[this.activeActIndex];
      if (act) return { start: act.stepStart, end: act.stepEnd };
    }
    return { start: 0, end: this.program.steps.length };
  }

  currentStep(): PracticeStep | null {
    const { start, end } = this.scopeBounds();
    if (this.completed || this.stepIndex < start || this.stepIndex >= end) return null;
    return this.program.steps[this.stepIndex] ?? null;
  }

  reset(): CoachSnapshot {
    const { start, end } = this.scopeBounds();
    this.stepIndex = start;
    this.matched.clear();
    this.hits = 0;
    this.misses = 0;
    this.streak = 0;
    this.completed = start >= end;
    const step = this.currentStep();
    this.feedback = step?.tip ?? (step ? `Play ${step.label}` : "No playable steps in this section.");
    this.feedbackKind = "neutral";
    return this.snapshot();
  }

  onNotePlayed(midi: number): { advanced: boolean; matched: boolean; snapshot: CoachSnapshot } {
    const step = this.currentStep();
    if (!step) return { advanced: false, matched: false, snapshot: this.snapshot() };

    if (step.notes.includes(midi)) {
      this.matched.add(midi);
      const allMatched = step.notes.every((n) => this.matched.has(n));
      if (!allMatched) {
        const remaining = step.cues.filter((c) => !this.matched.has(c.midi)).map((c) => c.note);
        this.feedback = `Nice! Now add ${remaining.join(" + ")}`;
        this.feedbackKind = "good";
        return { advanced: false, matched: true, snapshot: this.snapshot() };
      }

      this.hits += 1;
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      this.matched.clear();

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
      return { advanced: true, matched: true, snapshot: this.snapshot() };
    }

    this.misses += 1;
    this.streak = 0;
    const missing = step.cues.filter((c) => !this.matched.has(c.midi));
    const target = missing[0] ?? step.cues[0];
    if (target) {
      const dir = midi < target.midi ? "higher (to the right)" : "lower (to the left)";
      this.feedback = `Played ${noteName(midi)} — try ${target.note} (${target.hand} finger ${target.finger}), ${dir}.`;
    } else {
      this.feedback = `Try ${step.label}.`;
    }
    this.feedbackKind = "hint";
    return { advanced: false, matched: false, snapshot: this.snapshot() };
  }

  accuracy(): number {
    const total = this.hits + this.misses;
    if (total === 0) return 100;
    return Math.round((this.hits / total) * 100);
  }

  snapshot(): CoachSnapshot {
    const { start, end } = this.scopeBounds();
    const step = this.currentStep();
    return {
      programId: this.program.id,
      activeActIndex: this.activeActIndex,
      loopAct: this.loopAct,
      stepIndex: this.stepIndex,
      stepInAct: Math.max(0, this.stepIndex - start),
      totalInScope: Math.max(0, end - start),
      matchedNotes: [...this.matched],
      targetNotes: step ? [...step.notes] : [],
      hits: this.hits,
      misses: this.misses,
      streak: this.streak,
      bestStreak: this.bestStreak,
      accuracy: this.accuracy(),
      completed: this.completed,
      feedback: this.feedback,
      feedbackKind: this.feedbackKind,
    };
  }
}
