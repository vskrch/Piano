import { frequencyHz, noteName } from "../music/pitch";
import type { DetectedTone } from "./tone";
import { PITCH_HOP_SEC, type PitchTrack } from "./vocalPitch";

/** Below this network confidence a frame is breath, consonant or bleed, not a sung pitch. */
const VOICED_CONFIDENCE = 0.3;
/** Frames quieter than this (dB under the loud part of the vocal) are not part of the tune. */
const VOICED_DB = -30;
/** Spread of a held note around its key, in semitones: vibrato and gamaka stay on one key. */
const NOTE_SIGMA = 0.4;
/** Cost of changing key inside a phrase, in units of the squared spread. */
const KEY_CHANGE = 6;
/** A sung note shorter than this is a slide or grace into its neighbour, not a key to press. */
const MIN_NOTE_MS = 90;

export interface Melody {
  notes: DetectedTone[];
  /** How far the recording sits from A4 = 440 Hz, in cents (positive is sharp). */
  tuningCents: number;
}

/** Frames in a tuning window: about one 5-6 Hz vibrato cycle, so the window mean is the held pitch. */
const TUNING_WINDOW = 19;
/** Two neighbouring windows closer than this (semitones) are one held note, not a glide or a note change. */
const TUNING_STEADY = 0.15;

/**
 * Concert pitch offset of the voice: the circular mean of each held note's distance from its nearest key. Old
 * transfers and some studio tunings sit tens of cents off A440; without this, a note near the boundary alternates
 * between two keys. Pitch is averaged over a vibrato cycle first: the peaks of a wide vibrato lie past the
 * neighbouring key's boundary and would otherwise read as a tuning half a semitone off.
 */
export function tuningOffset(track: PitchTrack): number {
  const { midi, confidence } = track;
  const n = midi.length;
  const sum = new Float64Array(n + 1);
  const voiced = new Int32Array(n + 1);
  for (let t = 0; t < n; t++) {
    const ok = confidence[t]! > 0.5 && Number.isFinite(midi[t]!);
    sum[t + 1] = sum[t]! + (ok ? midi[t]! : 0);
    voiced[t + 1] = voiced[t]! + (ok ? 1 : 0);
  }
  const w = TUNING_WINDOW;
  const mean = (a: number) => (voiced[a + w]! - voiced[a]! === w ? (sum[a + w]! - sum[a]!) / w : Number.NaN);
  let x = 0;
  let y = 0;
  for (let a = 0; a + 2 * w <= n; a++) {
    const held = mean(a);
    if (!(Math.abs(held - mean(a + w)) < TUNING_STEADY)) continue;
    const angle = 2 * Math.PI * (held - Math.round(held));
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  return x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / (2 * Math.PI)) * 100;
}

/** Key per frame of one voiced run: stays on a key unless the pitch moves to another for long enough. */
function segmentRun(pitch: Float32Array, from: number, to: number): Int16Array {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let t = from; t < to; t++) {
    lo = Math.min(lo, pitch[t]!);
    hi = Math.max(hi, pitch[t]!);
  }
  const base = Math.floor(lo) - 1;
  const keys = Math.ceil(hi) + 2 - base;
  const n = to - from;
  const cost = (t: number, k: number) => ((pitch[from + t]! - (base + k)) ** 2) / (2 * NOTE_SIGMA ** 2);
  let acc = new Float64Array(keys);
  let nextAcc = new Float64Array(keys);
  const back = new Int16Array(n * keys);
  for (let k = 0; k < keys; k++) acc[k] = cost(0, k);
  for (let t = 1; t < n; t++) {
    let bestK = 0;
    for (let k = 1; k < keys; k++) if (acc[k]! < acc[bestK]!) bestK = k;
    const change = acc[bestK]! + KEY_CHANGE;
    for (let k = 0; k < keys; k++) {
      const stay = acc[k]! <= change;
      back[t * keys + k] = stay ? k : bestK;
      nextAcc[k] = (stay ? acc[k]! : change) + cost(t, k);
    }
    [acc, nextAcc] = [nextAcc, acc];
  }
  let k = 0;
  for (let j = 1; j < keys; j++) if (acc[j]! < acc[k]!) k = j;
  const out = new Int16Array(n);
  for (let t = n - 1; t >= 0; t--) {
    out[t] = base + k;
    k = back[t * keys + k]!;
  }
  return out;
}

interface Span {
  midi: number;
  start: number;
  end: number;
}

/** Folds notes shorter than MIN_NOTE_MS into the touching neighbour (the previous one, else the next) and drops isolated blips. */
function mergeShort(spans: Span[]): Span[] {
  const minFrames = Math.round(MIN_NOTE_MS / 1000 / PITCH_HOP_SEC);
  const out: Span[] = [];
  for (const span of spans) {
    const prev = out.at(-1);
    if (span.end - span.start < minFrames && prev && prev.end === span.start) {
      prev.end = span.end;
      continue;
    }
    out.push({ ...span });
  }
  const kept: Span[] = [];
  for (let i = 0; i < out.length; i++) {
    const span = out[i]!;
    if (span.end - span.start >= minFrames) {
      kept.push(span);
      continue;
    }
    const next = out[i + 1];
    if (next && next.start === span.end) next.start = span.start;
  }
  return kept;
}

/** Piano notes of the sung line, tuned to the recording's own concert pitch. */
export function melodyFromPitch(track: PitchTrack): Melody {
  const tuningCents = tuningOffset(track);
  const shift = tuningCents / 100;
  const { midi, confidence, levelDb } = track;
  const pitch = new Float32Array(midi.length).fill(Number.NaN);
  for (let t = 0; t < midi.length; t++) {
    if (confidence[t]! > VOICED_CONFIDENCE && levelDb[t]! > VOICED_DB && Number.isFinite(midi[t]!)) pitch[t] = midi[t]! - shift;
  }
  const spans: Span[] = [];
  for (let t = 0; t < pitch.length;) {
    if (Number.isNaN(pitch[t]!)) {
      t++;
      continue;
    }
    let end = t;
    while (end < pitch.length && !Number.isNaN(pitch[end]!)) end++;
    const keys = segmentRun(pitch, t, end);
    for (let i = 0; i < keys.length;) {
      let j = i;
      while (j < keys.length && keys[j] === keys[i]) j++;
      spans.push({ midi: keys[i]!, start: t + i, end: t + j });
      i = j;
    }
    t = end;
  }
  const notes = mergeShort(spans).map(({ midi: key, start, end }): DetectedTone => {
    let conf = 0;
    let level = 0;
    for (let t = start; t < end; t++) {
      conf += confidence[t]!;
      level += levelDb[t]!;
    }
    conf /= end - start;
    level /= end - start;
    const startMs = Math.round(start * PITCH_HOP_SEC * 1000);
    const endMs = Math.round(end * PITCH_HOP_SEC * 1000);
    return {
      midi: key, note: noteName(key), hz: frequencyHz(key, 440), startMs, endMs, durationMs: endMs - startMs,
      // Louder singing plays louder: -30 dB maps to a soft 45, the loudest phrases to 110.
      velocity: Math.round(Math.max(45, Math.min(110, 110 + (level * 65) / 30))),
      confidence: Number(conf.toFixed(3)),
      source: "voice",
    };
  });
  return { notes, tuningCents: Math.round(tuningCents) };
}
