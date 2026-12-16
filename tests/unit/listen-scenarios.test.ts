// Streams the listener must stay quiet on, ignore on request, or retune for; plus per-call cost.
import { describe, expect, it } from "vitest";
import { PianoEngine } from "../../src/engine/engine";
import { NoteDetector } from "../../src/listen/detector";
import type { HeardEvent } from "../../src/listen/detector";
import { tuningFromStrike } from "../../src/listen/calibrate";
import { judge } from "../../src/listen/judge";
import { PartialTracker } from "../../src/listen/voice";
import { timingHits } from "../../src/ui/listenSession";
import { attackZones, dbToGain, FFT, humAlong, keyZone, noise, poll, released, rng, scene, SR, voiceScene } from "./listenAudio";
import type { VoiceKind } from "./listenAudio";

const pct = (n: number, d: number): number => (100 * n) / d;
/** Real-sample scenarios run many strikes; a slow CI runner with coverage instrumentation needs the headroom. */
const HEAVY = 60_000;
const detector = (tuning?: { transpose: number; cents: number }) => new NoteDetector({ sampleRate: SR, ...(tuning ? { tuning } : {}) });

describe("false triggers", { timeout: HEAVY }, () => {
  it("stays silent on 10 s of -50 dBFS noise that swells by +-6 dB", () => {
    const r = rng(9);
    const s = noise(10 * SR + FFT, -50, r);
    for (let i = 0; i < s.length; i++) s[i]! *= dbToGain(6 * Math.sin((2 * Math.PI * 0.4 * i) / SR));
    const events = poll(detector(), s, r);
    console.log(`noise swells: ${events.length} events`);
    expect(events).toHaveLength(0);
  });

  it("reports one event for a note left to decay for 3 s", () => {
    for (const [midi, layer] of [[36, 2], [48, 3], [60, 2], [72, 1], [84, 3]] as const) {
      const r = rng(midi);
      const sc = scene([{ zone: keyZone(midi, layer), at: 0.4 }], 3.4, r);
      const events = poll(detector(), sc.stream, r);
      console.log(`3 s decay of ${midi}: ${events.length} event(s)`);
      expect(events).toHaveLength(1);
    }
  });
});

/** Voiced syllables: a gliding 110-150 Hz voice through three vowel formants, one every 0.38 s. */
function speech(seed: number): Float32Array {
  const r = rng(seed);
  const x = noise(6 * SR, -70, r);
  const formants = [[700, 110], [1220, 120], [2600, 160]] as const;
  let phase = 0;
  for (let s = 0; s < 14; s++) {
    const start = Math.round((0.4 + s * 0.38) * SR);
    const n = Math.round(0.22 * SR);
    const fa = 110 + 40 * r();
    const fb = fa * (0.85 + 0.3 * r());
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const f0 = fa + (fb - fa) * u;
      phase += (2 * Math.PI * f0) / SR;
      let v = 0;
      for (let h = 1; h * f0 < 4000; h++) {
        let g = 0;
        for (const [fc, bw] of formants) g += 1 / (1 + ((h * f0 - fc) / bw) ** 2);
        v += (g / h ** 0.3) * Math.sin(h * phase);
      }
      x[start + i]! += 0.03 * Math.sin(Math.PI * u) ** 0.5 * v;
    }
  }
  return x;
}

describe("a voice", { timeout: HEAVY }, () => {
  it("is judged unclear, not a wrong key, whenever it sits well between the keys", () => {
    const kinds: string[] = [];
    for (const seed of [8, 9, 10]) {
      const r = rng(seed + 100);
      for (const e of poll(detector(), speech(seed), r)) kinds.push(judge(e, [60]).kind);
    }
    const unclear = kinds.filter((k) => k === "unclear").length;
    console.log(`speech: ${kinds.length} events, ${kinds.filter((k) => k === "wrong").length} judged wrong, ${unclear} unclear`);
    // shortcut: only off-grid pitch is caught; a voice that lands near a key still reads as that key.
    expect(kinds.length).toBeGreaterThan(0);
    expect(unclear / kinds.length).toBeGreaterThanOrEqual(0.35);
  });

  it("rarely reads a sliding voice as a wrong key, because a piano partial holds its pitch", () => {
    const kinds: string[] = [];
    for (const seed of [8, 9, 10]) {
      const r = rng(seed + 100);
      for (const e of poll(detector(), speech(seed), r)) kinds.push(judge(e, [60]).kind);
    }
    const wrong = kinds.filter((k) => k === "wrong").length;
    console.log(`speech (steady-pitch check): ${kinds.length} events, ${wrong} judged wrong`);
    expect(kinds).toHaveLength(42);
    expect(wrong).toBeLessThanOrEqual(10);
  });
});

describe("a voice held on a key", { timeout: HEAVY }, () => {
  const keys = [45, 48, 52, 57, 60, 64, 67, 69];

  /** What the judge says about every event of a syllable sung exactly on each key (0 cents) while a different key is expected. */
  function sung(kind: VoiceKind): { kinds: string[]; trials: number } {
    const kinds: string[] = [];
    let trials = 0;
    for (const key of keys) {
      for (const seed of [1, 2, 3]) {
        const r = rng(key * 10 + seed);
        const sc = voiceScene(kind, key, r);
        trials++;
        for (const e of poll(detector(), sc.stream, r)) kinds.push(judge(e, [key + 7]).kind);
      }
    }
    return { kinds, trials };
  }

  const report = (name: string, kinds: string[]): number => {
    const wrong = kinds.filter((k) => k === "wrong").length;
    console.log(`${name}: ${kinds.length} events, ${wrong} judged wrong (${pct(wrong, kinds.length).toFixed(1)}%), ${kinds.filter((k) => k === "unclear").length} unclear`);
    return pct(wrong, kinds.length);
  };

  it("is not judged a wrong key when hummed with vibrato (a slow mm)", () => {
    const { kinds, trials } = sung("mm");
    expect(kinds.length).toBeGreaterThanOrEqual(trials - 2);
    expect(report("hummed mm", kinds)).toBeLessThanOrEqual(10);
  });

  it("is not judged a wrong key when sung as a vowel with vibrato (la)", () => {
    const { kinds, trials } = sung("la");
    expect(kinds.length).toBeGreaterThanOrEqual(trials - 2);
    expect(report("sung la", kinds)).toBeLessThanOrEqual(20);
  });

  it("still reads a hum with no vibrato as unclear, because it rises slowly; reports the sung syllables without it", () => {
    for (const kind of ["mm", "la", "ta"] as const) {
      const kinds: string[] = [];
      for (const key of keys) {
        for (const seed of [1, 2, 3]) {
          const r = rng(key * 10 + seed);
          for (const e of poll(detector(), voiceScene(kind, key, r, -30, 0).stream, r)) kinds.push(judge(e, [key + 7]).kind);
        }
      }
      const wrong = report(`steady ${kind} (no vibrato)`, kinds);
      if (kind === "mm") expect(wrong).toBeLessThanOrEqual(10);
    }
  });

  it("reports how often a sharp consonant before the vowel (ta) is judged a wrong key", () => {
    const { kinds, trials } = sung("ta");
    expect(kinds.length).toBeGreaterThanOrEqual(trials - 2);
    report("sung ta", kinds);
  });
});

describe("the partial tracker", () => {
  const tracker = new PartialTracker(SR, 1536, 0.02);
  const ONSET = 100;
  /** 8192 samples of silence, then a tone at `hz` from ONSET with amplitude `gain(t)` and pitch `cents(t)` away from `hz`. */
  const tone = (gain: (t: number) => number, cents: (t: number) => number = () => 0, hz = 220): Float32Array => {
    const x = new Float32Array(FFT);
    let phase = 0;
    for (let i = ONSET; i < FFT; i++) {
      const t = (i - ONSET) / SR;
      phase += (2 * Math.PI * hz * 2 ** (cents(t) / 1200)) / SR;
      x[i] = gain(t) * Math.sin(phase);
    }
    return x;
  };

  it("finds a steady tone straight and holding its level", () => {
    const s = tracker.measure(tone(() => 0.1), ONSET, 57, 220)!;
    expect(s.wobble).toBeLessThan(0.05);
    expect(Math.abs(s.rise)).toBeLessThan(0.5);
    expect(s.hold).toBeGreaterThan(-0.5);
  });

  it("finds a 25-cent vibrato wavering, more so the higher the pitch", () => {
    const wavering = (hz: number, key: number): number => tracker.measure(tone(() => 0.1, (t) => 25 * Math.sin(2 * Math.PI * 5.5 * t), hz), ONSET, key, hz)!.wobble;
    expect(wavering(440, 69)).toBeGreaterThan(0.4);
    expect(wavering(440, 69)).toBeGreaterThan(wavering(220, 57));
  });

  it("finds a struck tone, loudest at the start and then dying away", () => {
    const s = tracker.measure(tone((t) => 0.1 * Math.exp(-t / 0.1)), ONSET, 57, 220)!;
    expect(s.hold).toBeLessThan(-4);
    expect(s.rise).toBeLessThan(0.5);
  });

  it("finds a tone that swells over 100 ms climbing, and then holding", () => {
    const s = tracker.measure(tone((t) => 0.1 * Math.min(1, t / 0.1)), ONSET, 57, 220)!;
    expect(s.rise).toBeGreaterThan(5);
    expect(s.hold).toBeGreaterThan(-0.5);
  });

  it("is quieter for a pitch that is not there", () => {
    const x = tone(() => 0.1);
    expect(tracker.measure(x, ONSET, 64, 330)!.level).toBeLessThan(tracker.measure(x, ONSET, 57, 220)!.level / 20);
  });

  it("will not judge a sound with too little after its onset, a pitch with no partial in range, or a window it cannot hold", () => {
    expect(tracker.measure(tone(() => 0.1).subarray(0, 3000), ONSET, 57, 220)).toBeNull();
    expect(tracker.measure(tone(() => 0.1, () => 0, 6000), ONSET, 100, 6000)).toBeNull();
    expect(() => new PartialTracker(SR, 2048, 0)).toThrow(RangeError);
    expect(() => new PartialTracker(SR, 1534, 0)).toThrow(RangeError);
  });

  it("gives no verdict from partials that another note's partial blurs, though it still reports the level", () => {
    const x = tone(() => 0.1);
    const alone = tracker.measure(x, ONSET, 57, 220)!;
    const beside = tracker.measure(x, ONSET, 57, 220, [260, 520, 780, 1040, 1300, 1560])!;
    expect(alone.clear).toBe(true);
    expect(beside.clear).toBe(false);
    expect(beside.level).toBeCloseTo(alone.level, 6);
    // A partial 70 Hz from every partial of the other note is clear of it (the Hann main lobe is 62 Hz wide here).
    expect(tracker.measure(x, ONSET, 57, 220, [290, 510, 730, 950, 1170, 1390])!.clear).toBe(true);
  });

  it("gives no verdict from a partial that drops sharply or sinks and recovers, as a second strike makes it", () => {
    const struckAgain = tone((t) => (t > 0.07 ? 0.1 : 0.1 * Math.exp(-t / 0.05)) * (t > 0.06 && t < 0.075 ? 0.05 : 1));
    expect(tracker.measure(struckAgain, ONSET, 57, 220)!.clear).toBe(false);
    const sinks = tone((t) => (t < 0.03 ? 0.1 : t < 0.09 ? 0.1 * Math.exp(-(t - 0.03) / 0.03) : 0.1 * (1 - Math.exp(-(t - 0.09) / 0.02) * 0.8)));
    expect(tracker.measure(sinks, ONSET, 57, 220)!.clear).toBe(false);
  });
});

/** Struck keys the detector marked unsure at the strikes of `onsets`; `keys[i]` are the keys struck at `onsets[i]`. */
function struckUnsure(events: HeardEvent[], onsets: number[], keys: number[][]): string[] {
  const out: string[] = [];
  onsets.forEach((t, i) => {
    const e = events.find((q) => Math.abs(q.onsetTime - t) < 0.08);
    for (const k of keys[i]!) if (e?.unsure?.includes(k)) out.push(`${k}@${t.toFixed(2)}`);
  });
  return out;
}

describe("struck piano keys are never marked unsure", { timeout: HEAVY }, () => {
  it("in triads, dyads and octave dyads, whose notes share partials", () => {
    const chords = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [43, 50, 55], [72, 76, 79], [48, 55], [64, 67], [60, 72], [43, 55]];
    const bad: string[] = [];
    let n = 0;
    for (const notes of chords) {
      for (const layer of [1, 2, 3]) {
        for (const seed of [1, 2, 3]) {
          const r = rng(seed * 77 + layer + notes[0]!);
          const at = notes.map(() => 0.4 + r() * 0.02);
          const gain = notes.map(() => (r() - 0.5) * 4);
          const r2 = rng(seed * 31 + layer + notes[0]!);
          const sc = scene(notes.map((m, i) => ({ zone: keyZone(m, layer), at: at[i]!, gainDb: gain[i]! })), 1.0, r2);
          const events = poll(detector(), sc.stream, r2);
          n++;
          const e = events[0];
          if (e && notes.some((m) => e.unsure?.includes(m))) bad.push(`${notes.join(",")}/L${layer}s${seed}`);
          // Play in time scores a struck key only if it is not unsure.
          if (e && notes.some((m) => e.notes.includes(m) && !timingHits(e, 0).some((h) => h.midi === m))) bad.push(`${notes.join(",")}/L${layer}s${seed} dropped from timing`);
        }
      }
    }
    console.log(`chords and dyads (${n}): struck keys unsure or dropped ${bad.length} ${bad.join(" ")}`);
    expect(bad).toEqual([]);
  });

  it("in chord changes, pedalled melodies and legato pairs, where earlier notes still ring", () => {
    const bad: string[] = [];
    const changes: [number[], number[]][] = [[[60, 64, 67], [60, 65, 69]], [[60, 64, 67], [59, 62, 67]], [[48, 55], [48, 57]], [[57, 60, 64], [57, 62, 65]], [[55, 59, 62], [55, 60, 64]], [[53, 57, 60], [53, 58, 62]]];
    for (const [a, b] of changes) {
      for (const layer of [1, 2, 3]) {
        const r = rng(a[0]! + b[1]! + layer);
        const sc = scene([...a.map((m) => ({ zone: keyZone(m, layer), at: 0.4 })), ...b.map((m) => ({ zone: keyZone(m, layer), at: 1.2 }))], 2.0, r);
        bad.push(...struckUnsure(poll(detector(), sc.stream, r), [sc.onsets[0]!, sc.onsets[a.length]!], [a, b]));
      }
    }
    const lines = [[60, 62, 64, 65, 67, 65, 64, 62, 60], [67, 64, 60, 64, 67, 72, 67, 64], [55, 60, 64, 67, 64, 60, 55]];
    for (const line of lines) {
      for (const gap of [0.25, 0.35, 0.5]) {
        for (const layer of [1, 2, 3]) {
          const r = rng(layer * 7 + line[1]!);
          const sc = scene(line.map((m, i) => ({ zone: keyZone(m, layer), at: 0.4 + i * gap })), 0.4 + line.length * gap + 0.6, r);
          bad.push(...struckUnsure(poll(detector(), sc.stream, r), sc.onsets, line.map((m) => [m])));
        }
      }
    }
    const pairs: [number, number][] = [[60, 64], [60, 67], [64, 60], [48, 55], [72, 67], [57, 62], [66, 61], [69, 76], [53, 60], [62, 59]];
    for (const [a, b] of pairs) {
      for (const layer of [1, 2, 3]) {
        const r = rng(a * 100 + b + layer);
        const sc = scene([{ zone: keyZone(a, layer), at: 0.4 }, { zone: keyZone(b, layer), at: 0.8 }], 1.6, r);
        bad.push(...struckUnsure(poll(detector(), sc.stream, r), sc.onsets, [[a], [b]]));
      }
    }
    console.log(`changes, melodies, legato: struck keys unsure ${bad.length} ${bad.join(" ")}`);
    expect(bad).toEqual([]);
  });

  it("when the same key is struck again 0.3 to 0.5 s later", () => {
    const bad: string[] = [];
    for (const gap of [0.3, 0.4, 0.5]) {
      for (const layer of [1, 2, 3]) {
        for (const k of [48, 55, 60, 64, 67, 72, 79]) {
          const r = rng(k * 10 + layer);
          const z = keyZone(k, layer);
          const sc = scene([{ zone: z, at: 0.4 }, { zone: z, at: 0.4 + gap }], 0.4 + gap + 0.8, r);
          bad.push(...struckUnsure(poll(detector(), sc.stream, r), sc.onsets, [[k], [k]]));
        }
      }
    }
    console.log(`re-strikes at 0.3 to 0.5 s: struck keys unsure ${bad.length} ${bad.join(" ")}`);
    expect(bad).toEqual([]);
  });

  /** Four strikes of a key (or an octave tremolo), 120 ms apart, `crescendo` dB louder each time; every strike lands inside the last one's analysis window. */
  function fast(offsets: number[], crescendo: number): { strikes: number; hits: number; unsure: number } {
    const out = { strikes: 0, hits: 0, unsure: 0 };
    for (const base of [36, 43, 48, 52, 55, 60, 64, 67, 72]) {
      const strikes = offsets.map((d, i) => ({ zone: keyZone(base + d, 1), at: 0.4 + i * 0.12, gainDb: crescendo * (i - offsets.length + 1) }));
      const sc = scene(strikes, 0.4 + offsets.length * 0.12 + 0.8, rng(base));
      const events = poll(detector(), sc.stream, rng(base + 5));
      sc.onsets.forEach((t, i) => {
        const key = base + offsets[i]!;
        const e = events.find((q) => Math.abs(q.onsetTime - t) < 0.06);
        out.strikes++;
        if (e && timingHits(e, 0).some((h) => h.midi === key)) out.hits++;
        if (e?.unsure?.includes(key)) out.unsure++;
      });
    }
    return out;
  }

  // Play in time hits before the voice test existed: 11 and 12 of 36 repeated strikes, 14 of 54 octave tremolo strikes.
  for (const [name, offsets, crescendo, floor] of [
    ["repeated at the same loudness", [0, 0, 0, 0], 0, 11],
    ["repeated 3 dB louder each time", [0, 0, 0, 0], 3, 12],
    ["repeated 6 dB louder each time", [0, 0, 0, 0], 6, 12],
    ["as an octave tremolo", [0, 12, 0, 12, 0, 12], 0, 14],
  ] as const) {
    it(`in notes ${name} 120 ms apart, and Play in time hears as many as before`, () => {
      const t = fast([...offsets], crescendo);
      console.log(`120 ms ${name}: ${t.strikes} strikes, Play in time hits ${t.hits}, struck keys unsure ${t.unsure}`);
      expect(t.unsure).toBe(0);
      expect(t.hits).toBeGreaterThanOrEqual(floor);
    });
  }
});

describe("humming along while playing", { timeout: HEAVY }, () => {
  /** A struck key with a hum `humDb` below it on `key + offset`; the learner's key is expected. */
  function along(offset: number): { n: number; pass: number; wrong: number; ownUnsure: number; misses: string[] } {
    const out = { n: 0, pass: 0, wrong: 0, ownUnsure: 0, misses: [] as string[] };
    for (const layer of [1, 2, 3]) {
      for (const key of [48, 55, 60, 64, 67, 72]) {
        for (const seed of [1, 2]) {
          const r = rng(key * 7 + layer * 3 + seed);
          const sc = humAlong(keyZone(key, layer), key + offset, -10, r);
          const e = poll(detector(), sc.stream, r).find((q) => Math.abs(q.onsetTime - sc.onsets[0]!) < 0.08);
          out.n++;
          const kind = e ? judge(e, [key]).kind : "none";
          if (kind === "pass") out.pass++;
          else out.misses.push(`${key}/L${layer}s${seed}:${kind}`);
          if (kind === "wrong") out.wrong++;
          if (e?.unsure?.includes(key)) out.ownUnsure++;
        }
      }
    }
    return out;
  }

  for (const [name, offset] of [["the same key", 0], ["a major third above", 4], ["a fourth below", -5]] as const) {
    it(`still passes the struck key with a quiet hum on ${name}, and never counts it unsure`, () => {
      const t = along(offset);
      console.log(`hum along on ${name}: ${t.n} strikes, pass ${pct(t.pass, t.n).toFixed(1)}%, wrong ${t.wrong}, struck key unsure ${t.ownUnsure} ${t.misses.join(" ")}`);
      expect(pct(t.pass, t.n)).toBeGreaterThanOrEqual(90);
      expect(t.wrong).toBe(0);
      expect(t.ownUnsure).toBe(0);
    });
  }
});

describe("legato", { timeout: HEAVY }, () => {
  it("hears a new key struck 400 ms after the previous one is still ringing", () => {
    const pairs: [number, number][] = [[60, 64], [60, 67], [64, 60], [48, 55], [72, 67], [57, 62], [66, 61], [69, 76], [53, 60], [62, 59]];
    let n = 0;
    let pass = 0;
    for (const layer of [1, 2, 3]) {
      for (const [a, b] of pairs) {
        const r = rng(a * 100 + b + layer);
        const sc = scene([{ zone: keyZone(a, layer), at: 0.4 }, { zone: keyZone(b, layer), at: 0.8 }], 1.6, r);
        const events = poll(detector(), sc.stream, r);
        n++;
        const second = events.find((e) => Math.abs(e.onsetTime - sc.onsets[1]!) < 0.08);
        if (second && judge(second, [b]).kind === "pass") pass++;
      }
    }
    console.log(`legato pairs (${n}): B passes ${pct(pass, n).toFixed(1)}%`);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(95);
  });
});

describe("striking a key that is still sounding", { timeout: HEAVY }, () => {
  const keys = [48, 55, 60, 64, 67, 72, 79];

  for (const gap of [0.3, 0.4, 0.5]) {
    for (const letGo of [false, true]) {
      it(`hears the same key struck again ${gap * 1000} ms later${letGo ? ", released 50 ms before" : ", still ringing"}`, () => {
        let n = 0;
        let pass = 0;
        const misses: string[] = [];
        for (const layer of [1, 2, 3]) {
          for (const k of keys) {
            const r = rng(k * 10 + layer);
            const z = keyZone(k, layer);
            const first = letGo ? released(z, gap - 0.05) : z;
            const sc = scene([{ zone: first, at: 0.4 }, { zone: z, at: 0.4 + gap }], 0.4 + gap + 0.8, r);
            const second = poll(detector(), sc.stream, r).find((e) => Math.abs(e.onsetTime - sc.onsets[1]!) < 0.08);
            n++;
            if (second && judge(second, [k]).kind === "pass") pass++;
            else misses.push(`${k}/L${layer}:${second ? second.notes.join("+") : "-"}`);
          }
        }
        console.log(`re-strike after ${gap} s${letGo ? " (released)" : ""}: ${pct(pass, n).toFixed(1)}% pass ${misses.join(" ")}`);
        expect(pct(pass, n)).toBeGreaterThanOrEqual(90);
      });
    }
  }

  it("does not hear a tap or knock on the instrument as the ringing key struck again", () => {
    const keys = [36, 41, 48, 55, 60, 64, 67, 72, 79];
    const reports: string[] = [];
    let n = 0;
    for (const [cutoffHz, levelDb] of [[300, -12], [1000, -18]] as const) {
      for (const after of [1, 2]) {
        for (const layer of [1, 2, 3]) {
          for (const k of keys) {
            const r = rng(k * 5 + layer + cutoffHz);
            const sc = scene([{ zone: keyZone(k, layer), at: 0.4 }], 0.4 + after + 0.8, r);
            let peak = 0;
            for (const v of sc.stream) peak = Math.max(peak, Math.abs(v));
            // A 10 ms noise thump through a one-pole low-pass, `levelDb` below the note's peak.
            const start = FFT + Math.round((0.4 + after) * SR);
            const len = Math.round(0.01 * SR);
            const pole = Math.exp((-2 * Math.PI * cutoffHz) / SR);
            const gain = 4 * peak * dbToGain(levelDb);
            let y = 0;
            for (let i = 0; i < 3 * len; i++) {
              y = (1 - pole) * (i < len ? (r() * 2 - 1) * Math.exp((-3 * i) / len) : 0) + pole * y;
              sc.stream[start + i]! += gain * y;
            }
            const e = poll(detector(), sc.stream, r).find((q) => Math.abs(q.onsetTime - start / SR) < 0.08);
            n++;
            if (e?.notes.includes(k)) reports.push(`${k}/L${layer}@${after}s`);
          }
        }
      }
    }
    console.log(`taps on a ringing note (${n}): ringing key reported ${reports.length} ${reports.join(" ")}`);
    expect(reports.length / n).toBeLessThanOrEqual(0.1);
  });

  it("hears a pedalled melody whose notes all keep ringing", () => {
    const lines = [[60, 62, 64, 65, 67, 65, 64, 62, 60], [67, 64, 60, 64, 67, 72, 67, 64], [55, 60, 64, 67, 64, 60, 55]];
    let n = 0;
    let pass = 0;
    for (const line of lines) {
      for (const gap of [0.25, 0.35, 0.5]) {
        for (const layer of [1, 2, 3]) {
          const r = rng(layer * 7 + line[1]!);
          const sc = scene(line.map((m, i) => ({ zone: keyZone(m, layer), at: 0.4 + i * gap })), 0.4 + line.length * gap + 0.6, r);
          const events = poll(detector(), sc.stream, r);
          line.forEach((m, i) => {
            n++;
            const e = events.find((q) => Math.abs(q.onsetTime - sc.onsets[i]!) < 0.08);
            if (e && judge(e, [m]).kind === "pass") pass++;
          });
        }
      }
    }
    console.log(`pedalled melodies (${n} notes): ${pct(pass, n).toFixed(1)}% pass`);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(90);
  });

  it("hears a chord change that keeps a common tone ringing", () => {
    const changes: [number[], number[]][] = [
      [[60, 64, 67], [60, 65, 69]],
      [[60, 64, 67], [59, 62, 67]],
      [[48, 55], [48, 57]],
      [[57, 60, 64], [57, 62, 65]],
      [[55, 59, 62], [55, 60, 64]],
      [[53, 57, 60], [53, 58, 62]],
    ];
    let n = 0;
    let pass = 0;
    const misses: string[] = [];
    for (const [a, b] of changes) {
      for (const layer of [1, 2, 3]) {
        const r = rng(a[0]! + b[1]! + layer);
        const sc = scene([...a.map((m) => ({ zone: keyZone(m, layer), at: 0.4 })), ...b.map((m) => ({ zone: keyZone(m, layer), at: 1.2 }))], 2.0, r);
        const second = poll(detector(), sc.stream, r).find((e) => Math.abs(e.onsetTime - sc.onsets[a.length]!) < 0.08);
        n++;
        if (second && judge(second, b).kind === "pass") pass++;
        else misses.push(`${a.join(",")}->${b.join(",")}/L${layer}:${second ? second.notes.join("+") : "-"}`);
      }
    }
    console.log(`chord changes with a common tone (${n}): ${pct(pass, n).toFixed(1)}% pass ${misses.join(" ")}`);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(90);
  });
});

describe("the app's own sound", { timeout: HEAVY }, () => {
  it("ignores an onset the app announced and still hears a strike 400 ms later", () => {
    const r = rng(4);
    const sc = scene([{ zone: keyZone(60, 2), at: 0.5 }, { zone: keyZone(64, 2), at: 0.9 }], 1.6, r);
    const det = detector();
    det.markAppSound([60], sc.onsets[0]! - 0.02);
    const events = poll(det, sc.stream, r);
    expect(events).toHaveLength(1);
    expect(events[0]!.notes).toEqual([64]);
    expect(Math.abs(events[0]!.onsetTime - sc.onsets[1]!)).toBeLessThan(0.05);
  });

  it("hears a learner's different note struck 0.2 s after the app's note sounds", () => {
    let n = 0;
    let pass = 0;
    for (const layer of [1, 2]) {
      for (const [app, learner] of [[60, 64], [55, 62], [67, 72], [62, 57]] as const) {
        const r = rng(app + learner + layer);
        const sc = scene([{ zone: keyZone(app, layer), at: 0.5 }, { zone: keyZone(learner, layer), at: 0.7 }], 1.6, r);
        const det = detector();
        // The app announces its note 40 ms before the microphone hears it; the learner comes in 0.2 s after it sounds.
        det.markAppSound([app], sc.onsets[0]! - 0.04);
        const events = poll(det, sc.stream, r);
        n++;
        const e = events.find((q) => Math.abs(q.onsetTime - sc.onsets[1]!) < 0.08);
        if (e && judge(e, [learner]).kind === "pass") pass++;
        expect(events.every((q) => Math.abs(q.onsetTime - sc.onsets[0]!) > 0.08)).toBe(true);
      }
    }
    console.log(`learner 0.2 s after an app note: ${pass}/${n} pass`);
    expect(pass).toBeGreaterThanOrEqual(n - 1);
  });

  it("does not blame the learner for app notes that start inside their strike's window", () => {
    const kinds: string[] = [];
    for (const layer of [1, 2]) {
      for (const m of [64, 67, 72, 76]) {
        const r = rng(m * 3 + layer);
        const sc = scene([{ zone: keyZone(m, layer), at: 0.5 }, { zone: keyZone(48, 1), at: 0.58 }, { zone: keyZone(55, 1), at: 0.58 }], 1.6, r);
        const det = detector();
        det.markAppSound([48, 55], sc.onsets[1]! - 0.03);
        const e = poll(det, sc.stream, r).find((q) => Math.abs(q.onsetTime - sc.onsets[0]!) < 0.08);
        kinds.push(e ? judge(e, [m]).kind : "none");
      }
    }
    console.log(`learner 80 ms ahead of an app chord: ${kinds.join(",")}`);
    expect(kinds).not.toContain("wrong");
    expect(kinds.filter((k) => k === "pass").length).toBeGreaterThanOrEqual(4);
  });

  it("never lets a late echo of any app note through, octave ghosts included", () => {
    const leaks: string[] = [];
    for (const late of [0.2, 0.3]) {
      for (const z of attackZones()) {
        const r = rng(z.root + z.layer);
        const sc = scene([{ zone: z, at: 0.6 }], 1.2, r);
        const det = detector();
        det.markAppSound([z.root], sc.onsets[0]! - late);
        for (const e of poll(det, sc.stream, r)) leaks.push(`${z.root}/L${z.layer}+${late}:${e.notes.join("+")}`);
      }
    }
    console.log(`late echoes leaked: ${leaks.length} ${leaks.join(" ")}`);
    expect(leaks).toEqual([]);
  });

  it("drops a late echo of the announced notes but not a different note", () => {
    const echo = (heardMidi: number): HeardEvent[] => {
      const r = rng(heardMidi);
      const sc = scene([{ zone: keyZone(heardMidi, 2), at: 0.6 }], 1.2, r);
      const det = detector();
      det.markAppSound([60], sc.onsets[0]! - 0.3);
      return poll(det, sc.stream, r);
    };
    expect(echo(60)).toHaveLength(0);
    expect(echo(64).map((e) => e.notes)).toEqual([[64]]);
    expect(echo(72).map((e) => e.notes)).toEqual([[72]]);
  });
});

describe("the app's own sound under Transpose", { timeout: HEAVY }, () => {
  /** Key 60 struck by the app, its sound reaching the microphone 0.3 s later; returns what the detector reports. */
  const lateEcho = (transpose: number, tuning: { transpose: number; cents: number }, markSounding: boolean): HeardEvent[] => {
    const engine = new PianoEngine();
    engine.setSettings({ transpose });
    const sounded = engine.soundingNotes(60);
    const r = rng(60 + transpose);
    const sc = scene([{ zone: keyZone(sounded[0]!, 2), at: 0.6 }], 1.2, r);
    const det = detector(tuning);
    det.markAppSound(markSounding ? sounded : [60], sc.onsets[0]! - 0.3);
    return poll(det, sc.stream, r);
  };

  it("hears the transposed pitch the speakers sound for a key", () => {
    const engine = new PianoEngine();
    engine.setSettings({ transpose: 2, partOctave: { main: 1, dual: -1, split: 0 }, dualEnabled: true });
    expect(engine.soundingNotes(60)).toEqual([74, 50]);
    engine.setSettings({ transpose: 0, dualEnabled: false, partOctave: { main: 0, dual: 0, split: 0 } });
    expect(engine.soundingNotes(60)).toEqual([60]);
  });

  it("does not return an app note under Settings Transpose +2 as a wrong note", () => {
    expect(lateEcho(2, { transpose: 0, cents: 0 }, true)).toHaveLength(0);
    // Marking the key instead of the pitch sounded is the old behaviour: the echo reads as a different note.
    expect(lateEcho(2, { transpose: 0, cents: 0 }, false).map((e) => judge(e, [60]).kind)).toEqual(["wrong"]);
  });

  it("keeps the app's Transpose apart from the keyboard's own calibration transpose", () => {
    // A keyboard that sounds 3 above its keys, and an app transposed +2: the room hears 62 for the app's key 60.
    expect(lateEcho(2, { transpose: 3, cents: 0 }, true)).toHaveLength(0);
  });
});

describe("tuning", { timeout: HEAVY }, () => {
  it("reports the key pressed when the keyboard sounds a transposition higher", () => {
    const r = rng(2);
    const sc = scene([{ zone: keyZone(62, 2), at: 0.5 }], 1.2, r);
    const events = poll(detector({ transpose: 2, cents: 0 }), sc.stream, r);
    expect(events).toHaveLength(1);
    expect(events[0]!.notes).toContain(60);
    expect(judge(events[0]!, [60]).kind).toBe("pass");
  });

  it("calibrates from a middle-C strike on a keyboard sounding 2 semitones and 15 cents high", () => {
    const r = rng(3);
    const sc = scene([{ zone: keyZone(62, 2, 15), at: 0.5 }], 1.2, r);
    const [e] = poll(detector(), sc.stream, r);
    const t = tuningFromStrike(e!);
    console.log(`calibration of +2 st +15 c: transpose ${t.transpose}, cents ${t.cents.toFixed(1)}`);
    expect(t.transpose).toBe(2);
    expect(Math.abs(t.cents - 15)).toBeLessThanOrEqual(5);
    expect(t.heard).toBe(62);
  });

  it("calibrates to nothing on an unshifted C4, on every velocity layer", () => {
    for (const z of attackZones().filter((q) => q.root === 60)) {
      const r = rng(z.layer);
      const sc = scene([{ zone: z, at: 0.5 }], 1.2, r);
      const [e] = poll(detector(), sc.stream, r);
      const t = tuningFromStrike(e!);
      expect(t.transpose).toBe(0);
      expect(Math.abs(t.cents)).toBeLessThanOrEqual(5);
    }
  });

  it("then hears the shifted keyboard correctly with the calibrated tuning", () => {
    const r = rng(6);
    const calib = poll(detector(), scene([{ zone: keyZone(62, 2, 15), at: 0.5 }], 1.2, r).stream, r)[0]!;
    const t = tuningFromStrike(calib);
    const sc = scene([{ zone: keyZone(67, 2, 15), at: 0.5 }], 1.2, r);
    const events = poll(detector({ transpose: t.transpose, cents: t.cents }), sc.stream, r);
    expect(events).toHaveLength(1);
    expect(judge(events[0]!, [65]).kind).toBe("pass");
  });
});

describe("cost", { timeout: HEAVY }, () => {
  it("keeps update() cheap on every frame and on the frames that analyse", () => {
    const r = rng(11);
    const quiet = noise(4 * SR + FFT, -70, r);
    const idle: number[] = [];
    const d2 = detector();
    for (let i = 0; i < 400; i++) {
      const idx = FFT + i * 400;
      const t0 = performance.now();
      d2.update(quiet.subarray(idx - FFT, idx), idx / SR);
      idle.push(performance.now() - t0);
    }
    const strikes = [60, 72, 48, 64, 67, 55].map((midi, i) => ({ zone: keyZone(midi, 2), at: 0.4 + 0.6 * i }));
    const sc = scene(strikes, 4.2, r);
    const analysed: number[] = [];
    const all: number[] = [];
    const d3 = detector();
    for (let t = FFT / SR; t < sc.stream.length / SR; t += 1 / 60) {
      const idx = Math.round(t * SR);
      const t0 = performance.now();
      const e = d3.update(sc.stream.subarray(idx - FFT + 1, idx + 1), idx / SR);
      const ms = performance.now() - t0;
      all.push(ms);
      if (e) analysed.push(ms);
    }
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const sorted = [...all].sort((x, y) => x - y);
    const p95 = sorted[Math.floor(0.95 * (sorted.length - 1))]!;
    console.log(
      `cost: update() over a played stream mean ${mean(all).toFixed(3)} ms p95 ${p95.toFixed(3)} ms max ${sorted[sorted.length - 1]!.toFixed(2)} ms (${all.length} calls); quiet ${mean(idle.slice(10)).toFixed(3)} ms; analysing frames ${mean(analysed).toFixed(2)} ms (${analysed.length})`,
    );
    expect(analysed.length).toBe(strikes.length);
    // Generous for slow, coverage-instrumented runners; still catches an order-of-magnitude regression (16.7 ms per frame at 60 fps).
    expect(mean(all)).toBeLessThan(2);
    expect([...analysed].sort((x, y) => x - y)[analysed.length >> 1]!).toBeLessThan(25);
  });
});
