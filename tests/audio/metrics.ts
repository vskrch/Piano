// Environment-agnostic audio measurements used by the audio QA harness (browser) and reference checks (Node).

export function meanSquare(x: Float32Array, start = 0, end = x.length): number {
  const a = Math.max(0, Math.floor(start));
  const b = Math.min(x.length, Math.floor(end));
  if (b <= a) return 0;
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return s / (b - a);
}

export function toDb(power: number, floor = -150): number {
  return power > 0 ? Math.max(floor, 10 * Math.log10(power)) : floor;
}

export function rmsDb(x: Float32Array, start = 0, end = x.length): number {
  return toDb(meanSquare(x, start, end));
}

export function peakAbs(x: Float32Array, start = 0, end = x.length): number {
  let p = 0;
  for (let i = Math.max(0, start); i < Math.min(x.length, end); i++) p = Math.max(p, Math.abs(x[i]!));
  return p;
}

export function mixToMono(channels: Float32Array[]): Float32Array {
  const n = channels[0]?.length ?? 0;
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] = out[i]! + ch[i]! / channels.length;
  return out;
}

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

function runBiquad(x: Float32Array, f: Biquad): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const yi = f.b0 * xi + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = yi;
    y[i] = yi;
  }
  return y;
}

/** ITU-R BS.1770 K-weighting (pre-filter shelf + RLB high-pass) for any sample rate. */
export function kWeight(x: Float32Array, sampleRate: number): Float32Array {
  let K = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  const Vh = 10 ** (3.999843853973347 / 20);
  const Vb = Vh ** 0.4996667741545416;
  let Q = 0.7071752369554196;
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  K = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const highpass: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return runBiquad(runBiquad(x, shelf), highpass);
}

export function highpass(x: Float32Array, sampleRate: number, hz: number): Float32Array {
  const w = (2 * Math.PI * hz) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return runBiquad(x, {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  });
}

/** RMS envelope in dB over consecutive windows. */
export function envelopeDb(x: Float32Array, sampleRate: number, windowSec = 0.05): number[] {
  const w = Math.max(1, Math.round(windowSec * sampleRate));
  const out: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) out.push(rmsDb(x, i, i + w));
  return out;
}

export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const vr = re[b]! * cr - im[b]! * ci;
        const vi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - vr; im[b] = im[a]! - vi;
        re[a] = re[a]! + vr; im[a] = im[a]! + vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Hann-windowed, zero-padded magnitude spectrum (linear) of x[start, start+len). */
export function magnitudeSpectrum(x: Float32Array, start: number, len: number, fftSize: number): Float64Array {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let i = 0; i < len && start + i < x.length; i++) {
    re[i] = (x[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)));
  }
  fftRadix2(re, im);
  const mag = new Float64Array(fftSize / 2);
  for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k]!, im[k]!);
  return mag;
}

/** Strongest spectral peak within ±searchCents of targetHz, refined by parabolic interpolation on log magnitude. */
export function peakNear(mag: Float64Array, sampleRate: number, fftSize: number, targetHz: number, searchCents = 60): { hz: number; db: number } | null {
  const binHz = sampleRate / fftSize;
  const lo = Math.max(1, Math.floor((targetHz * 2 ** (-searchCents / 1200)) / binHz));
  const hi = Math.min(mag.length - 2, Math.ceil((targetHz * 2 ** (searchCents / 1200)) / binHz));
  let best = -1;
  for (let k = lo; k <= hi; k++) if (best < 0 || mag[k]! > mag[best]!) best = k;
  if (best < 1) return null;
  const a = Math.log(mag[best - 1]! + 1e-12);
  const b = Math.log(mag[best]! + 1e-12);
  const c = Math.log(mag[best + 1]! + 1e-12);
  const denom = a - 2 * b + c;
  const delta = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return { hz: (best + Math.max(-0.5, Math.min(0.5, delta))) * binHz, db: 20 * Math.log10(mag[best]! + 1e-12) };
}

/**
 * Tuning of a sustained tone in cents relative to expectedHz. Uses the fundamental unless it is far weaker than
 * the second partial (low bass), in which case the second partial is used.
 */
export function tuningCents(x: Float32Array, sampleRate: number, expectedHz: number, start: number, len: number): number | null {
  const fftSize = 1 << Math.ceil(Math.log2(Math.max(len * 4, 65536)));
  const mag = magnitudeSpectrum(x, start, len, fftSize);
  const p1 = peakNear(mag, sampleRate, fftSize, expectedHz);
  const p2 = peakNear(mag, sampleRate, fftSize, expectedHz * 2);
  if (!p1 && !p2) return null;
  if (p1 && (!p2 || p1.db > p2.db - 18)) return 1200 * Math.log2(p1.hz / expectedHz);
  return 1200 * Math.log2(p2!.hz / (expectedHz * 2));
}

/**
 * Spectral centroid weighted by magnitude (the common MIR definition, as in librosa). Power weighting would let
 * the fundamental swamp the upper partials that carry most perceived brightness.
 */
export function spectralCentroidHz(x: Float32Array, sampleRate: number, start: number, len: number): number {
  const fftSize = 1 << Math.ceil(Math.log2(len));
  const mag = magnitudeSpectrum(x, start, len, fftSize);
  let num = 0;
  let den = 0;
  for (let k = 1; k < mag.length; k++) {
    num += mag[k]! * ((k * sampleRate) / fftSize);
    den += mag[k]!;
  }
  return den > 0 ? num / den : 0;
}

/** Audibility floor for click spikes: HF energy at or below -90 dBFS is under the hearing threshold at normal gain. */
export const CLICK_FLOOR_DBFS = -90;

/**
 * Click detector: the loudest high-frequency (>8 kHz, 4th-order) 1 ms frame right after an event, relative to the
 * loudest frame in the 60 ms before it, with both sides floored at CLICK_FLOOR_DBFS. Comparing peaks to peaks keeps
 * steady periodic HF (such as linear-interpolation images of a resampled tone) from reading as a click. Returns dB:
 * smooth fades score at or below 0 dB, new audible discontinuities score high.
 */
export function clickScoreDb(x: Float32Array, sampleRate: number, eventSample: number, hfHz = 8000): number {
  const from = Math.max(0, eventSample - Math.round(0.08 * sampleRate));
  const to = Math.min(x.length, eventSample + Math.round(0.02 * sampleRate));
  const seg = highpass(highpass(x.subarray(from, to), sampleRate, hfHz), sampleRate, hfHz);
  const frame = Math.max(1, Math.round(0.001 * sampleRate));
  const ev = eventSample - from;
  let before = 0;
  for (let i = Math.max(0, ev - Math.round(0.06 * sampleRate)); i + frame <= ev; i += frame) before = Math.max(before, meanSquare(seg, i, i + frame));
  let after = 0;
  for (let i = ev; i + frame <= Math.min(seg.length, ev + Math.round(0.012 * sampleRate)); i += frame) {
    after = Math.max(after, meanSquare(seg, i, i + frame));
  }
  const floor = 10 ** (CLICK_FLOOR_DBFS / 10);
  return 10 * Math.log10(Math.max(after, floor) / Math.max(before, floor));
}

/** Seconds from an onset to the first sample within `belowPeakDb` of the attack peak (default: 20 dB). */
export function attackDelaySec(x: Float32Array, sampleRate: number, onsetSample: number, windowSec = 0.1, belowPeakDb = 20): number {
  const end = Math.min(x.length, onsetSample + Math.round(windowSec * sampleRate));
  const peak = peakAbs(x, onsetSample, end);
  const threshold = peak * 10 ** (-belowPeakDb / 20);
  for (let i = onsetSample; i < end; i++) if (Math.abs(x[i]!) >= threshold) return (i - onsetSample) / sampleRate;
  return windowSec;
}

/** Reverberation time from an impulse response by Schroeder integration (T20 extrapolated to 60 dB). */
export function rt60Sec(ir: Float32Array, sampleRate: number): number {
  const energy = new Float64Array(ir.length);
  let acc = 0;
  for (let i = ir.length - 1; i >= 0; i--) {
    acc += ir[i]! * ir[i]!;
    energy[i] = acc;
  }
  const total = energy[0]!;
  if (!(total > 0)) return 0;
  let t5 = -1;
  let t25 = -1;
  for (let i = 0; i < ir.length; i++) {
    const db = 10 * Math.log10(energy[i]! / total);
    if (t5 < 0 && db <= -5) t5 = i;
    if (t25 < 0 && db <= -25) {
      t25 = i;
      break;
    }
  }
  if (t5 < 0 || t25 < 0) return (ir.length / sampleRate) * 3;
  return ((t25 - t5) / sampleRate) * 3;
}

/** One-third-octave band levels (dB) between 100 Hz and 10 kHz over x[start, start+len). */
export function thirdOctaveDb(x: Float32Array, sampleRate: number, start: number, len: number): number[] {
  const fftSize = 1 << Math.ceil(Math.log2(len));
  const mag = magnitudeSpectrum(x, start, len, fftSize);
  const bands: number[] = [];
  for (let i = 0; i <= 20; i++) {
    const center = 100 * 2 ** (i / 3);
    const lo = center * 2 ** (-1 / 6);
    const hi = center * 2 ** (1 / 6);
    let e = 0;
    for (let k = Math.ceil((lo * fftSize) / sampleRate); k <= Math.floor((hi * fftSize) / sampleRate) && k < mag.length; k++) {
      e += mag[k]! * mag[k]!;
    }
    bands.push(toDb(e));
  }
  return bands;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))]!;
}
