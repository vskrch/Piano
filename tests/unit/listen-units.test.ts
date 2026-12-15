import { describe, expect, it } from "vitest";
import { tuningFromStrike } from "../../src/listen/calibrate";
import { NoteDetector } from "../../src/listen/detector";
import type { HeardEvent } from "../../src/listen/detector";
import { judge } from "../../src/listen/judge";
import { hannWindow, SpectrumAnalyzer } from "../../src/listen/spectrum";
import { noise, poll, rng, SR } from "./listenAudio";

function event(notes: Record<number, number>, extra: Partial<HeardEvent> = {}): HeardEvent {
  return {
    onsetTime: 1,
    analysisTime: 1.17,
    notes: Object.keys(notes).map(Number).sort((a, b) => a - b),
    salience: new Map(Object.entries(notes).map(([n, s]) => [Number(n), s])),
    levelDb: -30,
    ...extra,
  };
}

describe("spectrum", () => {
  it("reads a sine of amplitude 0.5 at bin 100 as 0.5 and puts nothing far away", () => {
    const n = 1024;
    const sp = new SpectrumAnalyzer(n);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 100 * i) / n);
    const out = new Float32Array(n / 2 + 1);
    sp.magnitude(x, out);
    expect(out[100]).toBeCloseTo(0.5, 3);
    expect(out[300]!).toBeLessThan(1e-4);
  });

  it("matches a direct DFT on arbitrary input and honours the read offset", () => {
    const n = 64;
    const sp = new SpectrumAnalyzer(n);
    const r = rng(1);
    const x = new Float32Array(n + 5);
    for (let i = 0; i < x.length; i++) x[i] = r() - 0.5;
    const w = hannWindow(n);
    const out = new Float32Array(n / 2 + 1);
    sp.magnitude(x, out, 5);
    let sumW = 0;
    for (const v of w) sumW += v;
    for (const k of [0, 1, 7, 20, 32]) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        re += x[5 + i]! * w[i]! * Math.cos((2 * Math.PI * k * i) / n);
        im -= x[5 + i]! * w[i]! * Math.sin((2 * Math.PI * k * i) / n);
      }
      expect(out[k]).toBeCloseTo((2 * Math.hypot(re, im)) / sumW, 5);
    }
  });

  it("rejects sizes that are not powers of two", () => {
    expect(() => new SpectrumAnalyzer(1000)).toThrow(RangeError);
    expect(() => new SpectrumAnalyzer(4)).toThrow(RangeError);
  });
});

describe("judge", () => {
  it("passes when every expected note is heard and nothing confident is extra", () => {
    expect(judge(event({ 60: 0.9, 64: 0.8 }), [60, 64])).toEqual({ kind: "pass", matched: [60, 64], wrongNote: null, heard: [60, 64] });
  });

  it("tolerates a faint extra note", () => {
    expect(judge(event({ 60: 0.9, 72: 0.45 }), [60]).kind).toBe("pass");
  });

  it("is partial when only some expected notes are present, or a confident extra is", () => {
    expect(judge(event({ 60: 0.9 }), [60, 64])).toMatchObject({ kind: "partial", matched: [60] });
    expect(judge(event({ 60: 0.9, 62: 0.8 }), [60])).toMatchObject({ kind: "partial", matched: [60], wrongNote: 62 });
  });

  it("is wrong with the most salient unexpected note when nothing expected is heard", () => {
    expect(judge(event({ 61: 0.6, 62: 0.9 }), [60])).toMatchObject({ kind: "wrong", matched: [], wrongNote: 62 });
  });

  it("never calls a note heard off the key grid a mistake", () => {
    expect(judge(event({ 61: 0.9 }, { unsure: [61] }), [60]).kind).toBe("unclear");
    expect(judge(event({ 60: 0.9, 62: 0.8 }, { unsure: [62] }), [60]).kind).toBe("pass");
    expect(judge(event({ 60: 0.9 }, { unsure: [60] }), [60]).kind).toBe("pass");
  });

  it("skips notes already matched", () => {
    expect(judge(event({ 64: 0.9 }), [60, 64], [60])).toMatchObject({ kind: "pass", matched: [64] });
    expect(judge(event({ 62: 0.9 }), [60, 64], [60])).toMatchObject({ kind: "wrong", wrongNote: 62 });
  });

  it("is unclear when nothing was heard, it was too quiet, or the extra note is too uncertain", () => {
    expect(judge(event({}), [60]).kind).toBe("unclear");
    expect(judge(event({ 61: 0.9 }, { levelDb: -80 }), [60]).kind).toBe("unclear");
    expect(judge(event({ 61: 0.2 }), [60]).kind).toBe("unclear");
  });
});

describe("tuningFromStrike", () => {
  it("takes the strongest note and its cents", () => {
    const t = tuningFromStrike(event({ 62: 0.9, 74: 0.4 }, { cents: new Map([[62, 15], [74, -20]]) }));
    expect(t).toEqual({ transpose: 2, cents: 15, heard: 62 });
  });

  it("clamps the transpose to an octave either way", () => {
    expect(tuningFromStrike(event({ 90: 1 })).transpose).toBe(12);
    expect(tuningFromStrike(event({ 20: 1 })).transpose).toBe(-12);
  });

  it("wraps cents into (-50, 50]", () => {
    const wrap = (c: number) => tuningFromStrike(event({ 60: 1 }, { cents: new Map([[60, c]]) })).cents;
    expect(wrap(70)).toBeCloseTo(-30);
    expect(wrap(-70)).toBeCloseTo(30);
    expect(wrap(50)).toBe(50);
    expect(wrap(-50)).toBe(50);
    expect(wrap(0)).toBe(0);
  });

  it("folds in the tuning the event was heard under, and handles a missing key and no notes", () => {
    expect(tuningFromStrike(event({ 60: 1 }, { transpose: 2 })).transpose).toBe(2);
    expect(tuningFromStrike(event({ 64: 1 }), 62)).toMatchObject({ transpose: 2, cents: 0, heard: 64 });
    expect(tuningFromStrike(event({}))).toEqual({ transpose: 0, cents: 0, heard: 60 });
  });
});

describe("NoteDetector", () => {
  const tone = (freqs: number[], seconds: number, decay = 3): Float32Array => {
    const r = rng(2);
    const x = noise(Math.round(seconds * SR), -80, r);
    const start = Math.round(0.4 * SR);
    for (let i = start; i < x.length; i++) {
      const t = (i - start) / SR;
      for (const f of freqs) for (let h = 1; h <= 8; h++) x[i]! += (0.05 / h) * Math.exp(-decay * t) * Math.sin(2 * Math.PI * f * h * t);
    }
    return x;
  };

  it("hears a synthetic harmonic tone as the matching key", () => {
    const events = poll(new NoteDetector({ sampleRate: SR }), tone([440], 1.2), rng(3));
    expect(events).toHaveLength(1);
    expect(judge(events[0]!, [69]).kind).toBe("pass");
    expect(events[0]!.cents?.get(69)).toBeCloseTo(0, -1);
    expect(events[0]!.unsure).toBeUndefined();
  });

  it("marks a pitch 40 cents off the grid as unsure, so it is never a mistake but still calibrates", () => {
    const events = poll(new NoteDetector({ sampleRate: SR }), tone([440 * 2 ** (40 / 1200)], 1.2), rng(3));
    expect(events).toHaveLength(1);
    expect(events[0]!.notes).toEqual([69]);
    expect(events[0]!.unsure).toEqual([69]);
    expect(judge(events[0]!, [60]).kind).toBe("unclear");
    const t = tuningFromStrike(events[0]!, 69);
    expect(t.transpose).toBe(0);
    expect(Math.abs(t.cents - 40)).toBeLessThanOrEqual(5);
  });

  it("ignores input shorter than its energy window and reports the level of what it did hear", () => {
    const det = new NoteDetector({ sampleRate: SR });
    expect(det.update(new Float32Array(100), 1)).toBeNull();
    expect(det.level).toBe(-120);
    det.update(new Float32Array(8192).fill(0.1), 2);
    expect(det.level).toBeCloseTo(-20, 0);
  });

  it("accepts windows shorter or longer than its fft size", () => {
    for (const n of [1100, 2048, 12288]) {
      const x = tone([261.63], 1.2);
      const det = new NoteDetector({ sampleRate: SR });
      let t = 0.2;
      let heard = 0;
      while (t < 1.2) {
        const idx = Math.round(t * SR);
        if (det.update(x.subarray(Math.max(0, idx - n), idx), idx / SR)) heard++;
        t += 1 / 60;
      }
      expect(heard).toBeLessThanOrEqual(1);
    }
  });

  it("drops a strike whose analysis falls due while polling was paused", () => {
    const x = tone([440], 3, 0.5);
    const det = new NoteDetector({ sampleRate: SR });
    const at = (t: number) => {
      const idx = Math.round(t * SR);
      return det.update(x.subarray(idx - 8192, idx), idx / SR);
    };
    const events = [];
    for (let t = 0.2; t < 0.45; t += 1 / 60) events.push(at(t));
    // The tab is hidden for two seconds right after the onset.
    for (let t = 2.45; t < 3; t += 1 / 60) events.push(at(t));
    expect(events.filter((e) => e !== null)).toEqual([]);
  });

  it("can be reset and retuned", () => {
    const det = new NoteDetector({ sampleRate: SR, tuning: { transpose: 3, cents: 10 } });
    det.setTuning({ transpose: 0, cents: 0 });
    det.markAppSound([60], 0.5);
    det.reset();
    const events = poll(det, tone([440], 1.2), rng(4));
    expect(events).toHaveLength(1);
    expect(events[0]!.transpose).toBe(0);
  });

  // The tone's onset is at 0.40 s; an announcement at t covers onsets in [t - 0.03, t + 0.15].
  const heardAfterMark = (notes: number[], markTime: number): number => {
    const det = new NoteDetector({ sampleRate: SR });
    det.markAppSound(notes, markTime);
    return poll(det, tone([440], 1.2), rng(5)).length;
  };

  it("does nothing when an onset falls inside an announced app sound, even without a note match", () => {
    expect(heardAfterMark([69], 0.42)).toBe(0);
    expect(heardAfterMark([60], 0.42)).toBe(0);
    expect(heardAfterMark([60], 0.3)).toBe(0);
  });

  it("still hears a strike that starts before or well after an announced app sound", () => {
    expect(heardAfterMark([60], 0.45)).toBe(1);
    expect(heardAfterMark([60], 0.2)).toBe(1);
  });

  it("does not credit the learner with an app note that starts inside their strike's window", () => {
    expect(heardAfterMark([69], 0.45)).toBe(0);
  });
});
