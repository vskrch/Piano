import { describe, expect, it } from "vitest";
import { parseKey } from "../../src/music/key";
import { lettersFor } from "../../src/ui/options";
import { homeFor, loadStickyPrefs, pickedLetters, saveStickyPrefs, writeNote } from "../../src/ui/sticky";

const store = (value: string | null) => ({ getItem: () => value });

describe("sticky notes follow the names on the keys", () => {
  it("maps every key-name setting to the same way of writing", () => {
    expect((["letters", "scientific", "sharps", "flats", "solfege", "sargam", "off"] as const).map(lettersFor))
      .toEqual(["letters", "exact", "exact", "exactFlat", "solfa", "sargam", "letters"]);
  });

  it("names one exact key, whatever the song's key", () => {
    const flat = parseKey("F Major");
    expect(writeNote(70, "letters", flat, 60)).toEqual({ name: "A♯", caret: false, octave: 0 });
    expect(writeNote(72, "letters", flat, 60)).toEqual({ name: "C", caret: false, octave: 1 });
    expect(writeNote(70, "exact", flat, 60)).toEqual({ name: "A♯4", caret: false, octave: 0 });
    expect(writeNote(82, "exactFlat", flat, 60)).toEqual({ name: "B♭5", caret: false, octave: 0 });
    const names = Array.from({ length: 61 }, (_, i) => writeNote(36 + i, "exact", flat, 60).name);
    expect(new Set(names).size).toBe(61);
  });

  it("uses the Sa found in the recording instead of the key note", () => {
    const key = parseKey("C Major");
    expect(writeNote(62, "sargam", key, 62, 2).name).toBe("Sa");
    expect(writeNote(62, "sargam", key, 60).name).toBe("Re");
    expect(homeFor([{ notes: [62], cues: [{ midi: 62, note: "D4", finger: 1, hand: "RH" }] } as never], "sargam", key, 2)).toBe(62);
  });

  it("keeps following until a way of writing is picked, and forgets the old saved default", () => {
    expect(pickedLetters(store(null))).toBeNull();
    expect(pickedLetters(store("{bad"))).toBeNull();
    expect(pickedLetters(store('{"look":"song","letters":"caret"}'))).toBeNull();
    expect(pickedLetters(store('{"letters":"caret","picked":true}'))).toBe("caret");
    expect(pickedLetters(store('{"letters":"solfa"}'))).toBe("solfa");
    let saved = "";
    saveStickyPrefs({ look: "line", letters: "sargam", fingers: false }, { setItem: (_, v) => { saved = v; } }, false);
    expect(pickedLetters(store(saved))).toBeNull();
    expect(loadStickyPrefs("exact", store(saved))).toEqual({ look: "line", letters: "exact", fingers: false });
  });
});
