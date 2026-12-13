import { describe, expect, it } from "vitest";
import {
  attackDelaySec,
  clickScoreDb,
  envelopeDb,
  kWeight,
  rmsDb,
  rt60Sec,
  spectralCentroidHz,
  thirdOctaveDb,
  tuningCents,
} from "../audio/metrics";

const SR = 32000;

function tone(hz: number, seconds: number, partials: number[] = [1], decayPerSec = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    let s = 0;
    partials.forEach((amp, n) => {
      s += amp * Math.sin(2 * Math.PI * hz * (n + 1) * t);
    });
    out[i] = s * Math.exp(-decayPerSec * t);
  }
  return out;
}

describe("audio QA instruments measure what they claim", () => {
  it("rms of a full-scale sine is -3 dB", () => {
    expect(rmsDb(tone(440, 1))).toBeCloseTo(-3.01, 1);
  });

  it("tuning is resolved to a fraction of a cent", () => {
    const hz = 261.6256 * 2 ** (7 / 1200);
    const cents = tuningCents(tone(hz, 1.2, [1, 0.4, 0.2]), SR, 261.6256, 3200, 32000);
    expect(cents).not.toBeNull();
    expect(Math.abs(cents! - 7)).toBeLessThan(0.3);
  });

  it("tuning falls back to the second partial when the bass fundamental is weak", () => {
    const hz = 65.406 * 2 ** (-4 / 1200);
    const cents = tuningCents(tone(hz, 1.5, [0.01, 1, 0.5]), SR, 65.406, 3200, 40000);
    expect(Math.abs(cents! + 4)).toBeLessThan(0.5);
  });

  it("K-weighting passes 1 kHz near +0.7 dB and removes sub-bass", () => {
    const ref = tone(1000, 1);
    expect(rmsDb(kWeight(ref, SR), 3200) - rmsDb(ref, 3200)).toBeCloseTo(0.69, 0);
    const sub = tone(20, 2);
    expect(rmsDb(kWeight(sub, SR), 16000) - rmsDb(sub, 16000)).toBeLessThan(-10);
  });

  it("click score separates a smooth fade from a discontinuity", () => {
    const smooth = tone(220, 1, [1, 0.3], 3);
    const event = 16000;
    for (let i = event; i < smooth.length; i++) smooth[i] = smooth[i]! * Math.exp(-(i - event) / (0.03 * SR));
    expect(clickScoreDb(smooth, SR, event)).toBeLessThan(3);
    // Cut a quarter period after a zero crossing, where a real hard stop does the most damage.
    const cutAt = event + 36;
    const cut = tone(220, 1, [1, 0.3], 3);
    for (let i = cutAt; i < cut.length; i++) cut[i] = 0;
    expect(clickScoreDb(cut, SR, cutAt)).toBeGreaterThan(15);
  });

  it("click score ignores inaudible steps but still flags a -60 dBFS click", () => {
    const quiet = (amplitude: number) => {
      const x = new Float32Array(SR);
      for (let i = 0; i < 16036; i++) x[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / SR);
      return x;
    };
    expect(clickScoreDb(quiet(10 ** (-100 / 20)), SR, 16036)).toBeLessThan(6);
    expect(clickScoreDb(quiet(10 ** (-60 / 20)), SR, 16036)).toBeGreaterThan(6);
  });

  it("attack delay, envelope, centroid, bands and RT60 behave on synthetic signals", () => {
    const delayed = new Float32Array(SR);
    delayed.set(tone(440, 0.5), Math.round(0.005 * SR));
    expect(attackDelaySec(delayed, SR, 0)).toBeCloseTo(0.005, 3);

    const env = envelopeDb(tone(440, 2, [1], 3), SR, 0.1);
    expect(env[0]! - env[10]!).toBeGreaterThan(20);

    expect(spectralCentroidHz(tone(500, 0.5, [1, 1, 1]), SR, 0, 8192)).toBeGreaterThan(spectralCentroidHz(tone(500, 0.5), SR, 0, 8192));

    const bands = thirdOctaveDb(tone(1000, 0.5), SR, 0, 8192);
    expect(bands.indexOf(Math.max(...bands))).toBe(10);

    let seed = 1;
    const noise = new Float32Array(SR * 3);
    for (let i = 0; i < noise.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 10 ** ((-60 * (i / SR)) / 2.0 / 20);
    }
    expect(rt60Sec(noise, SR)).toBeGreaterThan(1.8);
    expect(rt60Sec(noise, SR)).toBeLessThan(2.2);
  });
});
