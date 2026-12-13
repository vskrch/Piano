import { frequencyHz, noteName } from "../music/pitch";
import type { DetectedTone } from "./tone";

const FFT_SIZE = 2048;
const HOP = 512;
const LEAD_MIDI_MIN = 55;
const LEAD_MIDI_MAX = 79;
const MIXED_SKYLINE_LEAP = 7;

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const even = i + k;
        const odd = even + len / 2;
        const vRe = re[odd]! * wRe - im[odd]! * wIm;
        const vIm = re[odd]! * wIm + im[odd]! * wRe;
        const uRe = re[even]!;
        const uIm = im[even]!;
        re[even] = uRe + vRe;
        im[even] = uIm + vIm;
        re[odd] = uRe - vRe;
        im[odd] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
}

/**
 * Follows the strongest stable pitch in the sung/lead register. Mixed film recordings put short
 * high mix notes above that line, so a highest-note skyline jumps around the tune.
 */
export function leadFromPcm(pcm: Float32Array, sampleRate: number): DetectedTone[] {
  if (!(sampleRate > 0) || pcm.length < FFT_SIZE) return [];
  const hann = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1))));
  const pitches = LEAD_MIDI_MAX - LEAD_MIDI_MIN + 1;
  const scores: number[][] = [];
  const times: number[] = [];
  const peaks: number[] = [];
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const mag = new Float64Array(FFT_SIZE / 2);
  const bins = Array.from({ length: pitches }, (_, index) => {
    const fundamental = frequencyHz(LEAD_MIDI_MIN + index, 440) * FFT_SIZE / sampleRate;
    return [1, 0.55, 0.35, 0.22, 0.12].flatMap((weight, harmonic) => {
      const pos = fundamental * (harmonic + 1);
      const bin = Math.floor(pos);
      if (bin < 1 || bin >= mag.length - 1 || pos * sampleRate / FFT_SIZE >= sampleRate / 2 - 20) return [];
      return [{ bin, weight, fraction: pos - bin }];
    });
  });
  for (let start = 0; start + FFT_SIZE <= pcm.length; start += HOP) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) re[i] = pcm[start + i]! * hann[i]!;
    fft(re, im);
    for (let b = 1; b < FFT_SIZE / 2; b++) mag[b] = Math.hypot(re[b]!, im[b]!);
    const row: number[] = [];
    let peak = 1e-9;
    for (const harmonics of bins) {
      let salience = 0;
      // Interpolate at the requested pitch so adjacent semitones do not share a peak.
      for (const { bin, weight, fraction } of harmonics) {
        salience += weight * (mag[bin]! + fraction * (mag[bin + 1]! - mag[bin]!));
      }
      row.push(salience);
      if (salience > peak) peak = salience;
    }
    peaks.push(peak);
    scores.push(row.map((value) => value / peak));
    // Stamp each frame at its window centre; the window start would put every note 46 ms early.
    times.push((start + FFT_SIZE / 2) / sampleRate);
  }
  if (!scores.length) return [];

  const frames = scores.length;
  const unvoiced = 0.28;
  const states = pitches + 1;
  const trans = Array.from({ length: states }, () => new Float64Array(states).fill(-4));
  for (let a = 0; a < pitches; a++) {
    for (let b = 0; b < pitches; b++) {
      const leap = Math.abs(a - b);
      trans[a]![b] = leap <= 5 ? -0.28 * leap : -0.28 * 5 - 0.7 * (leap - 5);
    }
    trans[a]![pitches] = -1.5;
    trans[pitches]![a] = -1.3;
  }
  trans[pitches]![pitches] = -0.15;

  let previous = new Float64Array(states);
  let next = new Float64Array(states);
  const back = Array.from({ length: frames }, () => new Int16Array(states));
  for (let s = 0; s < pitches; s++) previous[s] = Math.log(scores[0]![s]! + 1e-6);
  previous[pitches] = Math.log(unvoiced);
  for (let t = 1; t < frames; t++) {
    for (let s = 0; s < states; s++) {
      let best = -1e9;
      let arg = 0;
      for (let prev = 0; prev < states; prev++) {
        const value = previous[prev]! + trans[prev]![s]!;
        if (value > best) {
          best = value;
          arg = prev;
        }
      }
      back[t]![s] = arg;
      const emit = s === pitches ? unvoiced : scores[t]![s]!;
      next[s] = best + Math.log(emit + 1e-6);
    }
    [previous, next] = [next, previous];
  }

  const path = new Int16Array(frames);
  let last = 0;
  for (let s = 1; s < states; s++) if (previous[s]! > previous[last]!) last = s;
  path[frames - 1] = last;
  for (let t = frames - 1; t > 0; t--) path[t - 1] = back[t]![path[t]!]!;

  const maxPeak = peaks.reduce((a, b) => Math.max(a, b), 0);
  const notes: DetectedTone[] = [];
  let current: { midi: number; start: number; end: number; peak: number } | null = null;
  const flush = () => {
    if (!current) return;
    const durationMs = Math.round((current.end - current.start) * 1000);
    if (durationMs >= 100) {
      // Cross-check the spectral path against waveform repetition at the proposed pitch.
      const hz = frequencyHz(current.midi, 440);
      const lag = Math.round(sampleRate / hz);
      const first = Math.round(current.start * sampleRate);
      const last = Math.min(pcm.length, Math.round(current.end * sampleRate));
      let energy = 0;
      let product = 0;
      for (let i = first + lag; i < last; i++) {
        const a = pcm[i]!;
        const b = pcm[i - lag]!;
        energy += a * a + b * b;
        product += a * b;
      }
      const confidence = energy > 0 ? 2 * product / energy : 0;
      if (confidence < 0.1) {
        current = null;
        return;
      }
      const startMs = Math.round(current.start * 1000);
      notes.push({
        midi: current.midi,
        note: noteName(current.midi),
        hz,
        startMs,
        endMs: startMs + durationMs,
        durationMs,
        velocity: Math.round(42 + 66 * Math.sqrt(current.peak / maxPeak)),
        confidence,
      });
    }
    current = null;
  };
  for (let t = 0; t < frames; t++) {
    const midi = path[t] === pitches ? null : LEAD_MIDI_MIN + path[t]!;
    const t0 = times[t]!;
    if (midi == null || peaks[t]! < maxPeak * 0.01) {
      flush();
      continue;
    }
    if (current && current.midi === midi && t0 - current.end < 0.09) {
      current.end = t0 + HOP / sampleRate;
      current.peak = Math.max(current.peak, peaks[t]!);
    } else {
      flush();
      current = { midi, peak: peaks[t]!, start: t0, end: t0 + HOP / sampleRate };
    }
  }
  flush();
  return notes;
}

function skylineLeap(tones: readonly DetectedTone[]): number {
  const sorted = [...tones].sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  const groups: DetectedTone[][] = [];
  for (const tone of sorted) {
    const last = groups.at(-1);
    if (last && tone.startMs - last[0]!.startMs <= 60) last.push(tone);
    else groups.push([tone]);
  }
  const sky = groups.map((group) => {
    const loudest = Math.max(...group.map((tone) => tone.confidence));
    return group.filter((tone) => tone.confidence >= loudest * 0.5).sort((a, b) => b.midi - a.midi)[0]!.midi;
  });
  if (sky.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < sky.length; i++) sum += Math.abs(sky[i]! - sky[i - 1]!);
  return sum / (sky.length - 1);
}

/** True when the highest detected line jumps too far to be the tune of a mixed recording. */
export function mixedRecordingLead(tones: readonly DetectedTone[], lead: readonly DetectedTone[] | undefined): lead is DetectedTone[] {
  return Boolean(lead && lead.length >= 8 && tones.length >= 24 && skylineLeap(tones) >= MIXED_SKYLINE_LEAP);
}
