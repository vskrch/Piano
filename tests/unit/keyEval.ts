import { CORPUS, type CorpusTune } from "./keyCorpus";

/** A tone as the key estimator takes it. */
export interface EvalTone { midi: number; durationMs: number; confidence: number; startMs: number }

const BEAT_MS = 500;

/** Small seeded PRNG (mulberry32) so the noisy rendering is the same on every run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rendering A: the melody alone, as written, `shift` semitones up. */
export function renderClean(tune: CorpusTune, shift: number): EvalTone[] {
  let at = 0;
  return tune.notes.map(n => {
    const tone = { midi: n.midi + shift, durationMs: n.beats * BEAT_MS * 0.92, confidence: 0.9, startMs: at };
    at += n.beats * BEAT_MS;
    return tone;
  });
}

/**
 * Rendering B: what a transcriber hands over. About 15% of notes grow a low-confidence ghost a fifth or an octave
 * above, about 5% are replaced by a semitone neighbour at low confidence, and onsets and lengths jitter.
 */
export function renderNoisy(tune: CorpusTune, shift: number, seed: number): EvalTone[] {
  const rand = seeded(seed);
  const out: EvalTone[] = [];
  let at = 0;
  for (const n of tune.notes) {
    const start = Math.max(0, at + (rand() - 0.5) * 80);
    const durationMs = n.beats * BEAT_MS * (0.7 + 0.3 * rand());
    let midi = n.midi + shift;
    let confidence = 0.6 + 0.4 * rand();
    if (rand() < 0.05) { midi += rand() < 0.5 ? 1 : -1; confidence = 0.25 + 0.2 * rand(); }
    out.push({ midi, durationMs, confidence, startMs: start });
    if (rand() < 0.15) out.push({ midi: midi + (rand() < 0.5 ? 7 : 12), durationMs, confidence: 0.15 + 0.25 * rand(), startMs: start });
    at += n.beats * BEAT_MS;
  }
  return out;
}

/** The previous detector (plain Krumhansl-Schmuckler, sharp-only names), kept as the baseline v2 must beat. */
export function estimateKeyV1(tones: readonly { midi: number; durationMs: number; confidence: number }[]): { tonic: number; mode: "major" | "minor" } {
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minor = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  if (!tones.length) return { tonic: 0, mode: "major" };
  const pc = new Float64Array(12);
  for (const t of tones) pc[((t.midi % 12) + 12) % 12]! += Math.max(80, t.durationMs) * t.confidence;
  const meanX = pc.reduce((a, b) => a + b, 0) / 12;
  let best = -Infinity;
  let key: { tonic: number; mode: "major" | "minor" } = { tonic: 0, mode: "major" };
  for (let root = 0; root < 12; root++) {
    for (const [mode, profile] of [["major", major], ["minor", minor]] as const) {
      const meanY = profile.reduce((a, b) => a + b, 0) / 12;
      let num = 0; let denX = 0; let denY = 0;
      for (let i = 0; i < 12; i++) {
        const dx = pc[(root + i) % 12]! - meanX;
        const dy = profile[i]! - meanY;
        num += dx * dy; denX += dx * dx; denY += dy * dy;
      }
      const corr = denX > 0 && denY > 0 ? num / Math.sqrt(denX * denY) : 0;
      if (corr > best) { best = corr; key = { tonic: root, mode }; }
    }
  }
  return key;
}

export interface Cell { hit: number; total: number }
export type Accuracy = Record<"major" | "minor" | "overall", Cell>;
export type Guess = (tones: EvalTone[]) => { tonic: number; mode: "major" | "minor" };

const SEEDS = [11, 23, 37];

/** Exact-key accuracy of `guess` over every corpus tune in all 12 transpositions, for the clean and the noisy rendering. */
export function evaluate(guess: Guess): { clean: Accuracy; noisy: Accuracy } {
  const fresh = (): Accuracy => ({ major: { hit: 0, total: 0 }, minor: { hit: 0, total: 0 }, overall: { hit: 0, total: 0 } });
  const clean = fresh();
  const noisy = fresh();
  const score = (acc: Accuracy, tune: CorpusTune, shift: number, tones: EvalTone[]) => {
    const g = guess(tones);
    const ok = g.tonic === (tune.tonic + shift) % 12 && g.mode === tune.mode;
    for (const cell of [acc[tune.mode], acc.overall]) { cell.total++; if (ok) cell.hit++; }
  };
  for (const tune of CORPUS) {
    for (let shift = 0; shift < 12; shift++) {
      score(clean, tune, shift, renderClean(tune, shift));
      for (const seed of SEEDS) score(noisy, tune, shift, renderNoisy(tune, shift, seed * 100 + shift));
    }
  }
  return { clean, noisy };
}

export function pct(c: Cell): string { return c.total ? `${((100 * c.hit) / c.total).toFixed(1)}%` : "n/a"; }
