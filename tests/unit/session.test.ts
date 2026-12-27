import { describe, expect, it } from "vitest";
import type { AttackToken } from "../../contracts/engine";
import { COURSE_LESSONS } from "../../src/learn/course";
import { PracticeCoach } from "../../src/learn/coach";
import {
  adviceFor,
  expectedNotes,
  LookaheadPlayer,
  parseProgress,
  passageSeconds,
  planNotes,
  recordResult,
  starsFor,
  TimingJudge,
  waitStars,
  type NoteTarget,
} from "../../src/learn/session";

const twoHands = COURSE_LESSONS.find((l) => l.id === "step-16-two-hands")!;
const scope = { start: 0, end: twoHands.steps.length };

describe("hand choice", () => {
  it("lets the learner play one hand while the app plays the other", () => {
    const coach = new PracticeCoach(twoHands);
    const right = coach.setHand("right");
    expect(right.targetNotes).toEqual([60]);
    expect(right.autoNotes).toEqual([48, 52, 55]);
    expect(coach.onNotePlayed(48).advanced).toBe(false);
    expect(coach.onNotePlayed(60).advanced).toBe(true);
    const left = coach.setHand("left");
    expect(coach.isAutoStep()).toBe(true);
    expect(left.targetNotes).toEqual([]);
    expect(coach.onNotePlayed(60).advanced).toBe(false);
    expect(coach.advanceAuto().stepIndex).toBe(2);
    expect(coach.setHand("both").targetNotes.length).toBeGreaterThan(0);
    expect(coach.advanceAuto().stepIndex).toBe(2);
  });
});

describe("passage plans", () => {
  it("plans the whole passage for listening and only the other hand as accompaniment", () => {
    const all = planNotes(twoHands, scope, { hand: "both", include: "all", speed: 1 });
    const accompaniment = planNotes(twoHands, scope, { hand: "right", include: "accompaniment", speed: 0.5 });
    expect(all.length).toBe(twoHands.steps.reduce((s, st) => s + st.notes.length, 0));
    expect(accompaniment.every((n) => n.midi < 60)).toBe(true);
    const beat = 60 / twoHands.bpm;
    expect(accompaniment[0]!.on).toBe(0);
    expect(all.find((n) => n.stepIndex === 1)!.on).toBeCloseTo(beat, 6);
    expect(planNotes(twoHands, scope, { hand: "right", include: "all", speed: 0.5 }).find((n) => n.stepIndex === 1)!.on).toBeCloseTo(beat * 2, 6);
    const expected = expectedNotes(twoHands, scope, "right", 1);
    expect(expected.every((e) => e.midi >= 60)).toBe(true);
    expect(passageSeconds(twoHands, scope, 1)).toBeGreaterThan(expected.at(-1)!.t);
    expect(passageSeconds(twoHands, { start: 3, end: 3 }, 1)).toBe(0);
  });
});

describe("audio-clock lookahead player", () => {
  it("schedules notes just ahead on the audio clock and silences unstarted ones when stopped", () => {
    const log: string[] = [];
    const target: NoteTarget = {
      noteOn: (t: AttackToken, _v: number, when?: number) => log.push(`on ${t.note} ${when!.toFixed(3)}`),
      noteOff: (t: AttackToken, when?: number) => log.push(`off ${t.note} ${when!.toFixed(3)}`),
      cancelNote: (t: AttackToken, when?: number) => log.push(`cancel ${t.note} ${when!.toFixed(3)}`),
    };
    const player = new LookaheadPlayer(target, 0.25);
    player.start([
      { id: "a", midi: 60, velocity: 80, on: 0, off: 0.4, stepIndex: 0 },
      { id: "b", midi: 62, velocity: 80, on: 0.5, off: 0.9, stepIndex: 1 },
      { id: "c", midi: 64, velocity: 80, on: 2, off: 2.5, stepIndex: 2 },
    ], 10);
    expect(player.pump(10)).toBe(1);
    expect(log).toEqual(["on 60 10.000", "off 60 10.400"]);
    expect(player.pump(10.3)).toBe(1);
    expect(log.slice(2)).toEqual(["on 62 10.500", "off 62 10.900"]);
    expect(player.stepAt(10.6)).toBe(1);
    expect(player.stepAt(9)).toBeNull();
    player.stop(10.45);
    expect(log.slice(4)).toEqual(["cancel 62 10.450"]);
    expect(player.pump(20)).toBe(0);
    expect(player.finished(20)).toBe(true);
    player.start([{ id: "d", midi: 65, velocity: 80, on: 0, off: 1, stepIndex: 0 }], 30);
    player.pump(30);
    player.stop(30.5);
    expect(log.at(-1)).toBe("off 65 30.500");
    expect(player.finished(30.6)).toBe(false);
  });
});

describe("timing judge, stars and advice", () => {
  const expected = [
    { midi: 60, t: 0, stepIndex: 0 },
    { midi: 62, t: 1, stepIndex: 1 },
    { midi: 64, t: 2, stepIndex: 2 },
    { midi: 65, t: 3, stepIndex: 3 },
  ];

  it("grades perfect, good, early, late, wrong and missed notes", () => {
    const judge = new TimingJudge(expected);
    expect(judge.onPlayed(60, 0.03)).toBe("perfect");
    expect(judge.onPlayed(62, 1.12)).toBe("good");
    expect(judge.onPlayed(64, 1.75)).toBe("early");
    expect(judge.onPlayed(70, 2.5)).toBe("wrong");
    const r = judge.finish();
    expect(r).toMatchObject({ total: 4, perfect: 1, good: 1, early: 1, late: 0, missed: 1, extra: 1 });
    expect(r.score).toBeCloseTo((1 + 0.6) / 4 - 0.25 / 4, 9);
    const late = new TimingJudge([{ midi: 60, t: 0, stepIndex: 0 }]);
    expect(late.onPlayed(60, 0.2)).toBe("late");
    expect(late.onPlayed(60, 0.25)).toBe("wrong");
  });

  it("turns scores into stars and gives one concrete tip", () => {
    expect([starsFor(0.95), starsFor(0.8), starsFor(0.55), starsFor(0.2)]).toEqual([3, 2, 1, 0]);
    expect([waitStars(100), waitStars(85), waitStars(65), waitStars(40)]).toEqual([3, 2, 1, 0]);
    const perfect = new TimingJudge(expected);
    expected.forEach((e) => perfect.onPlayed(e.midi, e.t));
    expect(adviceFor(perfect.finish(), 1)).toMatch(/next part/);
    expect(adviceFor(perfect.finish(), 0.75)).toMatch(/faster/);
    expect(adviceFor(new TimingJudge(expected).finish(), 1)).toMatch(/Waiting mode/);
    expect(adviceFor(new TimingJudge([]).finish(), 1)).toMatch(/Nothing to play/);
    const late = new TimingJudge(expected);
    expected.forEach((e) => late.onPlayed(e.midi, e.t + 0.12));
    expect(adviceFor(late.finish(), 1)).toMatch(/late/);
    const rushed = new TimingJudge(expected);
    expected.forEach((e) => rushed.onPlayed(e.midi, e.t - 0.12));
    expect(adviceFor(rushed.finish(), 1)).toMatch(/rushing/);
    const mashed = new TimingJudge(expected);
    expected.forEach((e) => { mashed.onPlayed(e.midi, e.t); mashed.onPlayed(e.midi + 1, e.t); });
    expect(adviceFor(mashed.finish(), 1)).toMatch(/wrong keys/);
    const fine = new TimingJudge(expected);
    expected.forEach((e, i) => fine.onPlayed(e.midi, e.t + (i % 2 ? 0.09 : 0.02)));
    expect(adviceFor(fine.finish(), 1)).toMatch(/75%/);
    expect(adviceFor(fine.finish(), 0.75)).toMatch(/Slow down to 50%/);
    expect(adviceFor(fine.finish(), 0.5)).toMatch(/Slow down to 25%/);
    expect(adviceFor(fine.finish(), 0.25)).toMatch(/feels easy/);
  });
});

describe("progress", () => {
  it("keeps the best result per lesson and survives malformed storage", () => {
    let p = recordResult({}, "step-1-middle-c", "wait", 2, 0.8, 1);
    p = recordResult(p, "step-1-middle-c", "timing", 3, 0.95, 2);
    p = recordResult(p, "step-1-middle-c", "wait", 1, 0.4, 3);
    expect(p["step-1-middle-c"]).toEqual({ stars: 3, bestScore: 0.95, modes: ["wait", "timing"], updated: 3 });
    expect(parseProgress(JSON.stringify(p))).toEqual(p);
    expect(parseProgress(null)).toEqual({});
    expect(parseProgress("{nope")).toEqual({});
    expect(parseProgress("[1,2]")).toEqual({});
    expect(parseProgress(JSON.stringify({ a: { stars: 9, modes: ["wait", "hack"], bestScore: 7 }, b: 4, c: { stars: "x", modes: [] } })))
      .toEqual({ a: { stars: 3, bestScore: 1, modes: ["wait"], updated: 0 } });
  });
});
