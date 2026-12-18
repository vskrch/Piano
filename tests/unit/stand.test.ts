import { describe, expect, it } from "vitest";
import { buildLesson, type PracticeProgram } from "../../src/learn/lessons";
import type { CoachSnapshot } from "../../src/learn/coach";
import { parseKey } from "../../src/music/key";
import { MIDI_MAX, MIDI_MIN } from "../../src/music/pitch";
import {
  cLabel, handName, heardText, keyChip, keyMapGeometry, keyMarks, nextSteps, nowIndex, nowNotes,
  pedalDelta, pedalStep, progressText, scopeLabel, stepSummary, stripWindow, tempoText, type KeyEventLike,
} from "../../src/ui/stand";

const lesson = (): PracticeProgram =>
  buildLesson({
    id: "t", title: "T", subtitle: "", level: "Beginner", bpm: 100, keySignature: "B♭ major", suggestedStartMidi: 60, handTip: "",
    acts: [
      { title: "Verse", summary: "", chords: [], difficulty: "Easy", steps: [
        { notes: [{ midi: 70, finger: 3, hand: "RH" }, { midi: 46, finger: 5, hand: "LH" }], beats: 1 },
        { notes: [{ midi: 72, finger: 4, hand: "RH" }], beats: 1 },
        { notes: [{ midi: 73, finger: 5, hand: "RH" }], beats: 1 },
      ] },
      { title: "Chorus", summary: "", chords: [], difficulty: "Easy", steps: [
        { notes: [{ midi: 60, finger: 1, hand: "RH" }], beats: 1 },
        { notes: [{ midi: 62, finger: 2, hand: "RH" }], beats: 1 },
      ] },
    ],
  });

const snap = (over: Partial<CoachSnapshot> & { range?: { start: number; end: number } | null } = {}) =>
  ({ stepIndex: 1, stepInAct: 1, totalInScope: 5, completed: false, activeActIndex: null, ...over }) as unknown as Parameters<typeof scopeLabel>[1];

describe("which step is NOW", () => {
  it("follows the sounding step, else the coach, else nothing once done", () => {
    expect(nowIndex(snap(), 4)).toBe(4);
    expect(nowIndex(snap({ stepIndex: 2 }), null)).toBe(2);
    expect(nowIndex(snap({ completed: true }), null)).toBeNull();
    expect(nowIndex(snap({ completed: true }), 3)).toBe(3);
  });
  it("lists the next steps inside the scope only", () => {
    const p = lesson();
    expect(nextSteps(p, { start: 0, end: 5 }, 0, 4).map((s) => s.index)).toEqual([1, 2, 3, 4]);
    expect(nextSteps(p, { start: 0, end: 3 }, 1, 4).map((s) => s.index)).toEqual([2]);
    expect(nextSteps(p, { start: 0, end: 3 }, 2, 4)).toEqual([]);
    expect(nextSteps(p, { start: 2, end: 5 }, 0, 2).map((s) => s.index)).toEqual([2, 3]);
    expect(nextSteps(p, { start: 0, end: 5 }, 0, -1)).toEqual([]);
  });
  it("windows the tune strip around the step, clamped to the scope", () => {
    expect(stripWindow({ start: 0, end: 200 }, 100, 30)).toEqual({ start: 70, end: 131 });
    expect(stripWindow({ start: 0, end: 200 }, 5, 30)).toEqual({ start: 0, end: 36 });
    expect(stripWindow({ start: 10, end: 20 }, 19, 30)).toEqual({ start: 10, end: 20 });
    expect(stripWindow({ start: 10, end: 20 }, 2, 3)).toEqual({ start: 10, end: 14 });
    expect(stripWindow({ start: 10, end: 20 }, 99, 3)).toEqual({ start: 16, end: 20 });
  });
});

describe("labels", () => {
  it("names the key with its signature", () => {
    expect(keyChip("B♭ major")).toBe("B♭ major · 2♭ (B♭ E♭)");
    expect(keyChip("Bb Major")).toBe("B♭ major · 2♭ (B♭ E♭)");
    expect(keyChip("C Major")).toBe("C major · no ♯ or ♭");
    expect(keyChip("D Major")).toBe("D major · 2♯ (F♯ C♯)");
    expect(keyChip("not a key")).toBe("not a key");
    expect(keyChip("C Major", 0)).toBe("Key unknown");
  });
  it("offers the alternative only when the guess is unsure", () => {
    expect(keyChip("B♭ major", 0.3, "G minor")).toBe("B♭ major · 2♭ (B♭ E♭) · or G minor");
    expect(keyChip("B♭ major", 0.8, "G minor")).toBe("B♭ major · 2♭ (B♭ E♭)");
    expect(keyChip("B♭ major", 0.3)).toBe("B♭ major · 2♭ (B♭ E♭)");
    expect(keyChip("B♭ major", undefined, "G minor")).toBe("B♭ major · 2♭ (B♭ E♭)");
  });
  it("labels the scope", () => {
    const p = lesson();
    expect(scopeLabel(p, snap())).toBe("Whole song");
    expect(scopeLabel(p, snap({ activeActIndex: 1 }))).toBe("Chorus");
    expect(scopeLabel(p, snap({ activeActIndex: 9 }))).toBe("Whole song");
    expect(scopeLabel(p, snap({ activeActIndex: 1, range: { start: 3, end: 9 } }))).toBe("Steps 4–9");
  });
  it("counts progress from the coach in Wait mode and from the sounding step otherwise", () => {
    const c = snap({ stepInAct: 2, totalInScope: 5 }) as CoachSnapshot;
    expect(progressText(c, { start: 3, end: 8 }, null)).toBe("Step 3 of 5");
    expect(progressText(snap({ stepInAct: 9, totalInScope: 5 }) as CoachSnapshot, { start: 0, end: 5 }, null)).toBe("Step 5 of 5");
    expect(progressText(c, { start: 3, end: 8 }, 5)).toBe("Step 3 of 5");
    expect(progressText(c, { start: 3, end: 8 }, 0)).toBe("Step 1 of 5");
    expect(progressText(c, { start: 3, end: 8 }, 99)).toBe("Step 5 of 5");
  });
  it("formats tempo and hand", () => {
    expect(tempoText(76.4, 0.75)).toBe("♩ 76 × 75%");
    expect(handName("right")).toBe("Right hand");
    expect(handName("left")).toBe("Left hand");
    expect(handName("both")).toBe("Both hands");
  });
});

describe("spelling steps for the key", () => {
  const key = parseKey("B♭ major");
  const p = lesson();
  it("spells with flats in a flat key and marks what the app plays", () => {
    const step = p.steps[0]!;
    const rh = nowNotes(step, "right", "wait", key);
    expect(rh.map((n) => n.name)).toEqual(["B♭2", "B♭4"]);
    expect(rh.map((n) => n.badge)).toEqual(["LH 5", "RH 3"]);
    expect(rh.map((n) => n.auto)).toEqual([true, false]);
    expect(nowNotes(step, "both", "wait", key).some((n) => n.auto)).toBe(false);
    expect(nowNotes(step, "right", "listen", key).some((n) => n.auto)).toBe(false);
  });
  it("summarises a step for the strip", () => {
    expect(stepSummary(p.steps[0]!, key)).toEqual({ names: "B♭2 B♭4", fingers: "L5 R3" });
    expect(stepSummary(p.steps[3]!, null)).toEqual({ names: "C4", fingers: "R1" });
  });
  it("reports what the mic heard", () => {
    expect(heardText([60, 63], key)).toBe("Heard: C4 E♭4");
    expect(heardText([], key)).toBeNull();
    expect(heardText(null, key)).toBeNull();
  });
});

describe("key map", () => {
  const geom = keyMapGeometry();
  it("covers the 61 keys with 36 equal white keys filling the width", () => {
    expect(geom).toHaveLength(61);
    expect(geom[0]!.midi).toBe(MIDI_MIN);
    expect(geom.at(-1)!.midi).toBe(MIDI_MAX);
    const whites = geom.filter((g) => !g.black);
    expect(whites).toHaveLength(36);
    expect(whites.every((g) => Math.abs(g.width - 100 / 36) < 1e-9)).toBe(true);
    const last = whites.at(-1)!;
    expect(last.left + last.width).toBeCloseTo(100, 9);
    expect(whites[1]!.left).toBeCloseTo(whites[0]!.width, 9);
  });
  it("centres each black key on the seam between its white neighbours and keeps it inside", () => {
    const cSharp = geom.find((g) => g.midi === 37)!;
    const c = geom.find((g) => g.midi === 36)!;
    const d = geom.find((g) => g.midi === 38)!;
    expect(cSharp.black).toBe(true);
    expect(cSharp.left + cSharp.width / 2).toBeCloseTo(d.left, 9);
    expect(cSharp.width).toBeLessThan(c.width);
    expect(geom.every((g) => g.left >= 0 && g.left + g.width <= 100 + 1e-9)).toBe(true);
  });
  it("labels the Cs", () => {
    expect(cLabel(36)).toBe("C2");
    expect(cLabel(60)).toBe("C4");
    expect(cLabel(96)).toBe("C7");
    expect(cLabel(61)).toBeNull();
  });
  it("marks fills, next outlines and heard keys", () => {
    const p = lesson();
    const marks = keyMarks(p.steps[0]!, p.steps[1], [72, 50], [46]);
    expect(marks.get(70)).toEqual({ fill: "RH", finger: 3, auto: false });
    expect(marks.get(46)).toEqual({ fill: "LH", finger: 5, auto: true });
    expect(marks.get(72)).toEqual({ next: true, heard: true });
    expect(marks.get(50)).toEqual({ heard: true });
    expect([...keyMarks(null, undefined, null, []).keys()]).toEqual([]);
  });
  it("merges fill, next and heard flags when a note repeats", () => {
    const p = lesson();
    const marks = keyMarks(p.steps[0]!, p.steps[0], [70], [70]);
    expect(marks.get(70)).toEqual({ fill: "RH", finger: 3, auto: true, next: true, heard: true });
  });
});

describe("page-turner pedals", () => {
  const ev = (over: Partial<KeyEventLike> = {}): KeyEventLike => ({ key: "ArrowRight", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, target: { tagName: "BODY" }, ...over });
  it("maps arrows and page keys", () => {
    expect(pedalDelta("ArrowRight")).toBe(1);
    expect(pedalDelta("ArrowDown")).toBe(1);
    expect(pedalDelta("PageDown")).toBe(1);
    expect(pedalDelta("ArrowLeft")).toBe(-1);
    expect(pedalDelta("ArrowUp")).toBe(-1);
    expect(pedalDelta("PageUp")).toBe(-1);
    expect(pedalDelta(" ")).toBeNull();
    expect(pedalDelta("Escape")).toBeNull();
  });
  it("steps unless a modifier is held or the learner is typing", () => {
    expect(pedalStep(ev())).toBe(1);
    expect(pedalStep(ev({ key: "PageUp", target: null }))).toBe(-1);
    expect(pedalStep(ev({ key: "x" }))).toBeNull();
    for (const mod of ["ctrlKey", "altKey", "metaKey", "shiftKey"] as const) expect(pedalStep(ev({ [mod]: true }))).toBeNull();
    for (const tagName of ["input", "TEXTAREA", "select"]) expect(pedalStep(ev({ target: { tagName } }))).toBeNull();
    expect(pedalStep(ev({ target: { tagName: "DIV", isContentEditable: true } }))).toBeNull();
    expect(pedalStep(ev({ target: { tagName: "BUTTON" } }))).toBe(1);
    expect(pedalStep(ev({ target: { tagName: "BUTTON", closest: (sel: string) => (sel === '[role="radiogroup"]' ? {} : null) } }))).toBeNull();
  });
});
