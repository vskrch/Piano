import { describe, expect, it } from "vitest";
import { CORE_SKILLS, COURSE, COURSE_LESSONS, fingeringProblems, steps } from "../../src/learn/course";
import { BEGINNER_LESSONS } from "../../src/learn/lessons";
import { PracticeCoach } from "../../src/learn/coach";

describe("beginner course", () => {
  it("builds four units on top of the six starter lessons", () => {
    expect(COURSE.map((u) => u.id)).toEqual(["unit-1", "unit-2", "unit-3", "unit-4"]);
    expect(COURSE[0]!.lessons.map((l) => l.id)).toEqual(BEGINNER_LESSONS.map((l) => l.id));
    expect(COURSE_LESSONS.length).toBeGreaterThanOrEqual(18);
    expect(new Set(COURSE_LESSONS.map((l) => l.id)).size).toBe(COURSE_LESSONS.length);
    COURSE_LESSONS.forEach((lesson, i) => expect(lesson.title.startsWith(`Step ${i + 1} · `)).toBe(true));
  });

  it("keeps every lesson inside the 61 keys and playable by a real hand", () => {
    for (const lesson of COURSE_LESSONS) {
      expect(lesson.acts.length, lesson.id).toBeGreaterThanOrEqual(2);
      expect(lesson.steps.length, lesson.id).toBeGreaterThanOrEqual(8);
      for (const step of lesson.steps) {
        expect(step.cues.length).toBe(step.notes.length);
        for (const cue of step.cues) {
          expect(cue.midi).toBeGreaterThanOrEqual(36);
          expect(cue.midi).toBeLessThanOrEqual(96);
        }
      }
      expect(fingeringProblems(lesson), lesson.id).toEqual([]);
    }
  });

  it("covers every core skill and credits each song", () => {
    const taught = new Set(COURSE_LESSONS.flatMap((l) => l.skills ?? []));
    for (const skill of CORE_SKILLS) expect(taught.has(skill), skill).toBe(true);
    for (const lesson of COURSE_LESSONS.filter((l) => l.credit)) {
      expect(lesson.credit, lesson.id).toMatch(/public domain|Traditional/i);
    }
  });

  it("can be completed note by note in waiting mode", () => {
    for (const lesson of COURSE_LESSONS) {
      const coach = new PracticeCoach(lesson);
      for (const step of lesson.steps) for (const midi of step.notes) coach.onNotePlayed(midi);
      const snap = coach.snapshot();
      expect(snap.completed, lesson.id).toBe(true);
      expect(snap.accuracy).toBe(100);
    }
  });

  it("parses the lesson notation and rejects malformed notes", () => {
    const parsed = steps("C3/5L+Eb4/3:2@Cm F#4/4R", "RH", { 1: "Black key" });
    expect(parsed[0]).toMatchObject({ beats: 2, chord: "Cm" });
    expect(parsed[0]!.notes).toEqual([{ midi: 48, finger: 5, hand: "LH" }, { midi: 63, finger: 3, hand: "RH" }]);
    expect(parsed[1]).toMatchObject({ beats: 1, tip: "Black key", notes: [{ midi: 66, finger: 4, hand: "RH" }] });
    expect(() => steps("H4/1")).toThrow(/bad note/);
    expect(() => steps("C4/6")).toThrow(/bad note/);
  });

  it("flags unplayable fingerings", () => {
    const bad = { ...BEGINNER_LESSONS[0]!, id: "bad" };
    bad.steps = [
      { ...bad.steps[0]!, index: 0, notes: [60, 64], cues: [{ midi: 60, note: "C4", finger: 3, hand: "RH" }, { midi: 64, note: "E4", finger: 1, hand: "RH" }] },
      { ...bad.steps[0]!, index: 1, notes: [60, 76], cues: [{ midi: 60, note: "C4", finger: 1, hand: "RH" }, { midi: 76, note: "E5", finger: 1, hand: "RH" }] },
      { ...bad.steps[0]!, index: 2, notes: [36], cues: [{ midi: 36, note: "C2", finger: 1, hand: "RH" }] },
      { ...bad.steps[0]!, index: 3, notes: [60], cues: [{ midi: 60, note: "C4", finger: 1, hand: "RH" }] },
    ];
    const problems = fingeringProblems(bad).join("\n");
    expect(problems).toMatch(/out of order/);
    expect(problems).toMatch(/finger used twice/);
    expect(problems).toMatch(/span over an octave/);
    expect(problems).toMatch(/leap over an octave/);
  });
});
