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
const KEY_CHANGE = 10;
/** A sung note shorter than this is a slide or grace into its neighbour, not a key to press. */
const MIN_NOTE_MS = 90;
/** How many frames (10 ms each) a note's start may move back through its attack glide. */
const ATTACK_BACKDATE_FRAMES = 15;
/** The attack ramp of a sung note is quieter than the level gate while the network already hears its pitch.
 * A run's first note reaches back through frames this confident, this close to its key, whose level rises
 * into the note; stationary or decaying bleed does not qualify. */
const ATTACK_CONFIDENCE = 0.6;
const ATTACK_SEMITONES = 2;
/** Minimum level rise per frame (dB) on the walked attack ramp; decaying bleed fails it. */
const ATTACK_MIN_RISE_DB = 0.05;
/** A glide into the note moves its pitch this many semitones nearer the key across the ramp; a stationary
 * attack already sits on the key, and the level crossing is its onset. */
const ATTACK_APPROACH = 0.3;
/** A voiced frame this far (semitones) from its note's key counts toward the note's `offFraction`. */
const OFF_KEY_SEMITONES = 0.5;

export interface Melody {
  notes: DetectedTone[];
  expressiveNotes?: DetectedTone[];
  /** How far the recording sits from A4 = 440 Hz, in cents (positive is sharp). */
  tuningCents: number;
}

/** Minimize capped pitch error plus a key-change cost, with at least min frames per note. */
function expressiveRun(pitch: Float32Array, from: number, to: number, min: number): Int16Array {
  const n = to - from;
  const out = new Int16Array(n);
  if (n < min) return out;
  let low = Infinity;
  let high = -Infinity;
  for (let t = from; t < to; t++) { low = Math.min(low, pitch[t]!); high = Math.max(high, pitch[t]!); }
  const base = Math.round(low);
  const count = Math.round(high) - base + 1;
  const best = new Float64Array(n + 1).fill(Infinity);
  const key = new Int16Array(n + 1);
  const start = new Int32Array(n + 1);
  const rolling = new Float64Array(count);
  const acc = new Float64Array(count).fill(Infinity);
  const pos = new Int32Array(count);
  best[0] = -2;
  for (let t = 1; t <= n; t++) {
    for (let k = 0; k < count; k++) {
      const cost = Math.min(4, Math.abs(pitch[from + t - 1]! - base - k));
      rolling[k] = rolling[k]! + cost;
      if (t > min) rolling[k] = rolling[k]! - Math.min(4, Math.abs(pitch[from + t - min - 1]! - base - k));
      if (t < min) continue;
      acc[k] = acc[k]! + cost;
      const change = best[t - min]! + 2 + rolling[k]!;
      if (change < acc[k]!) { acc[k] = change; pos[k] = t - min; }
      if (acc[k]! < best[t]!) { best[t] = acc[k]!; key[t] = k + base; start[t] = pos[k]!; }
    }
  }
  for (let t = n; t > 0; t = start[t]!) out.fill(key[t]!, start[t]!, t);
  return out;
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
  const jumps = new Int32Array(n + 1);
  for (let t = 0; t < n; t++) {
    const ok = confidence[t]! > 0.5 && Number.isFinite(midi[t]!);
    sum[t + 1] = sum[t]! + (ok ? midi[t]! : 0);
    voiced[t + 1] = voiced[t]! + (ok ? 1 : 0);
    jumps[t + 1] = jumps[t]! + (t > 0 && Math.abs(midi[t]! - midi[t - 1]!) >= 0.8 ? 1 : 0);
  }
  const w = TUNING_WINDOW;
  const mean = (a: number) => (voiced[a + w]! - voiced[a]! === w ? (sum[a + w]! - sum[a]!) / w : Number.NaN);
  let x = 0;
  let y = 0;
  for (let a = 0; a + 2 * w <= n; a++) {
    const held = mean(a);
    if (jumps[a + 2 * w]! !== jumps[a + 1]! || !(Math.abs(held - mean(a + w)) < TUNING_STEADY)) continue;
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

/** Attenuate repeated smooth oscillations whose center stays fixed across two cycles. */
function smoothVibrato(pitch: Float32Array, from: number, to: number): void {
  const sums = new Float64Array(to - from);
  const counts = new Uint16Array(to - from);
  for (let start = from; start + 30 <= to; start += 5) {
    for (let period = 15; period <= 22; period++) {
      const length = period * 2;
      if (start + length > to) continue;
      let error = 0;
      let sum = 0;
      let smooth = true;
      let low = Infinity;
      let high = -Infinity;
      for (let i = 0; i < length; i++) {
        const value = pitch[start + i]!;
        sum += value;
        low = Math.min(low, value);
        high = Math.max(high, value);
        if (i && Math.abs(value - pitch[start + i - 1]!) > 0.5) smooth = false;
        if (i >= period) error += Math.abs(value - pitch[start + i - period]!);
      }
      if (!smooth || high - low < 1 || error / (length - period) > 0.12) continue;
      const center = sum / length;
      for (let i = 0; i < length; i++) {
        const index = start - from + i;
        sums[index] = sums[index]! + center;
        counts[index] = counts[index]! + 1;
      }
      break;
    }
  }
  for (let i = 0; i < sums.length; i++) if (counts[i]) pitch[from + i] = sums[i]! / counts[i]!;
}

/** Piano notes of the sung line, tuned to the recording's own concert pitch. */
export function melodyFromPitch(track: PitchTrack, expressive = false): Melody {
  const { midi, confidence, levelDb } = track;
  const pitch = new Float32Array(midi.length).fill(Number.NaN);
  for (let t = 0; t < midi.length; t++) {
    if (confidence[t]! > VOICED_CONFIDENCE && levelDb[t]! > VOICED_DB && Number.isFinite(midi[t]!)) pitch[t] = midi[t]!;
  }
  for (let t = 0; t < pitch.length;) {
    if (Number.isNaN(pitch[t]!)) { t++; continue; }
    let end = t;
    while (end < pitch.length && !Number.isNaN(pitch[end]!)) end++;
    smoothVibrato(pitch, t, end);
    t = end;
  }
  const tuningCents = tuningOffset({ ...track, midi: pitch });
  const shift = tuningCents / 100;
  for (let t = 0; t < pitch.length; t++) pitch[t] = pitch[t]! - shift;
  const minFrames = Math.round(MIN_NOTE_MS / 1000 / PITCH_HOP_SEC);
  const decode = (detail: boolean): DetectedTone[] => {
    const spans: Span[] = [];
    for (let t = 0; t < pitch.length;) {
      if (Number.isNaN(pitch[t]!)) {
        t++;
        continue;
      }
      let end = t;
      while (end < pitch.length && !Number.isNaN(pitch[end]!)) end++;
      if (detail && end - t < minFrames) { t = end; continue; }
      const keys = detail ? expressiveRun(pitch, t, end, minFrames) : segmentRun(pitch, t, end);
      for (let i = 0; i < keys.length;) {
        let j = i + 1;
        while (j < keys.length && keys[j] === keys[i]) j++;
        if (j - i >= minFrames) { i = j; continue; }
        let stop = j;
        let previous = keys[i]!;
        let direction = 0;
        while (stop < keys.length) {
          let next = stop + 1;
          while (next < keys.length && keys[next] === keys[stop]) next++;
          const delta = keys[stop]! - previous;
          if (next - stop >= minFrames || (direction && Math.sign(delta) !== direction)) break;
          direction = Math.sign(delta);
          previous = keys[stop]!;
          stop = next;
        }
        if (stop - i >= 30 && Math.abs(previous - keys[i]!) >= 4) {
          const groups = Math.floor((stop - i) / 15);
          for (let g = 0; g < groups; g++) {
            const a = i + Math.floor(g * (stop - i) / groups);
            const b = i + Math.floor((g + 1) * (stop - i) / groups);
            keys.fill(keys[Math.floor((a + b) / 2)]!, a, b);
          }
        }
        i = stop;
      }
      let last: Span | undefined;
      const runFirst = spans.length;
      for (let i = 0; i < keys.length;) {
        let j = i;
        while (j < keys.length && keys[j] === keys[i]) j++;
        if (j - i < minFrames) {
          if (last) last.end = t + j;
        } else if (last && last.midi === keys[i]) {
          last.end = t + j;
        } else {
          last = { midi: keys[i]!, start: last ? t + i : t, end: t + j };
          spans.push(last);
        }
        i = j;
      }
      if (!last && end - t >= minFrames) {
        const sorted = pitch.slice(t, end).sort();
        spans.push({ midi: Math.round(sorted[Math.floor(sorted.length / 2)]!), start: t, end });
      }
      // The run's first note reaches back through its quiet attack ramp, where the network already hears the
      // sung pitch below the level gate and the level rises into the note. Silence, unrelated pitch, falling
      // (bleed) levels or a ramp that never moves toward the key stop the walk.
      const attack = spans[runFirst];
      if (attack) {
        const runStart = attack.start;
        const keyDist = (t: number) => Math.abs(midi[t]! - shift - attack.midi);
        let back = runStart;
        while (back > 0 && runStart - back < ATTACK_BACKDATE_FRAMES) {
          const p = midi[back - 1]! - shift;
          if (confidence[back - 1]! <= ATTACK_CONFIDENCE || !Number.isFinite(p) || Math.abs(p - attack.midi) > ATTACK_SEMITONES) break;
          if (levelDb[back - 1]! >= levelDb[back]! - ATTACK_MIN_RISE_DB) break;
          back--;
        }
        if (back < runStart && keyDist(back) - keyDist(runStart) < ATTACK_APPROACH) back = runStart;
        attack.start = back;
      }
      t = end;
    }
    const notes = spans.map(({ midi: key, start, end }): DetectedTone => {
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
      // How well the tracked pitch sits on the key: the frames are tuned and vibrato-smoothed, as the key was chosen.
      const voiced = pitch.slice(start, end).filter((p) => !Number.isNaN(p)).sort();
      const offFrames = voiced.filter((p) => Math.abs(p - key) > OFF_KEY_SEMITONES).length;
      return {
        midi: key, note: noteName(key), hz: frequencyHz(key, 440), startMs, endMs, durationMs: endMs - startMs,
        // Louder singing plays louder: -30 dB maps to a soft 45, the loudest phrases to 110.
        velocity: Math.round(Math.max(45, Math.min(110, 110 + (level * 65) / 30))),
        confidence: Number(conf.toFixed(3)),
        source: "voice",
        pitchOffset: Number(Math.abs(voiced[Math.floor(voiced.length / 2)]! - key).toFixed(3)),
        offFraction: Number((offFrames / voiced.length).toFixed(3)),
      };
    });
    return notes;
  };
  const notes = decode(false);
  return { notes, tuningCents: Math.round(tuningCents), ...(expressive ? { expressiveNotes: decode(true) } : {}) };
}
