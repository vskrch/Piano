import { describe, expect, it } from "vitest";
import { PracticeCoach } from "../../src/learn/coach";
import type { FingerCue, Hand, PracticeProgram, PracticeStep } from "../../src/learn/lessons";
import { noteName } from "../../src/music/pitch";

type Cue = [midi: number, finger: 1 | 2 | 3 | 4 | 5, hand?: Hand];

function program(stepCues: Cue[][], actStarts: number[]): PracticeProgram {
  const steps: PracticeStep[] = stepCues.map((cs, index) => {
    const cues: FingerCue[] = cs.map(([midi, finger, hand]) => ({
      midi,
      note: noteName(midi),
      finger,
      hand: hand ?? "RH",
    }));
    const act = actStarts.filter((s) => s <= index).length - 1;
    return {
      index,
      actIndex: act,
      notes: cues.map((c) => c.midi),
      cues,
      label: cues.map((c) => c.note).join(" + "),
      startMs: index * 500,
      durationMs: 500,
      velocity: 86,
    };
  });
  const acts = actStarts.map((stepStart, index) => ({
    index,
    title: `Act ${index}`,
    summary: "",
    startMs: stepStart * 500,
    endMs: (actStarts[index + 1] ?? steps.length) * 500,
    stepStart,
    stepEnd: actStarts[index + 1] ?? steps.length,
    chords: [],
    difficulty: "Easy" as const,
  }));
  return {
    id: "assist",
    title: "Assist",
    subtitle: "",
    source: "lesson",
    level: "Beginner",
    bpm: 120,
    keySignature: "C",
    suggestedStartMidi: 60,
    handTip: "",
    acts,
    steps,
  };
}

// Eight RH single-note steps, two acts: steps 0-3 and 4-7.
const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];
const scale = () => program(SCALE.map((m): Cue[] => [[m, 3]]), [0, 4]);

/** Plays the correct note for the current step. */
function right(coach: PracticeCoach) {
  return coach.onNotePlayed(coach.currentStep()!.notes[0]!);
}

function miss(coach: PracticeCoach, times: number) {
  for (let i = 0; i < times; i++) coach.onNotePlayed(50);
}

describe("PracticeCoach hint ladder", () => {
  it("escalates with each miss on the same step", () => {
    const coach = new PracticeCoach(scale());
    expect(coach.snapshot()).toMatchObject({ stepMisses: 0, hintLevel: 0, hint: null, canSkip: false, lastWrong: null });

    const one = coach.onNotePlayed(50).snapshot;
    expect(one).toMatchObject({ stepMisses: 1, hintLevel: 1, hint: null, canSkip: false, lastWrong: 50 });
    expect(one.feedback).toMatch(/try C4/);

    const two = coach.onNotePlayed(52).snapshot;
    expect(two).toMatchObject({ stepMisses: 2, hintLevel: 2, canSkip: false, lastWrong: 52 });
    expect(two.hint).toBe("Listen first: tap Hear it, then play C4 with RH finger 3.");

    const three = coach.onNotePlayed(53).snapshot;
    expect(three).toMatchObject({ stepMisses: 3, hintLevel: 3, canSkip: true });
    expect(three.hint).toBe("Still tricky? Tap Show me to watch it, or Skip for now and we'll come back to it.");

    const four = coach.onNotePlayed(54).snapshot;
    expect(four).toMatchObject({ stepMisses: 4, hintLevel: 3, canSkip: true, misses: 4 });
  });

  it("names every remaining note, hand and finger for a chord step", () => {
    const coach = new PracticeCoach(program([[[60, 1], [64, 3], [67, 5]]], [0]));
    coach.onNotePlayed(50);
    coach.onNotePlayed(60);
    const snap = coach.onNotePlayed(50).snapshot;
    expect(snap.hint).toBe("Listen first: tap Hear it, then play E4 with RH finger 3 and G4 with RH finger 5.");
  });

  it("clears lastWrong on a correct note and resets stepMisses when the step advances", () => {
    const coach = new PracticeCoach(scale());
    coach.onNotePlayed(50);
    coach.onNotePlayed(52);
    expect(coach.snapshot().lastWrong).toBe(52);
    const ok = coach.onNotePlayed(60);
    expect(ok.advanced).toBe(true);
    expect(ok.snapshot).toMatchObject({ stepMisses: 0, hintLevel: 0, hint: null, lastWrong: null, canSkip: false });

    coach.onNotePlayed(50);
    expect(coach.snapshot().lastWrong).toBe(50);
    // a correct partial note on a chord also clears it
    const chord = new PracticeCoach(program([[[60, 1], [64, 3]]], [0]));
    chord.onNotePlayed(50);
    expect(chord.onNotePlayed(60).snapshot.lastWrong).toBeNull();
  });

  it("falls back to the step label when no cue matches the required notes", () => {
    const base = program([[[60, 1]]], [0]);
    const bare: PracticeProgram = { ...base, steps: [{ ...base.steps[0]!, cues: [] }] };
    const coach = new PracticeCoach(bare);
    coach.onNotePlayed(50);
    expect(coach.onNotePlayed(50).snapshot.hint).toBe("Listen first: tap Hear it, then play C4.");
  });

  it("resets stepMisses on jump, reset, selectAct and setProgram", () => {
    const coach = new PracticeCoach(scale());
    const missTwice = () => {
      coach.onNotePlayed(50);
      coach.onNotePlayed(50);
    };
    missTwice();
    expect(coach.jumpToStep(2)).toMatchObject({ stepMisses: 0, lastWrong: null });
    missTwice();
    expect(coach.reset()).toMatchObject({ stepMisses: 0, lastWrong: null });
    missTwice();
    expect(coach.selectAct(1)).toMatchObject({ stepMisses: 0, lastWrong: null });
    missTwice();
    expect(coach.setProgram(scale())).toMatchObject({ stepMisses: 0, lastWrong: null });
  });

  it("keeps the ladder at 0 with no current step", () => {
    const coach = new PracticeCoach(scale());
    coach.selectAct(0);
    for (let i = 0; i < 4; i++) right(coach);
    const done = coach.snapshot();
    expect(done).toMatchObject({ completed: true, stepMisses: 0, hint: null, canSkip: false });
  });
});

describe("PracticeCoach skipStep", () => {
  it("moves on mid-scope without a hit and resets the streak", () => {
    const coach = new PracticeCoach(scale());
    right(coach);
    right(coach);
    expect(coach.snapshot().streak).toBe(2);
    miss(coach, 3);
    const snap = coach.skipStep();
    expect(snap).toMatchObject({ stepIndex: 3, hits: 2, misses: 3, streak: 0, bestStreak: 2, completed: false });
    expect(snap).toMatchObject({ stepMisses: 0, lastWrong: null, hint: null });
    expect(coach.trickySteps()).toEqual([2]);
  });

  it("completes the scope when the last step is skipped", () => {
    const coach = new PracticeCoach(scale());
    coach.selectAct(1);
    right(coach);
    right(coach);
    right(coach);
    miss(coach, 3);
    const snap = coach.skipStep();
    expect(snap).toMatchObject({ completed: true, feedbackKind: "done", hits: 3, firstTry: 3, reviewCount: 1 });
    expect(snap.feedback).toBe("Completed with 50% accuracy!");
    expect(coach.trickySteps()).toEqual([7]);
  });

  it("changes nothing below hint level 3, so skipping every step cannot finish a run", () => {
    const coach = new PracticeCoach(scale());
    expect(coach.skipStep()).toEqual(coach.snapshot());
    miss(coach, 2);
    const before = coach.snapshot();
    expect(before.canSkip).toBe(false);
    expect(coach.skipStep()).toEqual(before);
    expect(coach.trickySteps()).toEqual([0]);
    for (let i = 0; i < 20; i++) coach.skipStep();
    expect(coach.snapshot()).toMatchObject({ stepIndex: 0, completed: false, hits: 0, misses: 2 });
  });

  it("cannot skip an auto step, even after misses piled up before setHand", () => {
    const coach = new PracticeCoach(program([[[60, 1, "LH"]], [[64, 3, "RH"]]], [0]));
    miss(coach, 3);
    expect(coach.snapshot().canSkip).toBe(true);
    coach.setHand("right");
    expect(coach.isAutoStep()).toBe(true);
    const before = coach.snapshot();
    expect(before.canSkip).toBe(false);
    expect(coach.skipStep()).toEqual(before);
    expect(coach.trickySteps()).toEqual([0]);
  });

  it("is a no-op with no current step", () => {
    const coach = new PracticeCoach(scale());
    coach.selectAct(0);
    for (let i = 0; i < 4; i++) right(coach);
    const before = coach.snapshot();
    expect(coach.skipStep()).toEqual(before);
    expect(coach.trickySteps()).toEqual([]);
  });
});

describe("PracticeCoach tricky steps", () => {
  it("lists missed and skipped steps in step order, deduplicated", () => {
    const coach = new PracticeCoach(scale());
    right(coach); // 0 clean
    coach.onNotePlayed(50);
    coach.onNotePlayed(50);
    right(coach); // 1 missed twice
    miss(coach, 3);
    coach.skipStep(); // 2 skipped
    miss(coach, 3);
    coach.skipStep(); // 3 missed then skipped
    right(coach); // 4 clean
    coach.onNotePlayed(50);
    right(coach); // 5 missed once
    expect(coach.trickySteps()).toEqual([1, 2, 3, 5]);
    expect(coach.snapshot()).toMatchObject({ reviewCount: 4, firstTry: 2 });
  });

  it("starts a fresh run on reset, selectAct and setProgram but not on jump", () => {
    const coach = new PracticeCoach(scale());
    coach.onNotePlayed(50);
    right(coach);
    coach.jumpToStep(5);
    expect(coach.trickySteps()).toEqual([0]);
    coach.reset();
    expect(coach.snapshot()).toMatchObject({ reviewCount: 0, firstTry: 0 });
    coach.onNotePlayed(50);
    coach.selectAct(1);
    expect(coach.trickySteps()).toEqual([]);
    coach.onNotePlayed(50);
    coach.setProgram(scale());
    expect(coach.trickySteps()).toEqual([]);
  });
});

describe("PracticeCoach recheck", () => {
  /** Act 1 (steps 4-7): misses on 4 and 6, 5 and 7 clean. */
  function trickyAct() {
    const coach = new PracticeCoach(scale());
    coach.selectAct(1);
    coach.onNotePlayed(50);
    right(coach);
    right(coach);
    coach.onNotePlayed(50);
    right(coach);
    right(coach);
    return coach;
  }

  it("does nothing when there is nothing tricky", () => {
    const coach = new PracticeCoach(scale());
    right(coach);
    const before = coach.snapshot();
    expect(coach.startRecheck()).toEqual(before);
    expect(coach.snapshot().recheck).toBeNull();
  });

  it("replays non-contiguous steps and finishes with its own counts", () => {
    const coach = trickyAct();
    const run = coach.snapshot();
    expect(run).toMatchObject({ completed: true, hits: 4, misses: 2, reviewCount: 2, firstTry: 2 });

    const start = coach.startRecheck();
    expect(start).toMatchObject({
      completed: false,
      stepIndex: 4,
      targetNotes: [67],
      feedback: "Recheck: 2 tricky steps. Play G4.",
      stepInAct: 0,
      totalInScope: 2,
      stepMisses: 0,
      recheck: { position: 0, total: 2, fixed: 0, done: false },
    });
    expect(coach.currentStep()?.index).toBe(4);

    const mid = right(coach);
    expect(mid.advanced).toBe(true);
    expect(mid.snapshot).toMatchObject({ stepIndex: 6, stepInAct: 1, totalInScope: 2, hits: 4, misses: 2, accuracy: run.accuracy });
    expect(mid.snapshot.recheck).toEqual({ position: 1, total: 2, fixed: 1, done: false });

    const end = right(coach).snapshot;
    expect(end).toMatchObject({
      completed: true,
      feedbackKind: "done",
      feedback: "Recheck done: 2 of 2 right first time.",
      stepInAct: 2,
      totalInScope: 2,
      hits: 4,
      misses: 2,
      streak: run.streak,
      bestStreak: run.bestStreak,
      accuracy: run.accuracy,
      reviewCount: 0,
    });
    expect(end.recheck).toEqual({ position: 2, total: 2, fixed: 2, done: true });
    expect(coach.currentStep()).toBeNull();
    expect(coach.trickySteps()).toEqual([]);
    expect(coach.startRecheck().recheck?.done).toBe(true);
  });

  it("leaves main counters alone on recheck misses and offers Recheck again for what remains", () => {
    const coach = trickyAct();
    const run = coach.snapshot();
    coach.startRecheck();
    const wrong = coach.onNotePlayed(50).snapshot;
    expect(wrong).toMatchObject({ misses: 2, streak: run.streak, accuracy: run.accuracy, stepMisses: 1, lastWrong: 50, hintLevel: 1 });
    right(coach); // step 4 missed once in the recheck
    miss(coach, 3);
    coach.skipStep(); // step 6 skipped in the recheck: main streak untouched
    const done = coach.snapshot();
    expect(done).toMatchObject({ completed: true, feedback: "Recheck done: 0 of 2 right first time.", reviewCount: 2, streak: run.streak });
    expect(coach.trickySteps()).toEqual([4, 6]);

    const again = coach.startRecheck();
    expect(again.feedback).toBe("Recheck: 2 tricky steps. Play G4.");
    expect(again.recheck).toEqual({ position: 0, total: 2, fixed: 0, done: false });
    right(coach);
    right(coach);
    expect(coach.snapshot().feedback).toBe("Recheck done: 2 of 2 right first time.");
    expect(coach.trickySteps()).toEqual([]);

    // a single tricky step reads in the singular
    const one = new PracticeCoach(scale());
    one.selectAct(0);
    one.onNotePlayed(50);
    right(one);
    for (let i = 0; i < 3; i++) right(one);
    expect(one.startRecheck().feedback).toBe("Recheck: 1 tricky step. Play C4.");
  });

  it("walks the ladder inside recheck, and ignores loopAct", () => {
    const coach = trickyAct();
    coach.setLoopAct(true);
    coach.startRecheck();
    for (let i = 0; i < 3; i++) coach.onNotePlayed(50);
    expect(coach.snapshot()).toMatchObject({ hintLevel: 3, canSkip: true });
    const skipped = coach.skipStep();
    expect(skipped).toMatchObject({ stepIndex: 6, stepMisses: 0, completed: false, loopAct: true });
    const end = right(coach).snapshot;
    expect(end).toMatchObject({ completed: true, feedbackKind: "done", feedback: "Recheck done: 1 of 2 right first time." });
    expect(coach.trickySteps()).toEqual([4]);
  });

  it("leaves recheck on jumpToStep, reset, selectAct and setProgram", () => {
    const started = () => {
      const coach = trickyAct();
      expect(coach.startRecheck().recheck).not.toBeNull();
      return coach;
    };
    const jumped = started().jumpToStep(5);
    expect(jumped).toMatchObject({ recheck: null, completed: false, stepIndex: 5, totalInScope: 4 });
    expect(started().reset().recheck).toBeNull();
    expect(started().selectAct(0).recheck).toBeNull();
    expect(started().setProgram(scale()).recheck).toBeNull();

    const jumpCoach = started();
    jumpCoach.jumpToStep(5);
    expect(jumpCoach.trickySteps()).toEqual([4, 6]);

    // finishing a recheck, then leaving it, drops the done flag too
    const finished = started();
    right(finished);
    right(finished);
    expect(finished.snapshot().recheck?.done).toBe(true);
    expect(finished.reset().recheck).toBeNull();
  });

  it("refuses to start mid-run, so an unfinished run keeps its place", () => {
    const coach = new PracticeCoach(scale());
    miss(coach, 1);
    right(coach);
    right(coach);
    const before = coach.snapshot();
    expect(before).toMatchObject({ completed: false, reviewCount: 1 });
    expect(coach.startRecheck()).toEqual(before);
    expect(coach.snapshot().recheck).toBeNull();
  });

  it("refuses to restart while a recheck is still in progress", () => {
    const coach = trickyAct();
    coach.startRecheck();
    right(coach);
    const before = coach.snapshot();
    expect(before.recheck).toEqual({ position: 1, total: 2, fixed: 1, done: false });
    expect(coach.startRecheck()).toEqual(before);
  });

  it("rechecks again over only the steps that were not fixed", () => {
    const coach = new PracticeCoach(scale());
    coach.selectAct(1);
    miss(coach, 1);
    right(coach); // 4 missed
    right(coach); // 5 clean
    miss(coach, 1);
    right(coach); // 6 missed
    miss(coach, 1);
    right(coach); // 7 missed
    expect(coach.trickySteps()).toEqual([4, 6, 7]);

    coach.startRecheck();
    right(coach); // 4 fixed
    miss(coach, 1);
    right(coach); // 6 still wrong
    right(coach); // 7 fixed
    const done = coach.snapshot();
    expect(done).toMatchObject({ completed: true, feedback: "Recheck done: 2 of 3 right first time.", reviewCount: 1 });
    expect(coach.trickySteps()).toEqual([6]);

    const again = coach.startRecheck();
    expect(again).toMatchObject({
      stepIndex: 6,
      totalInScope: 1,
      feedback: "Recheck: 1 tricky step. Play B4.",
      recheck: { position: 0, total: 1, fixed: 0, done: false },
    });
    const end = right(coach).snapshot;
    expect(end).toMatchObject({ feedback: "Recheck done: 1 of 1 right first time.", reviewCount: 0 });
  });

  it("makes a queued step automatic after setHand and advances along the queue", () => {
    const steps: Cue[][] = [
      [[60, 1, "LH"]],
      [[64, 3, "RH"]],
      [[48, 5, "LH"], [67, 5, "RH"]],
      [[43, 5, "LH"]],
    ];
    const coach = new PracticeCoach(program(steps, [0]));
    coach.onNotePlayed(50); // step 0 missed
    right(coach);
    coach.onNotePlayed(50); // step 1 missed
    right(coach);
    coach.onNotePlayed(48); // step 2 clean, both notes
    coach.onNotePlayed(67);
    coach.onNotePlayed(50); // step 3 missed
    right(coach);
    expect(coach.trickySteps()).toEqual([0, 1, 3]);

    coach.startRecheck();
    coach.setHand("right");
    expect(coach.isAutoStep()).toBe(true);
    expect(coach.snapshot()).toMatchObject({ stepIndex: 0, targetNotes: [], autoNotes: [60] });
    const hit = coach.advanceAuto();
    expect(hit).toMatchObject({ stepIndex: 1, stepMisses: 0, completed: false });
    expect(hit.recheck).toEqual({ position: 1, total: 3, fixed: 1, done: false });
    expect(coach.isAutoStep()).toBe(false);
    expect(coach.advanceAuto().stepIndex).toBe(1);

    right(coach); // step 1 played, advance to 3 which is auto
    expect(coach.snapshot().stepIndex).toBe(3);
    expect(coach.isAutoStep()).toBe(true);
    const end = coach.advanceAuto();
    expect(end).toMatchObject({ completed: true, feedbackKind: "done", feedback: "Recheck done: 3 of 3 right first time." });
    expect(end.recheck).toEqual({ position: 3, total: 3, fixed: 3, done: true });
  });
});
