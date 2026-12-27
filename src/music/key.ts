/** Musical key: estimating it from detected notes, and naming, spelling and displaying it. Pure: no React, no DOM. */

export type KeyMode = "major" | "minor";

/** A detected note, as the estimator needs it. Missing confidence counts as 1. */
export interface KeyTone { midi: number; durationMs: number; confidence?: number; startMs?: number }

export interface KeyEstimate {
  /** Tonic pitch class, 0 = C. */
  tonic: number;
  mode: KeyMode;
  /** ASCII, conventionally spelled: "Bb Major", "F# Minor". */
  name: string;
  /** 0..1: how far the best key leads the next one, scaled down for very short input. */
  confidence: number;
  runnerUp: { tonic: number; mode: KeyMode; name: string } | null;
}

// Temperley's Kostka-Payne profiles (Music Cognition, 2001). They beat Krumhansl-Schmuckler on the corpus in
// tests/unit/keyCorpus.ts (+14 points clean, +21 noisy): they weight the fifth and third less than the tonic.
const PROFILE: Record<KeyMode, readonly number[]> = {
  major: [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4],
  minor: [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33],
};
const MAJOR_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const MINOR_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"] as const;
/** Sharps (+) or flats (-) in each key signature, by tonic pitch class. */
const SIGNATURE: Record<KeyMode, readonly number[]> = {
  major: [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5],
  minor: [-3, 4, -1, -6, 1, -4, 3, -2, 5, 0, -5, 2],
};
const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"];
const SCALE: Record<KeyMode, readonly number[]> = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const SHARP_SPELLING = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT_SPELLING = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

const pc = (midi: number): number => ((Math.round(midi) % 12) + 12) % 12;
const trust = (t: KeyTone): number => t.confidence ?? 1;
/** Notes below this confidence still vote by pitch class (softly) but do not mark where a tune starts, ends or bottoms out. */
const TRUSTED = 0.5;
/** The sung tune counts this many times extra in the pitch-class histogram: it states the key, the accompaniment decorates it. */
const LEAD_BOOST = 2;
/** Size of the tonic prior (first note, last notes, lowest note) against a correlation that spans -1..1. */
const TONIC_PRIOR = 0.06;

/** Pearson correlation of a histogram with a profile rotated to start at `tonic`. */
function fit(hist: readonly number[], profile: readonly number[], tonic: number): number {
  const meanH = hist.reduce((a, b) => a + b, 0) / 12;
  const meanP = profile.reduce((a, b) => a + b, 0) / 12;
  let num = 0;
  let dh = 0;
  let dp = 0;
  for (let i = 0; i < 12; i++) {
    const h = hist[(tonic + i) % 12]! - meanH;
    const p = profile[i]! - meanP;
    num += h * p;
    dh += h * h;
    dp += p * p;
  }
  return dh > 0 && dp > 0 ? num / Math.sqrt(dh * dp) : 0;
}

/**
 * Estimates the key. Pitch classes vote by duration x confidence squared (a ghost note at 0.3 counts for 9%, not 30%),
 * the sung `lead` votes extra, and each key scores its profile correlation plus a small prior for the notes that
 * name a tonic in practice: the first note, the last three notes and the lowest note. Those separate a key from
 * its relative major or minor and from its dominant, which a pitch-class count alone confuses.
 */
export function estimateKey(tones: readonly KeyTone[], opts: { lead?: readonly KeyTone[] } = {}): KeyEstimate {
  const lead = opts.lead ?? [];
  const hist = new Array<number>(12).fill(0);
  const vote = (list: readonly KeyTone[], times: number) => {
    for (const t of list) hist[pc(t.midi)]! += times * Math.max(80, t.durationMs) * trust(t) ** 2;
  };
  vote(tones, 1);
  vote(lead, LEAD_BOOST);
  if (!hist.some(v => v > 0)) return { tonic: 0, mode: "major", name: "C Major", confidence: 0, runnerUp: null };

  const firm = (list: readonly KeyTone[]) => list.filter(t => trust(t) >= TRUSTED);
  const firmLead = firm(lead);
  const firmMix = firm(tones);
  const tune = [...(firmLead.length ? firmLead : firmMix)].sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  const prior = new Array<number>(12).fill(0);
  if (tune.length) {
    prior[pc(tune[0]!.midi)]! += 1;
    const tail = tune.slice(-3);
    tail.forEach((t, i) => { prior[pc(t.midi)]! += (i + 1) / ((tail.length * (tail.length + 1)) / 2); });
    const low = [...firmMix, ...firmLead].reduce((lo, t) => (t.midi < lo.midi ? t : lo));
    prior[pc(low.midi)]! += 1;
  }

  const keys: { tonic: number; mode: KeyMode; score: number }[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ["major", "minor"] as const) keys.push({ tonic, mode, score: fit(hist, PROFILE[mode], tonic) + TONIC_PRIOR * prior[tonic]! });
  }
  keys.sort((a, b) => b.score - a.score || a.tonic - b.tonic);
  const [best, second] = [keys[0]!, keys[1]!];
  // A lead of 0.1 in score is a clear call; fewer than 12 confidence-weighted notes cannot support one.
  const seen = new Set<KeyTone>();
  let evidence = 0;
  for (const t of [...tones, ...lead]) {
    if (seen.has(t)) continue;
    seen.add(t);
    evidence += trust(t);
  }
  const confidence = Math.min(1, (best.score - second.score) / 0.1) * Math.min(1, evidence / 12);
  return {
    tonic: best.tonic,
    mode: best.mode,
    name: keyName(best.tonic, best.mode),
    confidence: Number(confidence.toFixed(2)),
    runnerUp: { tonic: second.tonic, mode: second.mode, name: keyName(second.tonic, second.mode) },
  };
}

/** Conventional ASCII name, "Bb Major" or "F# Minor". */
export function keyName(tonic: number, mode: KeyMode): string {
  const t = ((tonic % 12) + 12) % 12;
  return `${(mode === "major" ? MAJOR_NAMES : MINOR_NAMES)[t]} ${mode === "major" ? "Major" : "Minor"}`;
}

/** Reads "A# Major", "Bb Major", "B♭ major", "f# minor"; null when it is not a key name. */
export function parseKey(sig: string): { tonic: number; mode: KeyMode } | null {
  const m = /^\s*([A-Ga-g])\s*([#♯]|b|♭)?\s+([A-Za-z]+)\s*$/.exec(sig);
  const mode = m?.[3]!.toLowerCase();
  if (!m || (mode !== "major" && mode !== "minor")) return null;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]!.toUpperCase() as "C"];
  const shift = m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? -1 : 0;
  return { tonic: (base + shift + 12) % 12, mode };
}

/** "B♭ major" for display; a name that does not parse comes back unchanged. */
export function displayKey(sig: string): string {
  const key = parseKey(sig);
  if (!key) return sig;
  return keyName(key.tonic, key.mode).replace("#", "♯").replace(/^([A-G])b/, "$1♭").replace(/Major|Minor/, mode => mode.toLowerCase());
}

/** The sharps or flats a key signature carries, in signature order, with a short label. */
export function keySignature(tonic: number, mode: KeyMode): { sharps: number; flats: number; altered: string[]; label: string } {
  const n = SIGNATURE[mode][((tonic % 12) + 12) % 12]!;
  const count = Math.abs(n);
  const altered = (n > 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, count).map(letter => letter + (n > 0 ? "♯" : "♭"));
  return { sharps: Math.max(0, n), flats: Math.max(0, -n), altered, label: count ? `${count}${n > 0 ? "♯" : "♭"}` : "no ♯ or ♭" };
}

const LETTER_BASE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;

/** Pitch class of each of the key's seven scale degrees, spelled with its letter and accidental. */
function diatonicSpelling(tonic: number, mode: KeyMode): Map<number, { letter: string; accidental: number }> {
  const n = SIGNATURE[mode][((tonic % 12) + 12) % 12]!;
  const altered = n > 0 ? SHARP_ORDER.slice(0, n) : FLAT_ORDER.slice(0, -n);
  const accidental = n > 0 ? 1 : n < 0 ? -1 : 0;
  const out = new Map<number, { letter: string; accidental: number }>();
  for (const letter of LETTERS) {
    const acc = altered.includes(letter) ? accidental : 0;
    out.set((LETTER_BASE[letter]! + acc + 12) % 12, { letter, accidental: acc });
  }
  return out;
}

/** Note name with octave (C4 = 60). Scale notes follow the key's letters; other notes take ♭ in flat keys and ♯ elsewhere. */
export function spellNote(midi: number, key?: { tonic: number; mode: KeyMode } | null): string {
  const m = Math.round(midi);
  if (key) {
    const spelled = diatonicSpelling(key.tonic, key.mode).get(pc(m));
    if (spelled) {
      const symbol = spelled.accidental > 0 ? "♯" : spelled.accidental < 0 ? "♭" : "";
      const octave = Math.floor((m - LETTER_BASE[spelled.letter]! - spelled.accidental) / 12) - 1;
      return `${spelled.letter}${symbol}${octave}`;
    }
  }
  const flats = key ? keySignature(key.tonic, key.mode).flats > 0 : false;
  return `${(flats ? FLAT_SPELLING : SHARP_SPELLING)[pc(m)]}${Math.floor(m / 12) - 1}`;
}

/** Pitch classes of the scale, tonic first; natural minor for minor. */
export function scalePitchClasses(tonic: number, mode: KeyMode): number[] {
  return SCALE[mode].map(step => (((tonic + step) % 12) + 12) % 12);
}
