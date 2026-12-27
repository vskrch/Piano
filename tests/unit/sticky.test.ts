import { describe, expect, it } from "vitest";
import { buildLesson, type PracticeProgram } from "../../src/learn/lessons";
import { parseKey } from "../../src/music/key";
import {
  homeFor, homeOctave, legend, lineAt, loadStickyPrefs, partLabel, passOf, saveStickyPrefs, stickyLines, stickyPages, tokenState, wordPass, writeNote,
  type StickyLine,
} from "../../src/ui/sticky";

type Note = readonly [midi: number, beats?: number];
const song = (acts: Note[][], keySignature = "C major"): PracticeProgram =>
  buildLesson({
    id: "t", title: "T", subtitle: "", level: "Beginner", bpm: 60, keySignature, suggestedStartMidi: 60, handTip: "",
    acts: acts.map((notes, i) => ({
      title: `Act ${i + 1}`, summary: "", chords: [], difficulty: "Easy" as const,
      steps: notes.map(([midi, beats = 1]) => ({ notes: [{ midi, finger: 1 as const, hand: "RH" as const }], beats })),
    })),
  });
const PC: Record<string, number> = { C: 60, D: 62, E: 64, F: 65, G: 67, A: 69, B: 71 };
/** "CGA CGA" with a pause (2 beats) at the end of every group, as the phrases are played. */
const phrase = (text: string): Note[] => text.split(" ").flatMap((w) => [...w].map((c, i) => [PC[c]!, i === w.length - 1 ? 2 : 1] as const));
const text = (lines: StickyLine[], p: PracticeProgram) => {
  const key = parseKey(p.keySignature);
  const home = homeFor(p.steps, "caret", key);
  return lines.map((l) => l.words.map((w) =>
    w.tokens.map((t) => { const n = writeNote(p.steps[t.steps[0]!]!.notes[0]!, "caret", key, home); return n.name + (n.caret ? "^" : "") + (t.hold ? ".." : ""); }).join("") + (w.times > 1 ? `x${w.times}` : "")).join(" ") + (l.times > 1 ? ` x${l.times}` : ""));
};
/** Every step in exactly one token, whatever was folded. */
const covered = (lines: StickyLine[]) => lines.flatMap((l) => l.words.flatMap((w) => w.tokens.flatMap((t) => t.steps))).sort((a, b) => a - b);

describe("writing one note", () => {
  const dMinor = parseKey("D minor");
  it("marks black keys with ^ on the letter of the song's key", () => {
    expect(writeNote(70, "caret", dMinor, 60)).toEqual({ name: "B", caret: true, octave: 0 });
    expect(writeNote(66, "caret", parseKey("G major"), 60)).toEqual({ name: "F", caret: true, octave: 0 });
    expect(writeNote(70, "signs", dMinor, 60)).toEqual({ name: "B♭", caret: false, octave: 0 });
    expect(writeNote(70, "solfa", dMinor, 60)).toEqual({ name: "Ti", caret: true, octave: 0 });
  });
  it("keeps the letter printed on a white key even where the key signature respells it", () => {
    expect(writeNote(65, "caret", parseKey("F# major"), 60)).toEqual({ name: "F", caret: false, octave: 0 });
    expect(writeNote(71, "signs", parseKey("Gb minor"), 60).name).toBe("B");
  });
  it("counts octave dots from the home octave, from Sa for Sa Re Ga", () => {
    expect(writeNote(72, "caret", null, 60).octave).toBe(1);
    expect(writeNote(59, "caret", null, 60).octave).toBe(-1);
    const p = song([[[62], [64], [73], [62]]], "D major");
    const home = homeFor(p.steps, "sargam", parseKey("D major"));
    expect(home).toBe(62);
    expect(writeNote(73, "sargam", parseKey("D major"), home)).toEqual({ name: "Ni", caret: false, octave: 0 });
    expect(writeNote(60, "sargam", null, 60).name).toBe("Sa");
    expect(homeFor(p.steps, "sargam", null)).toBe(60);
  });
  it("never writes two black keys of one song the same way", () => {
    for (const name of ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]) {
      for (const mode of ["major", "minor"]) {
        const written = [61, 63, 66, 68, 70].map((m) => writeNote(m, "caret", parseKey(`${name} ${mode}`), 60).name);
        expect(new Set(written).size).toBe(5);
      }
    }
  });
  it("puts home where most of the tune is, using the left hand only when there is no right", () => {
    expect(homeOctave([])).toBe(60);
    expect(homeOctave(song([[[72], [74], [67]]]).steps)).toBe(72);
    expect(homeOctave(song([[[60], [72]]]).steps)).toBe(60);
    const lh = song([[[48]]]).steps.map((s) => ({ ...s, cues: s.cues.map((c) => ({ ...c, hand: "LH" as const })) }));
    expect(homeOctave(lh)).toBe(48);
  });
});

describe("lines and groups", () => {
  it("writes a song the way it is jotted by hand: groups at pauses, x2 for a repeated group", () => {
    const p = song([phrase("CGA CGA CBC"), phrase("EEA GGFG")]);
    const lines = stickyLines(p);
    expect(text(lines, p)).toEqual(["CGAx2 CBC", "EEA GGFG"]);
    expect(covered(lines)).toEqual(p.steps.map((s) => s.index));
  });
  it("folds a line that comes again straight away and follows both passes", () => {
    const p = song([phrase("CDECD BDC"), phrase("CDECD BDC"), phrase("BABGA")]);
    const lines = stickyLines(p);
    expect(text(lines, p)).toEqual(["CDECD BDC x2", "BABGA"]);
    expect(covered(lines)).toEqual(p.steps.map((s) => s.index));
    const line = lines[0]!;
    const first = line.words[0]!.tokens[0]!;
    expect(first.steps).toEqual([0, 8]);
    expect([passOf(line, 3), passOf(line, 8), passOf(line, 99)]).toEqual([1, 2, 2]);
    expect([tokenState(first, line, 0), tokenState(first, line, 3), tokenState(first, line, 8), tokenState(first, line, 9)]).toEqual(["now", "done", "now", "done"]);
    expect(tokenState(line.words[1]!.tokens[0]!, line, 9)).toBe("");
    expect(tokenState(lines[1]!.words[0]!.tokens[0]!, lines[1]!, 2)).toBe("");
  });
  it("keeps group repeats right inside a repeated line", () => {
    const p = song([phrase("CGA CGA CBC"), phrase("CGA CGA CBC")]);
    const lines = stickyLines(p);
    expect(text(lines, p)).toEqual(["CGAx2 CBC x2"]);
    expect(covered(lines)).toEqual(p.steps.map((s) => s.index));
    const word = lines[0]!.words[0]!;
    expect(word.tokens[0]!.steps).toEqual([0, 3, 9, 12]);
    expect([0, 4, 9, 14].map((i) => wordPass(word, i))).toEqual([1, 2, 1, 2]);
    expect(wordPass(word, 7)).toBeNull();
    expect(tokenState(word.tokens[0]!, lines[0]!, 1)).toBe("");
    expect(tokenState(word.tokens[0]!, lines[0]!, 4)).toBe("done");
  });
  it("does not fold lines whose notes differ", () => {
    const p = song([phrase("CDE"), phrase("CDF")]);
    expect(text(stickyLines(p), p)).toEqual(["CDE", "CDF"]);
  });
  it("breaks long even phrases into short lines and groups", () => {
    const p = song([Array.from({ length: 40 }, (_, i) => [60 + (i * 5) % 12] as const)]);
    const lines = stickyLines(p);
    expect(covered(lines)).toEqual(p.steps.map((s) => s.index));
    for (const l of lines) {
      expect(l.length).toBeLessThanOrEqual(12);
      for (const w of l.words) expect(w.tokens.length).toBeLessThanOrEqual(5);
    }
  });
  it("breaks an even rhythm on the bar", () => {
    const p = song([[...[..."EEFGGFEDCDEE"].map((c): Note => [PC[c]!]), [62], [62], [62]]]);
    expect(text(stickyLines(p), p)).toEqual(["EEFG GFED", "CDEE DDD"]);
  });
  it("shows a long wait inside a line as a hold", () => {
    const p = song([[[62], [65], [60], [62, 4], [62], [65], [60], [65]]]);
    expect(text(stickyLines(p), p)).toEqual(["DFCD.. DFCF"]);
  });
  it("writes only the chosen part, an act or any run of steps", () => {
    const p = song([phrase("CDE"), phrase("FGA"), phrase("GAB")]);
    expect(text(stickyLines(p, { start: 3, end: 6 }), p)).toEqual(["FGA"]);
    expect(covered(stickyLines(p, { start: 3, end: 6 }))).toEqual([3, 4, 5]);
    expect(covered(stickyLines(p, { start: 2, end: 8 }))).toEqual([2, 3, 4, 5, 6, 7]);
    expect(stickyLines(p, { start: 4, end: 4 })).toEqual([]);
  });
  it("lists a part by its place and first notes", () => {
    const p = song([phrase("CDEFGA"), phrase("GAB")]);
    const write = (m: number) => writeNote(m, "caret", null, 60);
    expect(partLabel(p, p.acts[0]!, write)).toBe("1 · C D E F G");
    expect(partLabel({ ...p, source: "audio" }, { ...p.acts[1]!, title: "Act 2 · Part B", startMs: 74_000 }, write)).toBe("2 · Part B · 1:14 · G A B");
  });
  it("handles an empty song and a program without acts", () => {
    const p = song([phrase("CDE")]);
    expect(stickyLines({ ...p, acts: [] })).toHaveLength(1);
    expect(stickyLines({ ...p, acts: [], steps: [] })).toEqual([]);
    expect(stickyPages([])).toEqual([]);
    expect(lineAt([], 0)).toBe(0);
  });
  it("puts at most five lines on a note, evenly, and finds the line of a step", () => {
    const p = song(["CDE", "DEF", "EFG", "FGA", "GAB", "AGF"].map(phrase));
    const lines = stickyLines(p);
    expect(stickyPages(lines).map((n) => n.length)).toEqual([3, 3]);
    expect([0, 3, 17, 99].map((i) => lineAt(lines, i))).toEqual([0, 1, 5, 5]);
  });
  it("explains only the marks the song uses", () => {
    const plain = song([phrase("CDE")]);
    const of = (p: PracticeProgram) => { const k = parseKey(p.keySignature); return legend(p.steps, stickyLines(p), "caret", k, homeFor(p.steps, "caret", k)); };
    expect(of(plain)).toEqual([]);
    const rich = song([[[60], [62], [58], [60, 4], [72], [64], [65], [64]], phrase("CDE CDE")]);
    expect(of(rich)).toEqual(["^ black key", "dot above: higher", "dot below: lower", ".. hold", "×2 repeat"]);
  });
});

describe("saved choices", () => {
  const store = (value: string | null) => ({ getItem: () => value });
  it("reads what was saved and ignores anything unknown", () => {
    expect(loadStickyPrefs("solfa", store(null))).toEqual({ look: "note", letters: "solfa", fingers: false });
    expect(loadStickyPrefs("caret", store('{"look":"song","letters":"sargam","fingers":true}'))).toEqual({ look: "song", letters: "sargam", fingers: true });
    expect(loadStickyPrefs("caret", store('{"look":"x","letters":3}'))).toEqual({ look: "note", letters: "caret", fingers: false });
    expect(loadStickyPrefs("caret", store("{bad"))).toEqual({ look: "note", letters: "caret", fingers: false });
  });
  it("saves, and survives blocked storage", () => {
    const saved: string[] = [];
    const prefs = { look: "line", letters: "signs", fingers: true } as const;
    saveStickyPrefs(prefs, { setItem: (_k, v) => void saved.push(v) });
    expect(loadStickyPrefs("caret", store(saved[0]!))).toEqual(prefs);
    expect(() => saveStickyPrefs(prefs, { setItem: () => { throw new Error("blocked"); } })).not.toThrow();
  });
});
