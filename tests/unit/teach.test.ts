import { describe, expect, it } from "vitest";
import { buildLesson } from "../../src/learn/lessons";
import { stickyLines } from "../../src/ui/sticky";
import { lightsOn, linesToLearn, nextTeach, passed, teachRange, whereIs, type TeachState } from "../../src/ui/teach";

const act = (title: string, midis: number[]) => ({ title, summary: "", chords: [], difficulty: "Easy" as const, steps: midis.map((midi) => ({ notes: [{ midi, finger: 1 as const, hand: "RH" as const }], beats: 1 })) });
const A = [60, 62, 64, 60];
const B = [67, 65, 64, 62];
const song = (...acts: number[][]) => buildLesson({ id: "t", title: "T", subtitle: "", level: "Beginner", bpm: 90, keySignature: "C major", suggestedStartMidi: 60, handTip: "", acts: acts.map((m, i) => act(`${i}`, m)) });

describe("what to teach", () => {
  it("teaches a returning line once, and one pass of a repeated line", () => {
    const p = song(A, A, B, A);
    const lines = stickyLines(p);
    expect(lines.map((l) => l.times)).toEqual([2, 1, 1]);
    const learn = linesToLearn(lines, p.steps);
    expect(learn.map(teachRange)).toEqual([{ start: 0, end: 4 }, { start: 8, end: 12 }]);
    expect(linesToLearn([], [])).toEqual([]);
  });
});

describe("the order of the lesson", () => {
  const run = (misses: number[], lineCount = 2) => {
    const seen: string[] = [];
    let s: TeachState | null = { at: 0, stage: "hear", tries: 0 };
    for (const m of misses) {
      s = nextTeach(s!, m, 4, lineCount);
      seen.push(s ? `${s.at}${s.stage}` : "end");
      if (!s) break;
    }
    return seen;
  };
  it("goes listen, with lights, alone, next line, whole tune, end", () => {
    expect(run([0, 0, 0, 0, 0, 0, 0])).toEqual(["0guided", "0solo", "1hear", "1guided", "1solo", "1whole", "end"]);
  });
  it("repeats a shaky try with the lights on, once, and never traps the learner", () => {
    expect(run([0, 5, 5])).toEqual(["0guided", "0guided", "0solo"]);
    // The worst case, every try shaky: the line is done again once, then the lesson goes on.
    expect(run([0, 5, 5, 5, 5, 5, 5], 1)).toEqual(["0guided", "0guided", "0solo", "0guided", "0guided", "0solo", "0whole"]);
  });
  it("forgives a slip", () => {
    expect([passed(1, 4), passed(2, 4), passed(2, 10), passed(3, 10)]).toEqual([true, false, true, false]);
  });
});

describe("help", () => {
  it("hides the lights only on the learner's own try, and brings them back after a slip or a long wait", () => {
    expect([lightsOn(null, 0, false), lightsOn("hear", 0, false), lightsOn("guided", 0, false)]).toEqual([true, true, true]);
    expect([lightsOn("solo", 0, false), lightsOn("whole", 0, false)]).toEqual([false, false]);
    expect([lightsOn("solo", 1, false), lightsOn("whole", 0, true)]).toEqual([true, true]);
  });
  it("says where a key is", () => {
    expect(whereIs(70, "B♭4", false)).toBe("the black key just left of B");
    expect(whereIs(66, "F♯4", true)).toBe("the black key just right of F");
    expect(whereIs(60, "C4", true)).toBe("middle C");
    expect(whereIs(64, "E4", true)).toBe("2 white keys right of middle C");
    expect(whereIs(59, "B3", true)).toBe("1 white key left of middle C");
    expect(whereIs(64, "E4", false)).toBeNull();
    expect(whereIs(120, "C9", true)).toBeNull();
  });
});
