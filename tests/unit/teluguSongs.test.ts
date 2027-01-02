import { describe, expect, it } from "vitest";
import { COURSE, LIBRARY, LIBRARY_LESSONS, fingeringProblems } from "../../src/learn/course";
import { PracticeCoach } from "../../src/learn/coach";
import { sargamName } from "../../src/music/pitch";

const song = (id: string) => LIBRARY_LESSONS.find((l) => l.id === id)!;
/** The written swaras of a song: ' for the upper octave, _ for the lower, one letter per note struck. */
const swaras = (id: string, act: number) => {
  const p = song(id);
  const a = p.acts[act]!;
  return p.steps.slice(a.stepStart, a.stepEnd).map((s) => sargamName(s.notes[0]!)[0]!.toUpperCase() + (s.notes[0]! >= 72 ? "'" : s.notes[0]! < 60 ? "_" : "")).join(" ");
};

describe("Telugu and Carnatic songs", () => {
  it("sit right after the first steps, credited, playable and completable", () => {
    expect(LIBRARY.map((u) => u.id)).toEqual(["unit-1", "telugu", "unit-2", "unit-3", "unit-4"]);
    expect(LIBRARY.filter((u) => u.id !== "telugu")).toEqual(COURSE);
    expect(new Set(LIBRARY_LESSONS.map((l) => l.id)).size).toBe(LIBRARY_LESSONS.length);
    for (const lesson of LIBRARY[1]!.lessons) {
      expect(lesson.credit, lesson.id).toMatch(/public domain|Traditional/i);
      expect(fingeringProblems(lesson), lesson.id).toEqual([]);
      const coach = new PracticeCoach(lesson);
      for (const step of lesson.steps) for (const midi of step.notes) coach.onNotePlayed(midi);
      expect(coach.snapshot().completed, lesson.id).toBe(true);
    }
  });

  it("match the published swara notation", () => {
    expect(swaras("telugu-vara-veena", 0)).toBe("G G P P D P S' S' R' S' D D P D P G G R");
    expect(swaras("telugu-vara-veena", 4)).toBe("S G G G G R P G R S R S G R S");
    expect(swaras("telugu-lambodara", 0)).toBe("M P D S' S' R' R' S' D P M P R M P D M P D P M G R S");
    expect(swaras("telugu-rara-venu", 0)).toBe("S R G P D S' N D P D P M G R S R S N_ D_ S");
    expect(swaras("telugu-rara-venu", 1)).toBe("S R G P M G P D R' S' N D P M G R");
  });

  it("keep the raga: Mohanam has five notes, Malahari uses small re and dha", () => {
    const used = (id: string) => [...new Set(song(id).steps.flatMap((s) => s.notes.map((n) => n % 12)))].sort((a, b) => a - b);
    expect(used("telugu-vara-veena")).toEqual([0, 2, 4, 7, 9]);
    expect(used("telugu-lambodara")).toEqual([0, 1, 4, 5, 7, 8]);
    expect(used("telugu-rara-venu")).toEqual([0, 2, 4, 5, 7, 9, 11]);
  });

  it("fill whole talas: 6 beats in rupaka, 8 in adi", () => {
    const beats = (id: string, act: number) => {
      const p = song(id);
      const a = p.acts[act]!;
      return Math.round(p.steps.slice(a.stepStart, a.stepEnd).reduce((n, s) => n + s.durationMs, 0) / (60_000 / p.bpm));
    };
    expect([0, 1, 2, 3].map((i) => beats("telugu-vara-veena", i) % 12)).toEqual([0, 0, 0, 0]);
    expect([0, 1, 2, 3].map((i) => beats("telugu-rara-venu", i))).toEqual([16, 16, 16, 16]);
  });
});
