// Real-piano accuracy of the microphone listener: Salamander attack zones played through the browser-like poller.
import { describe, expect, it } from "vitest";
import { NoteDetector } from "../../src/listen/detector";
import type { HeardEvent } from "../../src/listen/detector";
import { judge } from "../../src/listen/judge";
import { addReverb, attackZones, keyZone, noise, poll, rng, scene, SR } from "./listenAudio";

const pct = (n: number, d: number): number => (100 * n) / d;
/** Real-sample scenarios run many strikes; a slow CI runner with coverage instrumentation needs the headroom. */
const HEAVY = 60_000;

function strike(zoneNotes: { midi: number; layer: number; at: number; gainDb?: number }[], seed: number, seconds = 1.0): { events: HeardEvent[]; onsets: number[] } {
  const r = rng(seed);
  const sc = scene(
    zoneNotes.map((n) => ({ zone: keyZone(n.midi, n.layer), at: n.at, ...(n.gainDb === undefined ? {} : { gainDb: n.gainDb }) })),
    seconds,
    r,
  );
  const events = poll(new NoteDetector({ sampleRate: SR }), sc.stream, r);
  return { events, onsets: sc.onsets };
}

describe("single notes on every recorded attack zone", { timeout: HEAVY }, () => {
  it("hears each strike once and names it", () => {
    let n = 0;
    let one = 0;
    let pass = 0;
    let wrongSemitone = 0;
    let semitoneTrials = 0;
    let notPassOctave = 0;
    let octaveTrials = 0;
    for (const seed of [1, 2]) {
      for (const z of attackZones()) {
        const r = rng(seed * 1000 + z.root * 10 + z.layer);
        const sc = scene([{ zone: z, at: 0.4 }], 1.0, r);
        const events = poll(new NoteDetector({ sampleRate: SR }), sc.stream, r);
        n++;
        if (events.length !== 1) continue;
        one++;
        const e = events[0]!;
        if (judge(e, [z.root]).kind === "pass") pass++;
        for (const d of [-1, 1]) {
          semitoneTrials++;
          if (judge(e, [z.root + d]).kind === "wrong") wrongSemitone++;
        }
        for (const d of [-12, 12]) {
          octaveTrials++;
          if (judge(e, [z.root + d]).kind !== "pass") notPassOctave++;
        }
      }
    }
    console.log(
      `single notes (${n} strikes): one event ${pct(one, n).toFixed(1)}%, pass ${pct(pass, n).toFixed(1)}%, root+-1 wrong ${pct(wrongSemitone, semitoneTrials).toFixed(1)}%, root+-12 not pass ${pct(notPassOctave, octaveTrials).toFixed(1)}%`,
    );
    expect(pct(one, n)).toBeGreaterThanOrEqual(98);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(98);
    expect(pct(wrongSemitone, semitoneTrials)).toBeGreaterThanOrEqual(97);
    expect(pct(notPassOctave, octaveTrials)).toBeGreaterThanOrEqual(95);
  });
});

describe("all 61 keys", { timeout: HEAVY }, () => {
  it("passes on the softest and loudest layers", () => {
    let n = 0;
    let pass = 0;
    const misses: string[] = [];
    for (const layer of [0, 3]) {
      for (let midi = 36; midi <= 96; midi++) {
        const { events } = strike([{ midi, layer, at: 0.4 }], 5000 + midi * 7 + layer);
        n++;
        if (events.length === 1 && judge(events[0]!, [midi]).kind === "pass") pass++;
        else misses.push(`${midi}/L${layer}`);
      }
    }
    console.log(`61 keys, softest+loudest (${n} strikes): pass ${pct(pass, n).toFixed(1)}% misses ${misses.join(",")}`);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(97);
  });
});

describe("chords", { timeout: HEAVY }, () => {
  const polyphonic: Record<string, number[]> = {
    "C4-E4-G4": [60, 64, 67],
    "A3-C4-E4": [57, 60, 64],
    "F3-A3-C4": [53, 57, 60],
    "G2-D3-G3": [43, 50, 55],
    "C5-E5-G5": [72, 76, 79],
    "C3-G3": [48, 55],
    "E4-G4": [64, 67],
  };
  const octaves: Record<string, number[]> = { "C4+C5": [60, 72], "G2+G3": [43, 55] };

  /** 9 strikes per chord (layers 1-3, three seeds) with 0-20 ms onset spread; plus the same chord missing one note. */
  function chordTrials(chords: Record<string, number[]>): { pass: number; n: number; missing: number; missingN: number } {
    let pass = 0;
    let n = 0;
    let missing = 0;
    let missingN = 0;
    for (const [name, notes] of Object.entries(chords)) {
      for (const layer of [1, 2, 3]) {
        for (const seed of [1, 2, 3]) {
          const r = rng(seed * 77 + layer + notes[0]!);
          const { events } = strike(
            notes.map((midi) => ({ midi, layer, at: 0.4 + r() * 0.02, gainDb: (r() - 0.5) * 4 })),
            seed * 31 + layer + notes[0]!,
          );
          n++;
          if (events.length === 1 && judge(events[0]!, notes).kind === "pass") pass++;
          else console.log(`  chord ${name} L${layer} s${seed} not passed: ${events.map((e) => e.notes.join(",")).join(" | ")}`);
          if (seed !== 1) continue;
          for (let left = 0; left < notes.length; left++) {
            const rest = notes.filter((_, i) => i !== left);
            const { events: ev } = strike(
              rest.map((midi) => ({ midi, layer, at: 0.4 + r() * 0.02 })),
              seed * 53 + layer + left,
            );
            missingN++;
            if (ev.length === 0 || judge(ev[0]!, notes).kind !== "pass") missing++;
          }
        }
      }
    }
    return { pass, n, missing, missingN };
  }

  it("names every note of triads and dyads, and notices a missing one", () => {
    const t = chordTrials(polyphonic);
    console.log(`chords (${t.n} strikes): pass ${pct(t.pass, t.n).toFixed(1)}%, one note left out -> not pass ${pct(t.missing, t.missingN).toFixed(1)}% (${t.missingN} trials)`);
    expect(pct(t.pass, t.n)).toBeGreaterThanOrEqual(95);
    expect(pct(t.missing, t.missingN)).toBeGreaterThanOrEqual(90);
  });

  it("names both notes of an octave dyad", () => {
    const t = chordTrials(octaves);
    console.log(`octave dyads (${t.n} strikes): pass ${pct(t.pass, t.n).toFixed(1)}%, upper note left out -> not pass ${pct(t.missing, t.missingN).toFixed(1)}% (${t.missingN} trials)`);
    expect(pct(t.pass, t.n)).toBeGreaterThanOrEqual(85);
  });
});

describe("noise and a room", { timeout: HEAVY }, () => {
  it("keeps naming notes through 20 dB SNR white noise and a 0.5 s reverb", () => {
    let n = 0;
    let pass = 0;
    let wrong = 0;
    let wrongTrials = 0;
    for (const z of attackZones()) {
      const r = rng(z.root * 13 + z.layer);
      const sc = scene([{ zone: z, at: 0.4 }], 1.4, r);
      const from = Math.round(0.57 * SR);
      const to = Math.round(1.37 * SR);
      let energy = 0;
      for (let i = from; i < to; i++) energy += sc.stream[i]! ** 2;
      const rmsDb = 10 * Math.log10(energy / (to - from));
      const room = addReverb(sc.stream, 0.5, -6, r);
      const hiss = noise(room.length, rmsDb - 20, r);
      for (let i = 0; i < room.length; i++) room[i]! += hiss[i]!;
      const events = poll(new NoteDetector({ sampleRate: SR }), room, r);
      n++;
      const e = events[0];
      if (events.length === 1 && judge(e!, [z.root]).kind === "pass") pass++;
      for (const d of [-1, 1]) {
        wrongTrials++;
        if (e && judge(e, [z.root + d]).kind === "wrong") wrong++;
      }
    }
    console.log(`noise + reverb (${n} strikes): pass ${pct(pass, n).toFixed(1)}%, root+-1 wrong ${pct(wrong, wrongTrials).toFixed(1)}%`);
    expect(pct(pass, n)).toBeGreaterThanOrEqual(95);
    expect(pct(wrong, wrongTrials)).toBeGreaterThanOrEqual(93);
  });
});

describe("latency", { timeout: HEAVY }, () => {
  it("completes every analysis within 250 ms of the true onset", () => {
    const latencies: number[] = [];
    for (const z of attackZones()) {
      const r = rng(z.root * 17 + z.layer);
      const sc = scene([{ zone: z, at: 0.4 }], 0.8, r);
      for (const e of poll(new NoteDetector({ sampleRate: SR }), sc.stream, r)) latencies.push(e.analysisTime - sc.onsets[0]!);
    }
    expect(latencies.length).toBeGreaterThanOrEqual(attackZones().length);
    const worst = Math.max(...latencies);
    const mean = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    console.log(`latency over ${latencies.length} events: mean ${(mean * 1000).toFixed(0)} ms, worst ${(worst * 1000).toFixed(0)} ms`);
    expect(worst).toBeLessThanOrEqual(0.25);
  });
});
