import { describe, expect, it } from "vitest";
import { sargamName, tonicPitchClass } from "../../src/music/pitch";

describe("sargam labels", () => {
  it("names keys from a movable Sa", () => {
    expect([60, 62, 64, 65, 67, 69, 71, 72].map((m) => sargamName(m))).toEqual(["Sa", "Re", "Ga", "Ma", "Pa", "Dha", "Ni", "Sa"]);
    expect([61, 63, 66, 68, 70].map((m) => sargamName(m))).toEqual(["re", "ga", "Ma'", "dha", "ni"]);
    expect(sargamName(62, tonicPitchClass("D Major"))).toBe("Sa");
    expect(sargamName(57, tonicPitchClass("A Minor"))).toBe("Sa");
    expect(tonicPitchClass("A# Minor")).toBe(10);
    expect(tonicPitchClass("Eb Major")).toBe(3);
    expect(tonicPitchClass("B♭ major")).toBe(10);
    expect(tonicPitchClass("Bb Major")).toBe(10);
    expect(tonicPitchClass("Cb")).toBe(11);
    expect(tonicPitchClass("Banana")).toBe(0);
    expect(tonicPitchClass("unknown")).toBe(0);
  });
});
import {
  DEFAULT_A4,
  frequencyHz,
  isBlackKey,
  noteName,
  playbackRate,
  soundingMidi,
} from "../../src/music/pitch";

describe("pitch", () => {
  it("A4 is 440 at default", () => {
    expect(frequencyHz(69)).toBe(DEFAULT_A4);
  });

  it("octave doubles frequency", () => {
    expect(frequencyHz(81) / frequencyHz(69)).toBeCloseTo(2, 10);
  });

  it("positive cents raise playback rate", () => {
    const base = playbackRate({ sounding: 69, root: 69, cents: 0 });
    const sharp = playbackRate({ sounding: 69, root: 69, cents: 10 });
    expect(sharp).toBeLessThan(base);
  });

  it("covers all 61 keys and transpose extrema without wrapping", () => {
    for (let n = 36; n <= 96; n++) {
      for (const t of [-12, 0, 12]) {
        for (const o of [-2, 0, 2]) {
          const s = soundingMidi(n, t, o);
          expect(s).toBe(n + t + 12 * o);
        }
      }
    }
  });

  it("C4 is 60 and names scientific pitch", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
  });

  it("counts 36 white and 25 black keys", () => {
    let w = 0;
    let b = 0;
    for (let n = 36; n <= 96; n++) (isBlackKey(n) ? b++ : w++);
    expect(w).toBe(36);
    expect(b).toBe(25);
  });
});
