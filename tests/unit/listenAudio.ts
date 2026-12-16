// Real-piano test audio for the microphone listener: the tracked Salamander pack, resampled to 48 kHz.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeWav } from "../../src/engine/decode";
import type { HeardEvent, NoteDetector } from "../../src/listen/detector";

export const SR = 48000;
export const FFT = 8192;
const PACK = join(__dirname, "../../public/packs/practice-grand");

export interface Zone {
  root: number;
  lovel: number;
  layer: number;
  pcm: Float32Array;
  /** Index of the first audible sample. */
  onset: number;
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(r: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

/** Read `x` at `ratio` source samples per output sample (Catmull-Rom), so ratio > 1 raises pitch. */
function resample(x: Float32Array, ratio: number, maxOut = Infinity): Float32Array {
  const n = Math.min(maxOut, Math.floor((x.length - 3) / ratio));
  const out = new Float32Array(Math.max(0, n));
  for (let i = 0; i < out.length; i++) {
    const p = i * ratio;
    const k = Math.floor(p);
    const f = p - k;
    const a = x[Math.max(0, k - 1)]!;
    const b = x[k]!;
    const c = x[k + 1]!;
    const d = x[k + 2]!;
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
  return out;
}

let cache: Zone[] | null = null;

/** Every attack zone with root in 36..96, mono at 48 kHz, first 3.6 s. */
export function attackZones(): Zone[] {
  if (cache) return cache;
  const manifest = JSON.parse(readFileSync(join(PACK, "manifest.json"), "utf8")) as {
    zones: { asset: string; root: number; lovel: number; trigger: string; offset: number }[];
  };
  const layers = [...new Set(manifest.zones.filter((z) => z.trigger === "attack").map((z) => z.lovel))].sort((a, b) => a - b);
  const zones: Zone[] = [];
  for (const z of manifest.zones) {
    if (z.trigger !== "attack" || z.root < 36 || z.root > 96) continue;
    const wav = decodeWav(readFileSync(join(PACK, "samples", z.asset)).buffer.slice(0) as ArrayBuffer);
    const mono = new Float32Array(wav.frames);
    for (const ch of wav.channels) for (let i = 0; i < wav.frames; i++) mono[i]! += ch[i]! / wav.channels.length;
    const pcm = resample(mono.subarray(z.offset), wav.sampleRate / SR, Math.round(3.6 * SR));
    let peak = 0;
    for (let i = 0; i < Math.min(pcm.length, 4800); i++) peak = Math.max(peak, Math.abs(pcm[i]!));
    let onset = 0;
    while (onset < pcm.length && Math.abs(pcm[onset]!) < 0.05 * peak) onset++;
    zones.push({ root: z.root, lovel: z.lovel, layer: layers.indexOf(z.lovel), pcm, onset });
  }
  zones.sort((a, b) => a.root - b.root || a.layer - b.layer);
  cache = zones;
  return zones;
}

function nearestZone(midi: number, layer: number): Zone {
  const zs = attackZones().filter((z) => z.layer === layer);
  return zs.reduce((best, z) => (Math.abs(z.root - midi) < Math.abs(best.root - midi) ? z : best));
}

/** A key of any pitch: the nearest recorded root resampled by up to a few semitones. */
export function keyZone(midi: number, layer: number, extraCents = 0): Zone {
  const z = nearestZone(midi, layer);
  const ratio = 2 ** ((midi - z.root + extraCents / 100) / 12);
  if (ratio === 1) return z;
  return { ...z, pcm: resample(z.pcm, ratio), onset: Math.round(z.onset / ratio) };
}

/** The same strike with the key let go `after` seconds past its onset: the damper kills it in about 0.1 s. */
export function released(z: Zone, after: number): Zone {
  const pcm = z.pcm.slice();
  const cut = z.onset + Math.round(after * SR);
  for (let i = cut; i < pcm.length; i++) pcm[i]! *= Math.exp(-(i - cut) / (0.03 * SR));
  return { ...z, pcm };
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function noise(n: number, dbfs: number, r: () => number): Float32Array {
  const out = new Float32Array(n);
  const g = dbToGain(dbfs);
  for (let i = 0; i < n; i++) out[i] = g * gaussian(r);
  return out;
}

function addAt(dest: Float32Array, src: Float32Array, start: number, gain = 1): void {
  const n = Math.min(src.length, dest.length - start);
  for (let i = 0; i < n; i++) dest[start + i]! += src[i]! * gain;
}

/** Convolution through a power-of-two FFT: exact, and fast enough for half-second impulse responses. */
function convolve(x: Float32Array, h: Float32Array): Float32Array {
  let n = 1;
  while (n < x.length + h.length) n <<= 1;
  const a = new Float64Array(2 * n);
  const b = new Float64Array(2 * n);
  x.forEach((v, i) => (a[2 * i] = v));
  h.forEach((v, i) => (b[2 * i] = v));
  fft(a, n, false);
  fft(b, n, false);
  for (let i = 0; i < n; i++) {
    const re = a[2 * i]! * b[2 * i]! - a[2 * i + 1]! * b[2 * i + 1]!;
    const im = a[2 * i]! * b[2 * i + 1]! + a[2 * i + 1]! * b[2 * i]!;
    a[2 * i] = re;
    a[2 * i + 1] = im;
  }
  fft(a, n, true);
  const out = new Float32Array(x.length);
  for (let i = 0; i < out.length; i++) out[i] = a[2 * i]! / n;
  return out;
}

function fft(d: Float64Array, n: number, inverse: boolean): void {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [d[2 * i], d[2 * j]] = [d[2 * j]!, d[2 * i]!];
      [d[2 * i + 1], d[2 * j + 1]] = [d[2 * j + 1]!, d[2 * i + 1]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const u = 2 * (i + k);
        const v = 2 * (i + k + len / 2);
        const xr = d[v]! * wr - d[v + 1]! * wi;
        const xi = d[v]! * wi + d[v + 1]! * wr;
        d[v] = d[u]! - xr;
        d[v + 1] = d[u + 1]! - xi;
        d[u] = d[u]! + xr;
        d[u + 1] = d[u + 1]! + xi;
      }
    }
  }
}

/** Dry signal plus a decaying-noise room (RT60 seconds), wet level in dB relative to dry. */
export function addReverb(x: Float32Array, rt60: number, wetDb: number, r: () => number): Float32Array {
  const len = Math.round(rt60 * SR);
  const ir = new Float32Array(len);
  let energy = 0;
  for (let i = 0; i < len; i++) {
    ir[i] = gaussian(r) * 10 ** ((-3 * i) / len);
    energy += ir[i]! * ir[i]!;
  }
  const norm = 1 / Math.sqrt(energy);
  for (let i = 0; i < len; i++) ir[i]! *= norm;
  const wet = convolve(x, ir);
  const g = dbToGain(wetDb);
  const out = new Float32Array(x.length);
  for (let i = 0; i < out.length; i++) out[i] = x[i]! + g * wet[i]!;
  return out;
}

export interface Scene {
  stream: Float32Array;
  /** True onset times (seconds) of every strike placed. */
  onsets: number[];
}

/** Silence (-70 dBFS noise) followed by strikes; each strike is {zone, at seconds, gain dB}. */
export function scene(strikes: { zone: Zone; at: number; gainDb?: number }[], seconds: number, r: () => number, floorDb = -70): Scene {
  const stream = noise(Math.round(seconds * SR) + FFT, floorDb, r);
  const onsets: number[] = [];
  for (const s of strikes) {
    const start = FFT + Math.round(s.at * SR);
    addAt(stream, s.zone.pcm, start, dbToGain(s.gainDb ?? 0));
    onsets.push((start + s.zone.onset) / SR);
  }
  return { stream, onsets };
}

/** Browser-like poller: a frame every ~16.7 ms (+-3 ms jitter), each passing the newest FFT samples. */
export function poll(det: NoteDetector, stream: Float32Array, r: () => number): HeardEvent[] {
  const events: HeardEvent[] = [];
  let t = FFT / SR;
  const end = stream.length / SR;
  while (t < end) {
    const idx = Math.min(stream.length - 1, Math.round((t + (r() * 2 - 1) * 0.003) * SR));
    if (idx >= FFT - 1) {
      const e = det.update(stream.subarray(idx - FFT + 1, idx + 1), idx / SR);
      if (e) events.push(e);
    }
    t += 1 / 60;
  }
  return events;
}

export type VoiceKind = "mm" | "la" | "ta";

/**
 * A voiced syllable on `key`, exactly in tune on average, as a seeded synthetic: "mm" is a hum (60-120 ms attack, a strong
 * fundamental with steeply falling partials), "la" a sung vowel through formants (25-40 ms attack), "ta" a 5-10 ms noise burst
 * and then the held vowel. All carry 5.5 Hz vibrato of 20-30 cents (times `vibrato`) plus a slow pitch drift, a 0.8 s sustain and a short release.
 * The result starts at its first sound and has an RMS of `rmsDb` dBFS over its sustain.
 */
export function voice(kind: VoiceKind, key: number, r: () => number, rmsDb: number, vibrato = 1): Float32Array {
  const burst = kind === "ta" ? Math.round((0.005 + 0.005 * r()) * SR) : 0;
  const attack = Math.round((kind === "mm" ? 0.06 + 0.06 * r() : kind === "la" ? 0.025 + 0.015 * r() : 0.01) * SR);
  const sustain = Math.round(0.8 * SR);
  const release = Math.round(0.08 * SR);
  const n = burst + attack + sustain + release;
  const out = new Float32Array(n);
  const f0 = 440 * 2 ** ((key - 69) / 12);
  const depth = (20 + 10 * r()) * vibrato;
  const vphase = 2 * Math.PI * r();
  const driftPhase = 2 * Math.PI * r();
  const formants = [[700, 110], [1220, 120], [2600, 160]] as const;
  let phase = 2 * Math.PI * r();
  for (let i = 0; i < n - burst; i++) {
    const t = i / SR;
    const cents = depth * Math.sin(2 * Math.PI * 5.5 * t + vphase) + 4 * Math.sin(2 * Math.PI * 0.9 * t + driftPhase);
    const f = f0 * 2 ** (cents / 1200);
    phase += (2 * Math.PI * f) / SR;
    let v = 0;
    for (let h = 1; h * f < 5000; h++) {
      let g = 1;
      if (kind === "mm") g = h ** -2.5;
      else for (const [fc, bw] of formants) g += 3 / (1 + ((h * f - fc) / bw) ** 2);
      v += (kind === "mm" ? g : g / h ** 0.8) * Math.sin(h * phase);
    }
    const up = Math.min(1, i / attack);
    const down = Math.min(1, (n - burst - i) / release);
    out[burst + i] = v * 0.5 * (1 - Math.cos(Math.PI * up)) * Math.min(1, down);
  }
  let energy = 0;
  const lo = burst + attack;
  for (let i = lo; i < lo + sustain; i++) energy += out[i]! ** 2;
  const g = dbToGain(rmsDb) / Math.sqrt(energy / sustain);
  for (let i = 0; i < n; i++) out[i]! *= g;
  // The consonant: a bright noise burst as loud as the vowel's peak, fading over its own length.
  for (let i = 0; i < burst; i++) out[i] = (r() * 2 - 1) * dbToGain(rmsDb + 3) * Math.exp((-3 * i) / burst);
  return out;
}

/** A voice alone in the room: -70 dBFS noise, then the syllable 0.5 s in. */
export function voiceScene(kind: VoiceKind, key: number, r: () => number, rmsDb = -30, vibrato = 1): Scene {
  const stream = noise(Math.round(2 * SR) + FFT, -70, r);
  const start = FFT + Math.round(0.5 * SR);
  addAt(stream, voice(kind, key, r, rmsDb, vibrato), start);
  return { stream, onsets: [start / SR] };
}

/** A piano strike on `key` while someone hums "mm" on `humKey`, `humDb` below the strike's own level. */
export function humAlong(zone: Zone, humKey: number, humDb: number, r: () => number): Scene {
  const sc = scene([{ zone, at: 0.5 }], 1.8, r);
  const from = zone.onset;
  const to = Math.min(zone.pcm.length, zone.onset + Math.round(0.6 * SR));
  let energy = 0;
  for (let i = from; i < to; i++) energy += zone.pcm[i]! ** 2;
  const rmsDb = 10 * Math.log10(energy / (to - from));
  addAt(sc.stream, voice("mm", humKey, r, rmsDb + humDb), FFT + Math.round(0.5 * SR) + zone.onset);
  return sc;
}
