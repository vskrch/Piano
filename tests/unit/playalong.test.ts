import { describe, expect, it } from "vitest";
import { foldOctave, PracticeCoach } from "../../src/learn/coach";
import type { FingerCue, PracticeProgram, PracticeStep } from "../../src/learn/lessons";
import { clampSpeed, MAX_SPEED, MIN_SPEED, nudgeSpeed, SPEED_PRESETS, stepAtTime, TimingJudge } from "../../src/learn/session";
import type { HeardEvent } from "../../src/listen/detector";
import { foldHeard, judge } from "../../src/listen/judge";
import { noteName } from "../../src/music/pitch";

/** Eight single-note steps 500 ms apart in two acts (0-3, 4-7): C D E F G A B C. */
const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];
function scaleProgram(): PracticeProgram {
  const steps: PracticeStep[] = SCALE.map((midi, index) => {
    const cue: FingerCue = { midi, note: noteName(midi), finger: 3, hand: "RH" };
    return { index, actIndex: index < 4 ? 0 : 1, notes: [midi], cues: [cue], label: cue.note, startMs: index * 500, durationMs: 500, velocity: 86 };
  });
  const acts = [0, 4].map((stepStart, index) => ({
    index,
    title: `Act ${index}`,
    summary: "",
    startMs: stepStart * 500,
    endMs: (stepStart + 4) * 500,
    stepStart,
    stepEnd: stepStart + 4,
    chords: [],
    difficulty: "Easy" as const,
  }));
  return { id: "scale", title: "Scale", subtitle: "", source: "lesson", level: "Beginner", bpm: 120, keySignature: "C", suggestedStartMidi: 60, handTip: "", acts, steps };
}

const playCurrent = (coach: PracticeCoach) => coach.onNotePlayed(coach.currentStep()!.notes[0]!);

describe("custom step range", () => {
  it("practises only the chosen steps and finishes at the range end", () => {
    const coach = new PracticeCoach(scaleProgram());
    const snap = coach.setRange(2, 5);
    expect(snap).toMatchObject({ range: { start: 2, end: 5 }, activeActIndex: null, stepIndex: 2, stepInAct: 0, totalInScope: 3, targetNotes: [64] });
    expect(coach.scopeBounds()).toEqual({ start: 2, end: 5 });
    playCurrent(coach);
    playCurrent(coach);
    const last = playCurrent(coach).snapshot;
    expect(last).toMatchObject({ completed: true, range: { start: 2, end: 5 } });
  });

  it("loops inside the range when looping is on, keeping the loop setting", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setLoopAct(true);
    coach.setRange(1, 3);
    playCurrent(coach);
    const wrapped = playCurrent(coach).snapshot;
    expect(wrapped).toMatchObject({ stepIndex: 1, completed: false, loopAct: true });
  });

  it("clears the range for a non-finite start or end instead of corrupting the step", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(2, 5);
    for (const [a, b] of [[Number.NaN, 3], [1, Number.NaN], [Number.POSITIVE_INFINITY, 4], [0, Number.POSITIVE_INFINITY]] as const) {
      coach.setRange(2, 5);
      const snap = coach.setRange(a, b);
      expect(snap.range).toBeNull();
      expect(Number.isFinite(snap.stepIndex)).toBe(true);
      expect(snap.stepIndex).toBe(0);
    }
  });

  it("finishing a range awards no whole-lesson run (range is set, no act)", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(1, 3);
    playCurrent(coach);
    const done = playCurrent(coach).snapshot;
    expect(done).toMatchObject({ completed: true, activeActIndex: null });
    expect(done.range).not.toBeNull();
  });

  it("restarts the run at the range start and drops an active act", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.selectAct(1);
    playCurrent(coach);
    const snap = coach.setRange(1, 3);
    expect(snap).toMatchObject({ activeActIndex: null, stepIndex: 1, hits: 0 });
  });

  it("clamps to the piece and clears the range when it is empty", () => {
    const coach = new PracticeCoach(scaleProgram());
    expect(coach.setRange(-4, 99).range).toEqual({ start: 0, end: 8 });
    expect(coach.setRange(3, 3).range).toBeNull();
    expect(coach.setRange(9, 12).range).toBeNull();
    expect(coach.setRange(5, 2).range).toBeNull();
    expect(coach.scopeBounds()).toEqual({ start: 0, end: 8 });
  });

  it("an empty range leaves the selected act alone", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.selectAct(1);
    playCurrent(coach);
    const snap = coach.setRange(3, 3);
    expect(snap).toMatchObject({ range: null, activeActIndex: 1, hits: 1 });
  });

  it("clearRange goes back to the whole piece from the start", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(4, 6);
    const snap = coach.clearRange();
    expect(snap).toMatchObject({ range: null, stepIndex: 0, totalInScope: 8 });
    expect(coach.clearRange().stepIndex).toBe(0);
  });

  it("clearRange with no range keeps the run going", () => {
    const coach = new PracticeCoach(scaleProgram());
    playCurrent(coach);
    expect(coach.clearRange()).toMatchObject({ stepIndex: 1, hits: 1 });
  });

  it("selecting an act or a program clears the range", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(2, 4);
    expect(coach.selectAct(1)).toMatchObject({ range: null, activeActIndex: 1, stepIndex: 4 });
    coach.setRange(2, 4);
    expect(coach.selectAct(null).range).toBeNull();
    coach.setRange(2, 4);
    expect(coach.setProgram(scaleProgram()).range).toBeNull();
    expect(coach.scopeBounds()).toEqual({ start: 0, end: 8 });
  });

  it("jumping outside the range leaves it; jumping inside keeps it", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(2, 5);
    expect(coach.jumpToStep(3)).toMatchObject({ range: { start: 2, end: 5 }, stepIndex: 3 });
    expect(coach.jumpToStep(6)).toMatchObject({ range: null, stepIndex: 6, activeActIndex: null, totalInScope: 8 });
  });

  it("jumping out of an act still moves to that step's act", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.selectAct(0);
    expect(coach.jumpToStep(5)).toMatchObject({ activeActIndex: 1, stepIndex: 5 });
  });

  it("steps back and forward without scoring, never leaving the range or act", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(2, 5);
    expect(coach.stepBy(1)).toMatchObject({ stepIndex: 3, hits: 0, misses: 0 });
    expect(coach.stepBy(5).stepIndex).toBe(4);
    expect(coach.stepBy(-9)).toMatchObject({ stepIndex: 2, range: { start: 2, end: 5 } });
    coach.selectAct(1);
    expect(coach.stepBy(-3).stepIndex).toBe(4);
    expect(coach.stepBy(9)).toMatchObject({ stepIndex: 7, activeActIndex: 1 });
  });

  it("steps back out of a finished run and ignores an empty scope", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(0, 2);
    playCurrent(coach);
    expect(playCurrent(coach).snapshot.completed).toBe(true);
    expect(coach.stepBy(-1)).toMatchObject({ completed: false, stepIndex: 1 });
    const empty = new PracticeCoach({ ...scaleProgram(), steps: [], acts: [] });
    expect(empty.stepBy(1).stepIndex).toBe(0);
  });

  it("does not clear a partial match when stepping past a scope edge", () => {
    const p = scaleProgram();
    const step = p.steps[0]!;
    p.steps[0] = { ...step, notes: [60, 64], cues: [...step.cues, { midi: 64, note: "E4", finger: 3, hand: "RH" }], label: "C4 + E4" };
    const coach = new PracticeCoach(p);
    coach.setRange(0, 2);
    coach.onNotePlayed(60);
    expect(coach.stepBy(-1).matchedNotes).toEqual([60]);
  });

  it("marks a range or jump as not a whole run and drops range-owned looping", () => {
    const coach = new PracticeCoach(scaleProgram());
    expect(coach.snapshot().wholeRun).toBe(true);
    coach.setRange(2, 5);
    expect(coach.snapshot().wholeRun).toBe(false);
    coach.setLoopAct(true);
    expect(coach.jumpToStep(5)).toMatchObject({ range: null, wholeRun: false, loopAct: false });
    expect(coach.jumpToStep(2).wholeRun).toBe(false);
    coach.setRange(1, 3);
    expect(coach.clearRange()).toMatchObject({ range: null, wholeRun: true });
    coach.setRange(1, 3);
    coach.setLoopAct(true);
    expect(coach.selectAct(1)).toMatchObject({ wholeRun: false, loopAct: false });
    expect(coach.selectAct(null)).toMatchObject({ wholeRun: true });
  });

  it("jumping exactly to the exclusive range end clears the range and leaves the step playable", () => {
    const coach = new PracticeCoach(scaleProgram());
    coach.setRange(2, 5);
    expect(coach.jumpToStep(5)).toMatchObject({ range: null, stepIndex: 5, wholeRun: false });
    expect(coach.snapshot().targetNotes).toEqual([69]);
  });
});

describe("any-octave matching", () => {
  it("folds a key to the nearest pending note of its pitch class", () => {
    expect(foldOctave(60, [60, 64])).toBe(60);
    expect(foldOctave(48, [60, 64])).toBe(60);
    expect(foldOctave(76, [60, 64])).toBe(64);
    expect(foldOctave(61, [60, 64])).toBe(61);
    expect(foldOctave(61, [])).toBe(61);
    expect(foldOctave(60, [48, 72])).toBe(48);
    expect(foldOctave(60, [72, 48])).toBe(48);
    expect(foldOctave(52, [40, 76, 64])).toBe(40);
  });

  it("lets a folded key complete a step in the coach", () => {
    const coach = new PracticeCoach(scaleProgram());
    const key = foldOctave(48, coach.snapshot().targetNotes);
    expect(coach.onNotePlayed(key).advanced).toBe(true);
  });
});

const heard = (notes: number[], over: Partial<HeardEvent> = {}): HeardEvent => ({
  onsetTime: 1,
  analysisTime: 1.1,
  notes,
  salience: new Map(notes.map((n) => [n, 0.9])),
  levelDb: -30,
  ...over,
});

describe("foldHeard", () => {
  it("passes a chord played an octave off and still calls a wrong pitch class", () => {
    const expected = [60, 64, 67];
    expect(judge(heard([48, 76, 79]), expected).kind).toBe("wrong");
    expect(judge(foldHeard(heard([48, 76, 79]), expected), expected).kind).toBe("pass");
    const wrong = judge(foldHeard(heard([48, 64, 78]), expected), expected);
    expect(wrong).toMatchObject({ kind: "partial", wrongNote: 78 });
  });

  it("keys salience, cents and unsure to the expected note, merging by the strongest source", () => {
    const event = heard([48, 60, 72, 66], {
      salience: new Map([[48, 0.6], [60, 0.4], [72, 0.8], [66, 0.9]]),
      cents: new Map([[48, 5], [60, -3], [72, 9], [66, 1]]),
      unsure: [48, 72, 66],
    });
    const out = foldHeard(event, [60]);
    expect(out.notes).toEqual([60, 66]);
    expect([...out.salience]).toEqual([[60, 0.8], [66, 0.9]]);
    expect([...out.cents!]).toEqual([[60, 9], [66, 1]]);
    expect(out.unsure).toEqual([66]);
    expect(out.onsetTime).toBe(event.onsetTime);
    expect(event.notes).toEqual([48, 60, 72, 66]);
  });

  it("keeps a note unsure only when every source was", () => {
    expect(foldHeard(heard([48, 60], { unsure: [48] }), [60]).unsure).toEqual([]);
    expect(foldHeard(heard([48, 72], { unsure: [48, 72] }), [60]).unsure).toEqual([60]);
  });

  it("leaves optional fields absent when the event had none", () => {
    const out = foldHeard(heard([48]), [60]);
    expect(out.notes).toEqual([60]);
    expect(out.cents).toBeUndefined();
    expect(out.unsure).toBeUndefined();
  });

  it("treats a missing salience as silent", () => {
    const out = foldHeard(heard([48], { salience: new Map() }), [60]);
    expect(out.salience.get(60)).toBe(0);
  });

  it("folds onto pending targets first, not an already-matched octave", () => {
    const out = foldHeard(heard([48]), [60, 72], [60]);
    expect(out.notes).toEqual([72]);
    expect(judge(out, [60, 72], [60]).kind).toBe("pass");
    // a matched note with no pending octave stays neutral
    expect(foldHeard(heard([60]), [60, 64], [60]).notes).toEqual([60]);
  });
});

describe("TimingJudge any octave", () => {
  const expected = [
    { midi: 60, t: 1, stepIndex: 0 },
    { midi: 64, t: 2, stepIndex: 1 },
  ];

  it("is exact-pitch only by default", () => {
    const j = new TimingJudge(expected);
    expect(j.onPlayed(48, 1)).toBe("wrong");
    expect(j.finish()).toMatchObject({ extra: 1, missed: 2 });
  });

  it("matches the same pitch class in any octave when on, nearest in time", () => {
    const j = new TimingJudge(expected, { anyOctave: true });
    expect(j.onPlayed(48, 1.02)).toBe("perfect");
    expect(j.onPlayed(76, 2.2)).toBe("late");
    expect(j.finish()).toMatchObject({ perfect: 1, late: 1, extra: 0, missed: 0 });
  });

  it("still refuses another pitch class and notes outside the window", () => {
    const j = new TimingJudge(expected, { anyOctave: true });
    expect(j.onPlayed(62, 1)).toBe("wrong");
    expect(j.onPlayed(48, 1.5)).toBe("wrong");
  });

  it("takes a per-note override of the constructor setting", () => {
    const j = new TimingJudge(expected);
    expect(j.onPlayed(48, 1, true)).toBe("perfect");
    const off = new TimingJudge(expected, { anyOctave: true });
    expect(off.onPlayed(48, 1, false)).toBe("wrong");
  });

  it("picks the nearest expected note when octave windows overlap", () => {
    const j = new TimingJudge([{ midi: 60, t: 1, stepIndex: 0 }, { midi: 72, t: 1.2, stepIndex: 1 }], { anyOctave: true });
    expect(j.onPlayed(48, 1.18)).toBe("perfect");
    expect(j.onPlayed(48, 1.0)).toBe("perfect");
    expect(j.finish()).toMatchObject({ perfect: 2, missed: 0, extra: 0 });
  });
});

describe("stepAtTime", () => {
  const program = scaleProgram();
  const all = { start: 0, end: 8 };

  it("returns the last step due by now at the given speed", () => {
    expect(stepAtTime(program, all, 1, 0)).toBe(0);
    expect(stepAtTime(program, all, 1, 0.46)).toBe(0);
    expect(stepAtTime(program, all, 1, 0.5)).toBe(1);
    expect(stepAtTime(program, all, 1, 1.7)).toBe(3);
    expect(stepAtTime(program, all, 0.5, 1.7)).toBe(1);
    expect(stepAtTime(program, all, 1.5, 1.7)).toBe(5);
    expect(stepAtTime(program, all, 1, 99)).toBe(7);
  });

  it("flips a step 30 ms early and measures from the scope start", () => {
    expect(stepAtTime(program, all, 1, 0.469)).toBe(0);
    expect(stepAtTime(program, all, 1, 0.471)).toBe(1);
    const act = { start: 4, end: 8 };
    expect(stepAtTime(program, act, 1, 0)).toBe(4);
    expect(stepAtTime(program, act, 1, 1.0)).toBe(6);
  });

  it("treats a non-finite speed as 100% instead of jumping to the last step", () => {
    expect(stepAtTime(program, all, Number.NaN, -1)).toBe(0);
    expect(stepAtTime(program, all, Number.NaN, 1.7)).toBe(3);
  });

  it("stays on the scope start during a count-in or for an empty scope", () => {
    expect(stepAtTime(program, all, 1, -2)).toBe(0);
    expect(stepAtTime(program, { start: 4, end: 8 }, 1, -2)).toBe(4);
    expect(stepAtTime(program, { start: 3, end: 3 }, 1, 5)).toBe(3);
  });
});

describe("speed helpers", () => {
  it("offers the three presets and a 25% to 150% range", () => {
    expect(SPEED_PRESETS).toEqual([0.5, 0.75, 1]);
    expect([MIN_SPEED, MAX_SPEED]).toEqual([0.25, 1.5]);
  });

  it("clamps and rounds to 5%", () => {
    expect(clampSpeed(0.1)).toBe(0.25);
    expect(clampSpeed(9)).toBe(1.5);
    expect(clampSpeed(0.62)).toBe(0.6);
    expect(clampSpeed(0.63)).toBe(0.65);
    expect(clampSpeed(Number.NaN)).toBe(1);
  });

  it("nudges one 5% step and stops at the ends", () => {
    expect(nudgeSpeed(0.75, 1)).toBe(0.8);
    expect(nudgeSpeed(0.75, -1)).toBe(0.7);
    expect(nudgeSpeed(1, 1)).toBe(1.05);
    expect(nudgeSpeed(0.25, -1)).toBe(0.25);
    expect(nudgeSpeed(1.5, 1)).toBe(1.5);
    expect(nudgeSpeed(0.62, 1)).toBe(0.65);
  });
});
