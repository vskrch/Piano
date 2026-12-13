// Builds Piano61's compact CC BY Salamander pack from the local full-length S05 pack.
// Run: node scripts/build-practice-grand.ts   (Node 22.18+/23.6+ strips the types; needs ffmpeg with libsoxr)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envelopeDb, kWeight, mixToMono, rmsDb, spectralCentroidHz, tuningCents } from "../tests/audio/metrics.ts";

const SOURCE = "public/packs/dev-grand";
const OUTPUT = "public/packs/practice-grand";
const RATE = 32000;
const LAYER_PICKS = [0, 3, 5, 7];
const LAYER_RANGES: Array<[number, number]> = [[1, 45], [46, 68], [69, 100], [101, 127]];
const LAYER_ANCHOR_VELOCITY = [23, 57, 84.5, 114];
/** Velocity 1 sits this far below velocity 127: about a concert grand's ppp–fff span. */
const DYNAMIC_RANGE_DB = 36;
/** At velocity 1 the softest layer is darkened to this fraction of its own spectral centroid. */
const PPP_CENTROID_RATIO = 0.8;

interface Zone {
  id: string; asset: string; lokey: number; hikey: number; lovel: number; hivel: number; root: number;
  cents: number; gain_db: number; amp_veltrack: number; release_sec: number; rt_decay: number;
  pitch_keytrack: number; trigger: "attack" | "release"; loop_start: number | null; loop_end: number | null;
  offset: number; cc64_lo?: number | null; cc64_hi?: number | null;
  vel_db?: number[]; tail_start?: number; tail_db_per_sec?: number; tail_knee_sec?: number; tail_db_per_sec_2?: number;
  shelf_hz?: number; shelf_db?: number[];
}
interface Asset { sha256: string; bytes: number; channels: number; sample_rate: number; frames: number; source?: string }
interface Manifest { pack_id: string; version: string; provider: string; grant: string; development_only: boolean; label: string; key_range: [number, number]; assets: Record<string, Asset>; zones: Zone[]; manifest_sha256?: string }

function midiFromName(name: string): number {
  const m = /^([A-G])(#|b)?(-?\d+)/.exec(name);
  if (!m) throw new Error(`cannot parse pitch from ${name}`);
  const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1] as "C"] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  return 12 * (Number(m[3]) + 1) + pc;
}

function readWav(buf: Buffer): { channels: Float32Array[]; sampleRate: number } {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a wav");
  let off = 12;
  let fmt = 0, ch = 0, sr = 0, bits = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === "fmt ") {
      fmt = buf.readUInt16LE(body);
      ch = buf.readUInt16LE(body + 2);
      sr = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
      if (fmt === 0xfffe) fmt = buf.readUInt16LE(body + 24);
    } else if (id === "data") {
      const width = bits / 8;
      const frames = Math.floor(size / (width * ch));
      const out = Array.from({ length: ch }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < ch; c++) {
          const p = body + (i * ch + c) * width;
          out[c]![i] = fmt === 3 ? buf.readFloatLE(p) : buf.readInt16LE(p) / 32768;
        }
      }
      return { channels: out, sampleRate: sr };
    }
    off = body + size + (size & 1);
  }
  throw new Error("wav without data");
}

function writeWav16(channels: Float32Array[], sampleRate: number): Buffer {
  const frames = channels[0]!.length;
  const ch = channels.length;
  const out = Buffer.alloc(44 + frames * ch * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + frames * ch * 2, 4); out.write("WAVE", 8);
  out.write("fmt ", 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(ch, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * ch * 2, 28); out.writeUInt16LE(ch * 2, 32);
  out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(frames * ch * 2, 40);
  let seed = 0x1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const dither = (rnd() - rnd()) / 32768;
      const v = Math.round((channels[c]![i]! + dither) * 32767);
      out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), 44 + (i * ch + c) * 2);
    }
  }
  return out;
}

function resampleTo32k(path: string, tmp: string): { channels: Float32Array[]; sampleRate: number } {
  const target = join(tmp, "resampled.wav");
  execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-i", path, "-af", `aresample=${RATE}:resampler=soxr:precision=28`,
    "-c:a", "pcm_f32le", "-map_metadata", "-1", target]);
  const pcm = readWav(readFileSync(target));
  if (pcm.sampleRate !== RATE) throw new Error(`resample produced ${pcm.sampleRate}`);
  return pcm;
}

/**
 * First frame within `belowPeakDb` of the attack peak. The quieter action noise recorded before the hammer
 * reaches the string would otherwise delay every note by up to ~10 ms (most in the bass).
 */
function onsetFrame(channels: Float32Array[], belowPeakDb = 30): number {
  const n = Math.min(channels[0]!.length, Math.round(0.4 * RATE));
  let peak = 0;
  for (const c of channels) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]!));
  const threshold = peak * 10 ** (-belowPeakDb / 20);
  for (let i = 0; i < n; i++) for (const c of channels) if (Math.abs(c[i]!) >= threshold) return i;
  return 0;
}

/** Bass recordings carry a longer action-noise plateau before the strike, so they are trimmed closer to it. */
const onsetDbFor = (root: number) => (root < 50 ? 25 : 30);

/** Dominant beating period (s) of a detrended dB envelope, if the beating is clear enough to loop on. */
function beatPeriod(env: number[], from: number, to: number, trend: (t: number) => number): number | null {
  const a = Math.round(from / 0.01);
  const b = Math.min(env.length, Math.round(to / 0.01));
  const d = env.slice(a, b).map((v, i) => v - trend((a + i + 0.5) * 0.01));
  if (d.length < 150) return null;
  const energy = d.reduce((s, v) => s + v * v, 0);
  if (!(energy > 0)) return null;
  let bestLag = 0;
  let best = 0.3;
  for (let lag = 25; lag <= Math.min(200, d.length - 50); lag++) {
    let s = 0;
    for (let i = 0; i + lag < d.length; i++) s += d[i]! * d[i + lag]!;
    const r = s / energy;
    if (r > best) { best = r; bestLag = lag; }
  }
  return bestLag ? bestLag * 0.01 : null;
}

/** Web Audio "highshelf" BiquadFilterNode (shelf slope 1) applied offline; 0 dB is the identity. */
function highshelf(x: Float32Array, hz: number, gainDb: number): Float32Array {
  if (gainDb >= 0) return x;
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * hz) / RATE;
  const cos = Math.cos(w0);
  const alpha = (Math.sin(w0) / 2) * Math.SQRT2;
  const sq = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * cos + sq;
  const b0 = (A * (A + 1 + (A - 1) * cos + sq)) / a0;
  const b1 = (-2 * A * (A - 1 + (A + 1) * cos)) / a0;
  const b2 = (A * (A + 1 + (A - 1) * cos - sq)) / a0;
  const a1 = (2 * (A - 1 - (A + 1) * cos)) / a0;
  const a2 = (A + 1 - (A - 1) * cos - sq) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

// Same window the audio QA uses for brightness: 5 ms after the sample start, 128 ms long.
const ATTACK_WINDOW = { from: Math.round(0.005 * RATE), len: 4096 };
const TABLE_POINTS = 17;
/** Kept before the detected onset so the first hammer transient is not cut. */
const ONSET_MARGIN_SEC = 0.00075;
/** Below the softest recording, loudness falls at most this fast per velocity step (just-noticeable scale). */
const MAX_SOFT_SLOPE_DB = 0.6;
/** Deepest shelf cut used to darken a layer toward the one below it. */
const MAX_SHELF_CUT_DB = -48;

/** K-weighted loudness of the first 300 ms after the onset, the same window the audio QA measures. */
function attackLoudness(mono: Float32Array): number {
  const at = Math.round(ONSET_MARGIN_SEC * RATE);
  return rmsDb(kWeight(mono.subarray(0, at + Math.round(0.31 * RATE)), RATE), at + Math.round(0.005 * RATE), at + Math.round(0.305 * RATE));
}

function attackCentroid(mono: Float32Array): number {
  return spectralCentroidHz(mono, RATE, ATTACK_WINDOW.from, ATTACK_WINDOW.len);
}

/** Shelf corner around the 2nd-3rd partial: the fundamental keeps the body, the partials above get darkened. */
const shelfHzFor = (f0: number) => Math.round(Math.min(6000, Math.max(500, 2.5 * f0)));

/** Shelf cut (dB, <= 0) that brings the attack centroid down to `target` Hz, by bisection. */
function shelfForCentroid(attack: Float32Array, target: number, hz: number): number {
  const seg = attack.slice(0, ATTACK_WINDOW.from + ATTACK_WINDOW.len + 256);
  if (attackCentroid(seg) <= target) return 0;
  if (attackCentroid(highshelf(seg, hz, MAX_SHELF_CUT_DB)) >= target) return MAX_SHELF_CUT_DB;
  let lo = MAX_SHELF_CUT_DB;
  let hi = 0;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (attackCentroid(highshelf(seg, hz, mid)) > target) hi = mid;
    else lo = mid;
  }
  return Number(((lo + hi) / 2).toFixed(2));
}

function trim(channels: Float32Array[], start: number, end: number): Float32Array[] {
  return channels.map((c) => {
    const out = new Float32Array(Math.max(0, end - start));
    out.set(c.subarray(start, Math.min(c.length, end)));
    const fade = Math.min(out.length, Math.round(0.001 * RATE));
    for (let i = 0; i < fade; i++) out[i] = out[i]! * 0.5 * (1 - Math.cos((Math.PI * i) / fade));
    return out;
  });
}

function slope(env: number[], from: number, to: number, windowSec: number): { dbPerSec: number; at: (t: number) => number } {
  const a = Math.max(0, Math.floor(from / windowSec));
  const b = Math.min(env.length, Math.floor(to / windowSec));
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = a; i < b; i++) {
    const x = (i + 0.5) * windowSec;
    const y = env[i]!;
    n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const k = n > 1 ? (n * sxy - sx * sy) / (n * sxx - sx * sx) : 0;
  const c = n ? (sy - k * sx) / n : 0;
  return { dbPerSec: -k, at: (t: number) => c + k * t };
}

/**
 * Piano tails decay in two stages (prompt sound, then aftersound). Fits a continuous two-segment line to a dB
 * envelope over [from, to] with the best knee, keeping one segment unless two fit clearly better and the decay
 * slows after the knee.
 */
function twoStage(env: number[], from: number, to: number): { d1: number; d2: number; kneeSec: number | null } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = Math.max(0, Math.floor(from / 0.01)); i < Math.min(env.length, Math.floor(to / 0.01)); i += 5) {
    xs.push((i + 0.5) * 0.01);
    ys.push(env[i]!);
  }
  const one = slope(env, from, to, 0.01);
  const sse = (f: (t: number) => number) => xs.reduce((s, t, i) => s + (ys[i]! - f(t)) ** 2, 0);
  const single = sse(one.at);
  let best = { err: single, d1: one.dbPerSec, d2: one.dbPerSec, kneeSec: null as number | null };
  for (let k = from + 0.5; k <= to - 1; k += 0.1) {
    // Least squares for y = c + s1 * min(t - k, 0) + s2 * max(t - k, 0).
    const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    xs.forEach((t, i) => {
      const row = [1, Math.min(t - k, 0), Math.max(t - k, 0)];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) m[r]![c] = m[r]![c]! + row[r]! * row[c]!;
        m[r]![3] = m[r]![3]! + row[r]! * ys[i]!;
      }
    });
    for (let col = 0; col < 3; col++) {
      for (let r = 0; r < 3; r++) {
        if (r === col || m[col]![col] === 0) continue;
        const f = m[r]![col]! / m[col]![col]!;
        for (let c = col; c < 4; c++) m[r]![c] = m[r]![c]! - f * m[col]![c]!;
      }
    }
    const [c0, s1, s2] = [0, 1, 2].map((i) => m[i]![3]! / m[i]![i]!) as [number, number, number];
    const err = sse((t) => c0 + s1 * Math.min(t - k, 0) + s2 * Math.max(t - k, 0));
    if (err < best.err && -s1 > -s2) best = { err, d1: -s1, d2: -s2, kneeSec: k };
  }
  if (best.kneeSec == null || best.err > single * 0.9) return { d1: one.dbPerSec, d2: one.dbPerSec, kneeSec: null };
  return best;
}

/** Register-scaled natural portion and loop length (seconds); bass rings longest. */
function tailPlan(root: number): { natural: number; loop: number } {
  if (root < 48) return { natural: 3.4, loop: 1.0 };
  if (root < 60) return { natural: 3.0, loop: 0.9 };
  if (root < 72) return { natural: 3.2, loop: 0.8 };
  if (root < 84) return { natural: 2.0, loop: 0.7 };
  return { natural: 1.5, loop: 0.5 };
}

interface Built { zone: Zone; channels: Float32Array[]; loudness: number; tuning: number; centroid: number; attack: Float32Array }

/** The S05 sources end in a fade; their final second is not natural decay. */
const SOURCE_FADE_SEC = 1.0;
/** Recordings at or below this level are noise, so the tail is faded quickly instead of modeled. */
const NOISE_FLOOR_DB = -85;

function buildAttack(zone: Zone, src: { channels: Float32Array[] }): Built {
  const onset = onsetFrame(src.channels, onsetDbFor(zone.root));
  const start = Math.max(0, onset - Math.round(ONSET_MARGIN_SEC * RATE));
  const full = trim(src.channels, start, src.channels[0]!.length);
  const mono = mixToMono(full);
  const env = envelopeDb(mono, RATE, 0.01);
  // Trend fits use a ±0.5 s median so deep beating dips do not bias the decay rate.
  const median = env.map((_, i) => {
    const w = env.slice(Math.max(0, i - 50), Math.min(env.length, i + 51)).sort((a, b) => a - b);
    return w[Math.floor(w.length / 2)]!;
  });
  const plan = tailPlan(zone.root);
  const crossfade = Math.min(0.25, plan.loop * 0.3);
  const usable = mono.length / RATE - SOURCE_FADE_SEC;
  const planTs = Math.max(0.6, Math.min(plan.natural, usable - plan.loop) - crossfade);

  // Aftersound decay the engine re-imposes, fitted (on the beat-robust median) over the next 6 s: the span
  // listeners hear most, where the real decay is faster than its 10 s average.
  const fitEnd = Math.min(planTs + 6, usable);
  const long = fitEnd - planTs >= 0.8 ? slope(median, planTs, fitEnd, 0.01) : slope(median, Math.max(0.3, planTs - 1), planTs + 0.2, 0.01);

  // Start the tail where the beating crosses its local ±0.5 s median, so the loop holds the average level rather
  // than a beat peak or dip.
  const smooth = (t: number) => {
    const a = Math.max(0, Math.round((t - 0.05) / 0.01));
    const b = Math.min(env.length, Math.round((t + 0.05) / 0.01) + 1);
    let s = 0;
    for (let i = a; i < b; i++) s += env[i]!;
    return s / Math.max(1, b - a);
  };
  const localLevel = (t: number) => median[Math.min(median.length - 1, Math.max(0, Math.round(t / 0.01)))]!;
  let tsSec = planTs;
  let bestErr = Number.POSITIVE_INFINITY;
  for (let t = planTs - 0.5; t <= planTs + 0.2; t += 0.01) {
    if (t < 0.6 || t + crossfade + plan.loop > usable) continue;
    const err = Math.abs(smooth(t) - localLevel(t));
    if (err < bestErr) { bestErr = err; tsSec = t; }
  }
  // Loop whole beating cycles where the beating is clear, so the repeated segment beats like the real strings.
  const period = beatPeriod(env, tsSec, Math.min(tsSec + 4, usable), long.at);
  let loopSec = plan.loop;
  if (period) {
    const k = Math.max(1, Math.round(plan.loop / period));
    const candidate = k * period;
    if (candidate >= plan.loop * 0.5 && candidate <= plan.loop * 2 && tsSec + crossfade + candidate <= usable) loopSec = candidate;
  }
  const ts = Math.round(tsSec * RATE);
  const xf = Math.round(crossfade * RATE);
  const ls = ts + xf;
  const le = ls + Math.round(loopSec * RATE);
  const nearFloor = localLevel(tsSec) < NOISE_FLOOR_DB + 6;
  const stages = twoStage(median, tsSec, Math.min(tsSec + 10, usable));
  const clampRate = (d: number) => Math.max(0.3, Math.min(80, d));
  const tailDb = nearFloor ? Math.max(30, clampRate(stages.d1)) : clampRate(stages.d1);
  const knee = !nearFloor && stages.kneeSec != null
    ? { tail_knee_sec: Number((stages.kneeSec - tsSec).toFixed(3)), tail_db_per_sec_2: Number(clampRate(stages.d2).toFixed(3)) }
    : {};

  // Flatten the stored loop region with its local trend and set its mean level on the local median level at the
  // tail start (ramped in over 80 ms), then crossfade the loop end into the loop start.
  const local = slope(env, tsSec, le / RATE, 0.01);
  const flatEnv = envelopeDb(mono.subarray(ls, le), RATE, 0.01).map((d, i) => d + local.dbPerSec * ((ls - ts) / RATE + (i + 0.5) * 0.01));
  const levelShiftDb = Math.max(-6, Math.min(6, localLevel(tsSec) - flatEnv.reduce((s, d) => s + d, 0) / Math.max(1, flatEnv.length)));
  const ramp = Math.round(0.08 * RATE);
  const out = full.map((c) => c.slice(0, le));
  for (const c of out) {
    for (let i = ts; i < le; i++) {
      const shift = levelShiftDb * Math.min(1, (i - ts) / ramp);
      c[i] = c[i]! * 10 ** ((local.dbPerSec * ((i - ts) / RATE) + shift) / 20);
    }
    const flat = c.slice(ts, le);
    for (let i = 0; i < xf; i++) {
      const w = (i + 0.5) / xf;
      const a = Math.cos((Math.PI / 2) * w);
      const b = Math.sin((Math.PI / 2) * w);
      c[le - xf + i] = a * flat[le - xf + i - ts]! + b * flat[ls - xf + i - ts]!;
    }
  }

  const loudness = attackLoudness(mono);
  const tuning = tuningCents(mono, RATE, 440 * 2 ** ((zone.root - 69) / 12), Math.round(0.2 * RATE), Math.round(0.5 * RATE)) ?? 0;
  const attack = mono.slice(0, Math.round(0.32 * RATE));
  return {
    zone: { ...zone, loop_start: ls, loop_end: le, offset: 0, tail_start: ts, tail_db_per_sec: Number(tailDb.toFixed(3)), ...knee },
    channels: out,
    loudness,
    tuning,
    centroid: attackCentroid(attack),
    attack,
  };
}

function buildRelease(src: { channels: Float32Array[] }): Float32Array[] {
  const onset = onsetFrame(src.channels);
  const start = Math.max(0, onset - Math.round(ONSET_MARGIN_SEC * RATE));
  const length = Math.min(Math.round(0.42 * RATE), src.channels[0]!.length - start);
  const out = trim(src.channels, start, start + length);
  const fade = Math.round(0.07 * RATE);
  for (const c of out) for (let i = 0; i < fade; i++) c[c.length - fade + i] = c[c.length - fade + i]! * (1 - (i + 1) / fade);
  return out;
}

function polyfit(xs: number[], ys: number[], degree: number): (x: number) => number {
  const n = degree + 1;
  const a = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (let i = 0; i < xs.length; i++) {
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) a[r]![c] = a[r]![c]! + xs[i]! ** (r + c);
      a[r]![n] = a[r]![n]! + ys[i]! * xs[i]! ** r;
    }
  }
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / a[col]![col]!;
      for (let c = col; c <= n; c++) a[r]![c] = a[r]![c]! - f * a[col]![c]!;
    }
  }
  const coef = a.map((row, i) => row[n]! / row[i]!);
  return (x: number) => coef.reduce((s, k, i) => s + k * x ** i, 0);
}

function main(): void {
  const original = JSON.parse(readFileSync(join(SOURCE, "manifest.json"), "utf8")) as Manifest;
  if (original.pack_id !== "salamander-dev-compact" || !original.grant.startsWith("CC-BY-3.0-Salamander")) {
    throw new Error("Expected the attributed S05 Salamander pack");
  }
  const [low, high] = original.key_range;
  const inRange = original.zones.filter((z) => z.lokey <= high && z.hikey >= low);
  const byRoot = new Map<number, Zone[]>();
  for (const z of inRange.filter((z) => z.trigger === "attack")) {
    const root = midiFromName(original.assets[z.asset]!.source!.split("/").pop()!);
    const list = byRoot.get(root) ?? [];
    list.push({ ...z, root });
    byRoot.set(root, list);
  }
  const tmp = mkdtempSync(join(tmpdir(), "piano61-pack-"));
  const built: Built[] = [];
  try {
    for (const [root, layers] of [...byRoot.entries()].sort((a, b) => a[0] - b[0])) {
      layers.sort((a, b) => a.lovel - b.lovel);
      if (layers.length !== 8) throw new Error(`Expected eight S05 attack layers for root ${root}`);
      LAYER_PICKS.forEach((pick, i) => {
        const layer = layers[pick]!;
        const meta = original.assets[layer.asset]!;
        const path = join(SOURCE, "samples", layer.asset);
        if (createHash("sha256").update(readFileSync(path)).digest("hex") !== meta.sha256) throw new Error(`checksum mismatch ${layer.asset}`);
        if (layer.loop_start != null || layer.loop_end != null || layer.offset) throw new Error("Expected unlooped, zero-offset S05 samples");
        const [lovel, hivel] = LAYER_RANGES[i]!;
        built.push(buildAttack({ ...layer, lovel, hivel, gain_db: 0 }, resampleTo32k(path, tmp)));
        process.stdout.write(".");
      });
    }

    // Tune every root onto one smooth stretch curve anchored at A4 = 440 Hz.
    const roots = [...byRoot.keys()].sort((a, b) => a - b);
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const rootTuning = roots.map((r) => median(built.filter((b) => b.zone.root === r).map((b) => b.tuning)));
    const tuneCurve = polyfit(roots.map((r) => (r - 66) / 30), rootTuning, 3);
    const stretch = (r: number) => tuneCurve((r - 66) / 30) - tuneCurve((69 - 66) / 30);

    // Smooth register balance per layer, then velocity curves that pass through each layer's recorded loudness.
    const smoothLoud = LAYER_PICKS.map((_, li) => {
      const ys = roots.map((r) => built.find((b) => b.zone.root === r && b.zone.lovel === LAYER_RANGES[li]![0])!.loudness);
      return polyfit(roots.map((r) => (r - 66) / 30), ys, 2);
    });
    const curves = new Map<Built, (v: number) => number>();
    for (const b of built) {
      const li = LAYER_RANGES.findIndex(([lo]) => lo === b.zone.lovel);
      const x = (b.zone.root - 66) / 30;
      const anchors = LAYER_ANCHOR_VELOCITY.map((v, i) => ({ v, db: smoothLoud[i]!(x) }));
      for (let i = 1; i < anchors.length; i++) anchors[i]!.db = Math.max(anchors[i]!.db, anchors[i - 1]!.db + 2);
      const last = anchors.at(-1)!;
      const prev = anchors.at(-2)!;
      const top = last.db + Math.min(1.5, ((last.db - prev.db) / (last.v - prev.v)) * (127 - last.v));
      const bottom = Math.min(anchors[0]!.db - 2, Math.max(top - DYNAMIC_RANGE_DB, anchors[0]!.db - MAX_SOFT_SLOPE_DB * (anchors[0]!.v - 1)));
      const points = [{ v: 1, db: bottom }, ...anchors, { v: 127, db: top }];
      const curve = (v: number): number => {
        const j = Math.max(1, points.findIndex((p) => p.v >= v));
        const a = points[j - 1]!;
        const c = points[j]!;
        return a.db + ((c.db - a.db) * (v - a.v)) / Math.max(1e-6, c.v - a.v);
      };
      const correction = Math.max(-15, Math.min(15, b.tuning - stretch(b.zone.root)));
      b.zone = { ...b.zone, cents: Number(correction.toFixed(2)) };
      curves.set(b, curve);
      if (li < 0) throw new Error("layer lookup failed");
    }

    // Each layer starts at the previous layer's brightness and opens to its own, with gains taken from the
    // filtered loudness, so crossing a layer boundary moves loudness and timbre continuously.
    for (const r of roots) {
      const layers = built.filter((b) => b.zone.root === r).sort((a, b) => a.zone.lovel - b.zone.lovel);
      const shelfHz = shelfHzFor(440 * 2 ** ((r - 69) / 12));
      layers.forEach((b, li) => {
        const start = li === 0 ? b.centroid * PPP_CENTROID_RATIO : layers[li - 1]!.centroid;
        // Brightness steps evenly (equal log-centroid spacing) from the matched start to the unfiltered recording at
        // the layer's top velocity; cuts are kept monotonic against bisection noise.
        const curve = curves.get(b)!;
        const velDb: number[] = [];
        const shelfDb: number[] = [];
        let previous = MAX_SHELF_CUT_DB;
        for (let i = 0; i < TABLE_POINTS; i++) {
          const x = i / (TABLE_POINTS - 1);
          const v = b.zone.lovel + x * (b.zone.hivel - b.zone.lovel);
          const solved = i === TABLE_POINTS - 1 ? 0 : shelfForCentroid(b.attack, start * (b.centroid / start) ** x, shelfHz);
          const cut = Math.max(previous, solved);
          previous = cut;
          velDb.push(Number((curve(v) - attackLoudness(highshelf(b.attack, shelfHz, cut))).toFixed(2)));
          shelfDb.push(cut);
        }
        b.zone = { ...b.zone, vel_db: velDb, shelf_hz: shelfHz, shelf_db: shelfDb };
      });
    }

    const sampleDir = join(OUTPUT, "samples");
    mkdirSync(sampleDir, { recursive: true });
    for (const f of readdirSync(sampleDir)) unlinkSync(join(sampleDir, f));
    const assets: Record<string, Asset> = {};
    const write = (channels: Float32Array[], source: string | undefined): string => {
      const data = writeWav16(channels, RATE);
      const digest = createHash("sha256").update(data).digest("hex");
      const name = `${digest.slice(0, 16)}.wav`;
      if (!assets[name]) {
        writeFileSync(join(sampleDir, name), data);
        assets[name] = { sha256: digest, bytes: data.length, channels: channels.length, sample_rate: RATE, frames: channels[0]!.length, ...(source ? { source } : {}) };
      }
      return name;
    };
    const zones: Zone[] = built.map((b) => ({ ...b.zone, asset: write(b.channels, original.assets[b.zone.asset]!.source) }));
    const releaseCache = new Map<string, string>();
    for (const z of inRange.filter((z) => z.trigger === "release")) {
      let name = releaseCache.get(z.asset);
      if (!name) {
        name = write(buildRelease(resampleTo32k(join(SOURCE, "samples", z.asset), tmp)), original.assets[z.asset]!.source);
        releaseCache.set(z.asset, name);
      }
      zones.push({ ...z, asset: name });
    }
    const manifest: Manifest = {
      ...original,
      pack_id: "salamander-practice-grand",
      version: "2",
      label: "Development sound • Salamander Grand",
      grant: "CC-BY-3.0-Salamander",
      assets,
      zones,
    };
    delete manifest.manifest_sha256;
    manifest.manifest_sha256 = createHash("sha256").update(JSON.stringify(manifest, null, 2) + "\n").digest("hex");
    writeFileSync(join(OUTPUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    const total = Object.values(assets).reduce((s, a) => s + a.bytes, 0);
    console.log(`\npractice-grand v2: ${Object.keys(assets).length} assets, ${(total / 1e6).toFixed(1)} MB`);
    console.log(`stretch C2 ${stretch(36).toFixed(1)}c  C4 ${stretch(60).toFixed(1)}c  C7 ${stretch(96).toFixed(1)}c`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (!existsSync(join(SOURCE, "manifest.json"))) throw new Error(`${SOURCE} is missing; it is the local full-length S05 pack`);
main();
