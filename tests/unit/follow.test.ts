import { describe, expect, it } from "vitest";
import { centerScroll, fitsWindow, foldForCoach, followStart, loadAnyOctave, saveAnyOctave, upcomingNotes, windowAt } from "../../src/ui/follow";
import { thenLabels } from "../../src/ui/stepView";
import { clampTo61, isBlackKey, MIDI_MAX, MIDI_MIN } from "../../src/music/pitch";

/** The App.tsx Wait-mode window effect before it moved here, kept verbatim as the oracle. */
function legacyStart(prev: number, targets: number[], autos: number[], spanSemi: number): number | "overview" {
  const lowest = Math.min(...targets, ...autos);
  const minNote = isBlackKey(lowest) ? lowest - 1 : lowest;
  const maxNote = Math.max(...targets, ...autos);
  if (maxNote - minNote > spanSemi) return "overview";
  if (minNote >= prev && maxNote <= prev + spanSemi) return prev;
  const centered = Math.round((minNote + maxNote - spanSemi) / 2);
  const start = Math.max(MIDI_MIN, maxNote - spanSemi, Math.min(MIDI_MAX - spanSemi, minNote, centered));
  if (!isBlackKey(start)) return start;
  return start - 1 >= maxNote - spanSemi ? start - 1 : start + 1;
}

describe("followStart parity with the Wait-mode window", () => {
  const spans = [12, 24, 36];
  const cases: number[][] = [[60], [61], [60, 64, 67], [37], [95], [96], [48, 52, 55, 60], [70, 73], [36, 47], [59, 61, 72]];
  it("matches the legacy algorithm whenever the notes fit", () => {
    let compared = 0;
    for (const span of spans) {
      for (const notes of cases) {
        for (let prev = MIDI_MIN; prev <= MIDI_MAX - span; prev += 1) {
          const expected = legacyStart(prev, notes, [], span);
          if (expected === "overview") continue;
          expect(followStart(prev, notes, span), `prev ${prev} notes ${notes} span ${span}`).toBe(expected);
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
  });

  it("treats target and auto notes alike (priority order does not matter when all fit)", () => {
    expect(followStart(36, [60, 64], 24)).toBe(legacyStart(36, [60], [64], 24));
    expect(followStart(36, [64, 60], 24)).toBe(legacyStart(36, [60], [64], 24));
  });
});

describe("followStart", () => {
  it("keeps the window still while the notes stay inside it", () => {
    expect(followStart(48, [50, 55], 24)).toBe(48);
    expect(followStart(48, [48, 72], 24)).toBe(48);
    expect(followStart(48, [47], 24)).not.toBe(48);
    expect(followStart(48, [73], 24)).not.toBe(48);
  });

  it("returns the previous start for no notes", () => {
    expect(followStart(50, [], 24)).toBe(50);
  });

  it("follows the soonest notes when all of them are too wide for the window", () => {
    // 36..90 cannot fit 24 semitones; the first two fit, the third does not.
    expect(followStart(60, [36, 40, 90], 24)).toBe(legacyStart(60, [36, 40], [], 24));
    expect(followStart(36, [90, 80, 36], 24)).toBe(legacyStart(36, [90, 80], [], 24));
    // Soonest note first even when later ones would be nearer the old window.
    expect(followStart(60, [40, 64], 12)).toBe(legacyStart(60, [40], [], 12));
  });

  it("keeps the old window when even the soonest note does not fit", () => {
    expect(followStart(60, [70], 0)).toBe(60);
  });

  it("starts on a white key", () => {
    for (let note = MIDI_MIN; note <= MIDI_MAX; note += 1) {
      expect(isBlackKey(followStart(36, [note, note + 1 <= MIDI_MAX ? note + 1 : note], 12))).toBe(false);
    }
  });

  it("includes the white key below a black lowest note", () => {
    // A#4 (70) needs A4 (69) in view.
    expect(followStart(36, [70], 12)).toBeLessThanOrEqual(69);
    expect(fitsWindow([70, 81], 12)).toBe(true);
    expect(fitsWindow([70, 82], 12)).toBe(false);
  });

  it("stays inside the 61 keys at both ends", () => {
    for (const span of [12, 24, 36]) {
      expect(followStart(60, [MIDI_MIN], span)).toBe(MIDI_MIN);
      expect(followStart(36, [MIDI_MAX], span)).toBeGreaterThanOrEqual(MIDI_MAX - span);
      expect(followStart(36, [MIDI_MAX], span)).toBeLessThanOrEqual(MIDI_MAX);
    }
  });
});

describe("fitsWindow", () => {
  it("is true for no notes and for a span that fits, false past it", () => {
    expect(fitsWindow([], 12)).toBe(true);
    expect(fitsWindow([60, 72], 12)).toBe(true);
    expect(fitsWindow([60, 73], 12)).toBe(false);
    expect(fitsWindow([61, 73], 12)).toBe(false);
  });
});

describe("upcomingNotes", () => {
  const notes = [
    { midi: 67, on: 2, off: 3 },
    { midi: 60, on: 0, off: 1.5 },
    { midi: 64, on: 1, off: 2 },
    { midi: 60, on: 3.5, off: 4 },
  ];

  it("lists notes sounding now first, then those starting within the lookahead, in onset order", () => {
    expect(upcomingNotes(notes, 1.2, 1)).toEqual([60, 64, 67]);
    expect(upcomingNotes(notes, 1.2, 0.5)).toEqual([60, 64]);
    expect(upcomingNotes(notes, 0.5, 0.2)).toEqual([60]);
  });

  it("treats the lookahead end as included and the onset instant as already sounding", () => {
    expect(upcomingNotes(notes, 1, 1)).toEqual([60, 64, 67]);
    expect(upcomingNotes(notes, 0, 1)).toEqual([60, 64]);
    expect(upcomingNotes(notes, 0.9, 0.1)).toEqual([60, 64]);
  });

  it("drops notes that have ended and dedupes a repeated key", () => {
    expect(upcomingNotes(notes, 3, 1)).toEqual([60]);
    expect(upcomingNotes(notes, 3.2, 1)).toEqual([60]);
    expect(upcomingNotes(notes, 1.6, 2)).toEqual([64, 67, 60]);
    const repeated = [
      { midi: 60, on: 0.5, off: 0.6 },
      { midi: 60, on: 1, off: 1.1 },
      { midi: 64, on: 1, off: 1.1 },
      { midi: 67, on: 1, off: 1.1 },
    ];
    expect(upcomingNotes(repeated, 0, 1.2)).toEqual([60, 64, 67]);
  });

  it("is empty when nothing is near", () => {
    expect(upcomingNotes([], 1, 1)).toEqual([]);
    expect(upcomingNotes(notes, 10, 5)).toEqual([]);
  });
});

describe("windowAt", () => {
  const note = (midi: number, on: number, off = on + 0.5) => ({ midi, on, off });
  it("follows what sounds now and what comes within the lookahead", () => {
    const notes = [note(40, 0), note(84, 1), note(86, 9)];
    expect(windowAt(48, notes, 0.25, 2.5, 24)).toBe(followStart(48, [40, 84], 24));
    expect(windowAt(48, notes, 8.6, 2.5, 24)).toBe(followStart(48, [86], 24));
  });

  it("folds notes outside the 61 keys onto the keyboard before choosing the window", () => {
    const start = windowAt(36, [note(100, 0)], 0, 2.5, 12);
    expect(start).toBe(followStart(36, [clampTo61(100)], 12));
    expect(start).toBeLessThanOrEqual(MIDI_MAX - 12);
  });
});

describe("foldForCoach", () => {
  it("leaves the key alone when any-octave is off", () => {
    expect(foldForCoach(48, false, [60], [])).toBe(48);
  });
  it("folds onto a pending target, skipping notes already matched", () => {
    expect(foldForCoach(48, true, [60, 64], [])).toBe(60);
    expect(foldForCoach(48, true, [60, 64], [60])).toBe(48);
    expect(foldForCoach(52, true, [60, 64], [60])).toBe(64);
  });
});

describe("any-octave preference", () => {
  const store = new Map<string, string>();
  const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  it("defaults off and round-trips through storage", () => {
    expect(loadAnyOctave(fake)).toBe(false);
    saveAnyOctave(true, fake);
    expect(store.get("piano61.anyOctave")).toBe("1");
    expect(loadAnyOctave(fake)).toBe(true);
    saveAnyOctave(false, fake);
    expect(loadAnyOctave(fake)).toBe(false);
  });
  it("treats unavailable storage as off", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadAnyOctave(broken)).toBe(false);
    expect(() => saveAnyOctave(true, broken)).not.toThrow();
  });
  it("survives a throwing global localStorage getter when no store is passed", () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("denied"); } });
    try {
      expect(loadAnyOctave()).toBe(false);
      expect(() => saveAnyOctave(true)).not.toThrow();
    } finally {
      if (desc) Object.defineProperty(globalThis, "localStorage", desc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe("centerScroll", () => {
  it("centres a pill and never scrolls before the start", () => {
    expect(centerScroll(500, 100, 300)).toBe(400);
    expect(centerScroll(20, 100, 300)).toBe(0);
  });
});

describe("thenLabels", () => {
  const steps = ["C4", "D4", "E4", "F4", "G4"].map((label) => ({ label }));
  it("lists the next three labels, bounded by what is left in the scope", () => {
    expect(thenLabels(steps, 0, 4)).toEqual(["D4", "E4", "F4"]);
    expect(thenLabels(steps, 3, 1)).toEqual(["G4"]);
    expect(thenLabels(steps, 4, 0)).toEqual([]);
    expect(thenLabels(steps, 1, 2)).toEqual(["E4", "F4"]);
  });
});
