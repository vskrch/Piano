import { describe, expect, it } from "vitest";
import { displayKey, estimateKey, keyName, keySignature, parseKey, scalePitchClasses, spellNote, type KeyMode } from "../../src/music/key";
import { detectKeySignature, makePracticeMap, withLeadKey, type DetectedTone } from "../../src/learn/transcribe";
import { noteName } from "../../src/music/pitch";
import { CORPUS } from "./keyCorpus";
import { estimateKeyV1, evaluate, pct, renderClean, type Accuracy } from "./keyEval";

describe("key naming", () => {
  it("names all 24 keys with conventional ASCII spelling", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(t => keyName(t, "major"))).toEqual([
      "C Major", "Db Major", "D Major", "Eb Major", "E Major", "F Major", "F# Major", "G Major", "Ab Major", "A Major", "Bb Major", "B Major"]);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(t => keyName(t, "minor"))).toEqual([
      "C Minor", "C# Minor", "D Minor", "Eb Minor", "E Minor", "F Minor", "F# Minor", "G Minor", "G# Minor", "A Minor", "Bb Minor", "B Minor"]);
  });

  it("parses sharp, flat, unicode and lower-case spellings, and nothing else", () => {
    expect(parseKey("A# Major")).toEqual({ tonic: 10, mode: "major" });
    expect(parseKey("Bb Major")).toEqual({ tonic: 10, mode: "major" });
    expect(parseKey("B♭ major")).toEqual({ tonic: 10, mode: "major" });
    expect(parseKey("f# minor")).toEqual({ tonic: 6, mode: "minor" });
    expect(parseKey("F♯ Minor")).toEqual({ tonic: 6, mode: "minor" });
    expect(parseKey("A Minor")).toEqual({ tonic: 9, mode: "minor" });
    expect(parseKey("Cb Major")).toEqual({ tonic: 11, mode: "major" });
    for (const bad of ["AB Major", "", "C", "H Major", "C Dorian", "C Major scale", "Raga Yaman", "C##  Major"]) expect(parseKey(bad)).toBeNull();
  });

  it("round-trips every key name through parseKey", () => {
    for (const mode of ["major", "minor"] as const) {
      for (let tonic = 0; tonic < 12; tonic++) expect(parseKey(keyName(tonic, mode))).toEqual({ tonic, mode });
    }
  });

  it("displays unicode accidentals with a lower-case mode, and leaves other text alone", () => {
    expect(displayKey("A# Major")).toBe("B♭ major");
    expect(displayKey("Bb Major")).toBe("B♭ major");
    expect(displayKey("f# minor")).toBe("F♯ minor");
    expect(displayKey("C Major")).toBe("C major");
    expect(displayKey("G# Minor")).toBe("G♯ minor");
    expect(displayKey("Sa Re Ga")).toBe("Sa Re Ga");
    expect(displayKey("")).toBe("");
  });
});

describe("key signature", () => {
  // Independent of the implementation: counts from the circle of fifths.
  const EXPECTED: Array<[number, KeyMode, number, number, string[], string]> = [
    [0, "major", 0, 0, [], "no ♯ or ♭"], [7, "major", 1, 0, ["F♯"], "1♯"], [2, "major", 2, 0, ["F♯", "C♯"], "2♯"],
    [9, "major", 3, 0, ["F♯", "C♯", "G♯"], "3♯"], [4, "major", 4, 0, ["F♯", "C♯", "G♯", "D♯"], "4♯"],
    [11, "major", 5, 0, ["F♯", "C♯", "G♯", "D♯", "A♯"], "5♯"], [6, "major", 6, 0, ["F♯", "C♯", "G♯", "D♯", "A♯", "E♯"], "6♯"],
    [5, "major", 0, 1, ["B♭"], "1♭"], [10, "major", 0, 2, ["B♭", "E♭"], "2♭"], [3, "major", 0, 3, ["B♭", "E♭", "A♭"], "3♭"],
    [8, "major", 0, 4, ["B♭", "E♭", "A♭", "D♭"], "4♭"], [1, "major", 0, 5, ["B♭", "E♭", "A♭", "D♭", "G♭"], "5♭"],
    [9, "minor", 0, 0, [], "no ♯ or ♭"], [4, "minor", 1, 0, ["F♯"], "1♯"], [11, "minor", 2, 0, ["F♯", "C♯"], "2♯"],
    [6, "minor", 3, 0, ["F♯", "C♯", "G♯"], "3♯"], [1, "minor", 4, 0, ["F♯", "C♯", "G♯", "D♯"], "4♯"],
    [8, "minor", 5, 0, ["F♯", "C♯", "G♯", "D♯", "A♯"], "5♯"], [2, "minor", 0, 1, ["B♭"], "1♭"], [7, "minor", 0, 2, ["B♭", "E♭"], "2♭"],
    [0, "minor", 0, 3, ["B♭", "E♭", "A♭"], "3♭"], [5, "minor", 0, 4, ["B♭", "E♭", "A♭", "D♭"], "4♭"],
    [10, "minor", 0, 5, ["B♭", "E♭", "A♭", "D♭", "G♭"], "5♭"], [3, "minor", 0, 6, ["B♭", "E♭", "A♭", "D♭", "G♭", "C♭"], "6♭"],
  ];

  it("gives the sharps, flats and label of all 24 keys", () => {
    expect(EXPECTED).toHaveLength(24);
    for (const [tonic, mode, sharps, flats, altered, label] of EXPECTED) {
      expect(keySignature(tonic, mode), keyName(tonic, mode)).toEqual({ sharps, flats, altered, label });
    }
  });
});

describe("note spelling", () => {
  it("uses flats in flat keys and sharps elsewhere, with octave numbers (C4 = 60)", () => {
    expect(spellNote(60)).toBe("C4");
    expect(spellNote(70)).toBe("A♯4");
    expect(spellNote(70, { tonic: 10, mode: "major" })).toBe("B♭4");
    expect(spellNote(70, { tonic: 7, mode: "major" })).toBe("A♯4");
    expect(spellNote(70, null)).toBe("A♯4");
    expect(spellNote(61, { tonic: 5, mode: "major" })).toBe("D♭4");
    expect(spellNote(61, { tonic: 2, mode: "minor" })).toBe("D♭4");
    expect(spellNote(63, { tonic: 0, mode: "minor" })).toBe("E♭4");
    expect(spellNote(61, { tonic: 0, mode: "major" })).toBe("C♯4");
    expect(spellNote(63, { tonic: 9, mode: "minor" })).toBe("D♯4");
    expect(spellNote(21)).toBe("A0");
    expect(spellNote(108)).toBe("C8");
    expect(spellNote(59)).toBe("B3");
  });

  it("flat keys are exactly F, Bb, Eb, Ab, Db majors and D, G, C, F, Bb, Eb minors", () => {
    const flat = (tonic: number, mode: KeyMode) => spellNote(63, { tonic, mode }) === "E♭4";
    const flatMajors = [5, 10, 3, 8, 1];
    const flatMinors = [2, 7, 0, 5, 10, 3];
    for (let t = 0; t < 12; t++) {
      expect(flat(t, "major"), `${keyName(t, "major")}`).toBe(flatMajors.includes(t));
      expect(flat(t, "minor"), `${keyName(t, "minor")}`).toBe(flatMinors.includes(t));
    }
  });

  it("spells scale notes with the key's letters, not chromatic enharmonics", () => {
    expect(spellNote(65, parseKey("F# Major")!)).toBe("E♯4");
    expect(spellNote(59, parseKey("Eb Minor")!)).toBe("C♭4");
    expect(spellNote(65, parseKey("C Major")!)).toBe("F4");
  });
});

describe("scales", () => {
  it("lists major and natural minor pitch classes from the tonic", () => {
    expect(scalePitchClasses(0, "major")).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(scalePitchClasses(10, "major")).toEqual([10, 0, 2, 3, 5, 7, 9]);
    expect(scalePitchClasses(9, "minor")).toEqual([9, 11, 0, 2, 4, 5, 7]);
    expect(scalePitchClasses(6, "minor")).toEqual([6, 8, 9, 11, 1, 2, 4]);
  });
});

const tone = (midi: number, startMs: number, durationMs: number, confidence = 0.9) => ({ midi, startMs, durationMs, confidence });

describe("estimateKey", () => {
  it("answers C Major with zero confidence for no notes", () => {
    expect(estimateKey([])).toEqual({ tonic: 0, mode: "major", name: "C Major", confidence: 0, runnerUp: null });
    expect(estimateKey([{ midi: 60, durationMs: 400, confidence: 0 }]).confidence).toBe(0);
  });

  it("is confident about an obvious tune and names a different runner-up", () => {
    const ode = CORPUS.find(t => t.title.startsWith("Ode"))!;
    const key = estimateKey(renderClean(ode, 0));
    expect(key).toMatchObject({ tonic: 0, mode: "major", name: "C Major" });
    expect(key.confidence).toBeGreaterThanOrEqual(0.5);
    expect(key.runnerUp).not.toBeNull();
    expect(key.runnerUp!.name).not.toBe(key.name);
  });

  it("is not confident about two notes", () => {
    const key = estimateKey([tone(60, 0, 500), tone(64, 500, 500)]);
    expect(key.confidence).toBeLessThan(0.3);
  });

  it("names flat keys with flats, so a Bb tune is not A#", () => {
    const bb = estimateKey(renderClean(CORPUS.find(t => t.title.startsWith("Ode"))!, 10));
    expect(bb.name).toBe("Bb Major");
  });

  it("lets the first, last and lowest notes settle a tune with an ambiguous pitch-class count", () => {
    // The same notes (A C D E G, a pentatonic set shared by A minor and C major) in two orders: one starts, ends and bottoms out on A, the other on C.
    const run = (midis: number[]) => estimateKey(midis.map((m, i) => tone(m, i * 500, 450)));
    expect(run([57, 60, 64, 62, 67, 64, 62, 60, 57]).name).toBe("A Minor");
    expect(run([48, 64, 62, 67, 69, 64, 62, 69, 60]).name).toBe("C Major");
  });

  it("weights the sung lead above a heavy accompaniment", () => {
    const greensleeves = renderClean(CORPUS.find(t => t.title === "Greensleeves")!, 0);
    // A long C-major drone under an A-minor tune: the mix alone says C major, the tune says A minor.
    const drone = [48, 52, 55].map(m => tone(m, 0, 6000, 0.9));
    const mix = [...greensleeves, ...drone];
    expect(estimateKey(mix).name).toBe("C Major");
    expect(estimateKey(mix, { lead: greensleeves }).name).toBe("A Minor");
  });

  it("ignores low-confidence ghost notes when placing the tonic", () => {
    // A C-major call that rests on the prior (it starts, ends and bottoms out on C; the notes also fit A minor).
    const tune = [48, 64, 62, 67, 69, 64, 62, 69, 60].map((m, i) => tone(m, i * 500, 450));
    // Noise before the tune and far below it: trusted, it would be the first and the lowest note, and name A minor.
    const ghost = (confidence: number) => tone(33, -500, 400, confidence);
    expect(estimateKey(tune).name).toBe("C Major");
    expect(estimateKey([...tune, ghost(0.1)]).name).toBe("C Major");
    expect(estimateKey([...tune, ghost(0.9)]).name).toBe("A Minor");
  });

  it("does not let a zero-confidence lead note steer the tonic prior", () => {
    const two = [tone(60, 0, 500, 0.9), tone(64, 500, 500, 0.9)];
    expect(estimateKey(two).name).toBe("C Major");
    expect(estimateKey(two, { lead: [tone(57, 0, 500, 0)] }).name).toBe("C Major");
  });

  it("does not count zero-weight events toward confidence", () => {
    const two = [tone(60, 0, 500, 0.9), tone(64, 500, 500, 0.9)];
    const base = estimateKey(two);
    const padded = [...two, ...Array.from({ length: 10 }, (_, i) => tone(60, 1000 + i * 100, 400, 0))];
    expect(estimateKey(padded).confidence).toBe(base.confidence);
    expect(base.confidence).toBeLessThan(0.3);
  });
});

function detected(midi: number, startMs: number, durationMs: number, source?: "voice"): DetectedTone {
  return { midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + durationMs, durationMs, velocity: 80, confidence: 0.9, ...(source ? { source } : {}) };
}

describe("song key wiring", () => {
  it("detectKeySignature returns the conventional name of estimateKey", () => {
    const tones = renderClean(CORPUS[0]!, 10).map(t => detected(t.midi, t.startMs, t.durationMs));
    expect(detectKeySignature(tones)).toBe("Bb Major");
    expect(detectKeySignature([])).toBe("C Major");
  });

  it("the practice map reports key confidence and the alternative", () => {
    const tones = renderClean(CORPUS[0]!, 0).map(t => detected(t.midi, t.startMs, t.durationMs));
    const { program, summary } = makePracticeMap(tones, { durationSec: 20, bpm: 120, title: "t", source: "audio" });
    expect(summary).toMatchObject({ keySignature: "C Major", keyAlternative: expect.any(String) });
    expect(summary.keyConfidence).toBeGreaterThanOrEqual(0.5);
    expect(program.keySignature).toBe(summary.keySignature);
  });

  it("re-reading the key with the sung lead updates program, subtitle, hand tip and summary together", () => {
    const tune = renderClean(CORPUS.find(t => t.title === "Greensleeves")!, 0).map(t => detected(t.midi, t.startMs, t.durationMs, "voice"));
    const drone = [48, 52, 55].map(m => detected(m, 0, 6000));
    const result = makePracticeMap([...tune, ...drone], { durationSec: 40, bpm: 120, title: "t", source: "audio" });
    expect(result.program.keySignature).toBe("C Major");
    const fixed = withLeadKey({ ...result, lead: tune }, tune);
    for (const text of [fixed.program.keySignature, fixed.summary.keySignature]) expect(text).toBe("A Minor");
    expect(fixed.program.subtitle.startsWith("A Minor · ")).toBe(true);
    expect(fixed.program.handTip).toContain("Detected in A Minor at");
    const expected = estimateKey(result.tones, { lead: tune });
    expect(fixed.summary.keyConfidence).toBe(expected.confidence);
    expect(fixed.summary.keyAlternative).toBe(expected.runnerUp?.name);
    expect(fixed.summary.keyAlternative).not.toBe(result.summary.keyAlternative);
    expect(fixed.lead).toBe(tune);
    expect(withLeadKey(result, [])).toBe(result);
  });
});

describe("key recognition accuracy on the melody corpus", () => {
  it("has the labelled corpus it claims: 16+ notes per tune, tunes stay in their scale", () => {
    expect(CORPUS.filter(t => t.mode === "major").length).toBeGreaterThanOrEqual(12);
    // Only tunes whose every note is known with confidence are in; there are fewer minor tunes than the 10 asked for.
    expect(CORPUS.filter(t => t.mode === "minor").length).toBeGreaterThanOrEqual(5);
    for (const t of CORPUS) {
      expect(t.notes.length, t.title).toBeGreaterThanOrEqual(16);
      // A transcription typo shows up as notes outside the key. Minor may borrow the raised 6th and 7th, and a
      // passing chromatic note is allowed, so the bar is "most of the playing time is in the scale" (Mountain King has its chromatic F).
      const scale = new Set(scalePitchClasses(t.tonic, t.mode));
      if (t.mode === "minor") { scale.add((t.tonic + 9) % 12); scale.add((t.tonic + 11) % 12); }
      const total = t.notes.reduce((a, n) => a + n.beats, 0);
      const inKey = t.notes.filter(n => scale.has(n.midi % 12)).reduce((a, n) => a + n.beats, 0);
      expect(inKey / total, t.title).toBeGreaterThanOrEqual(0.85);
    }
  });

  it("v2 beats the Krumhansl baseline overall and in every cell, with consistent transpositions", () => {
    const v1 = evaluate(t => estimateKeyV1(t));
    const v2 = evaluate(t => { const k = estimateKey(t); return { tonic: k.tonic, mode: k.mode }; });
    const cells = (a: { clean: Accuracy; noisy: Accuracy }) => [a.clean.major, a.clean.minor, a.clean.overall, a.noisy.major, a.noisy.minor, a.noisy.overall];
    const rows = [["v1 (Krumhansl)", v1], ["v2 (this change)", v2]] as const;
    console.info(
      `\nExact-key accuracy (${CORPUS.length} tunes x 12 keys; noisy = 3 seeds each)\n`
      + `${"".padEnd(18)}A.major  A.minor  A.overall  B.major  B.minor  B.overall\n`
      + rows.map(([name, a]) => `${name.padEnd(18)}${cells(a).map(c => pct(c).padEnd(9)).join("")}`).join("\n"),
    );
    cells(v2).forEach((cell, i) => expect(cell.hit / cell.total, `cell ${i}`).toBeGreaterThanOrEqual(cells(v1)[i]!.hit / cells(v1)[i]!.total));
    expect(v2.clean.overall.hit / v2.clean.overall.total).toBeGreaterThan(v1.clean.overall.hit / v1.clean.overall.total);
    expect(v2.noisy.overall.hit / v2.noisy.overall.total).toBeGreaterThan(v1.noisy.overall.hit / v1.noisy.overall.total);
    const all = (a: { clean: Accuracy; noisy: Accuracy }) => (a.clean.overall.hit + a.noisy.overall.hit) / (a.clean.overall.total + a.noisy.overall.total);
    expect(all(v2)).toBeGreaterThan(all(v1));
  });

  it("estimates the same mode and a tonic shifted by the transposition", () => {
    for (const t of CORPUS) {
      const base = estimateKey(renderClean(t, 0));
      for (let shift = 1; shift < 12; shift++) {
        const moved = estimateKey(renderClean(t, shift));
        expect(moved.mode, `${t.title} +${shift}`).toBe(base.mode);
        expect(moved.tonic, `${t.title} +${shift}`).toBe((base.tonic + shift) % 12);
      }
    }
  });
}, 60_000);
