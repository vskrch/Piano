/**
 * Multi-note pitch picking from a magnitude spectrum: weighted harmonic summation with iterative cancellation proposes
 * candidate keys, then each candidate must prove it is a note and not a harmonic or sub-harmonic of the others.
 */

export const KEY_LO = 28;
export const KEY_HI = 103;

export interface Pick {
  /** Key on the heard (frequency) grid, before any transpose. */
  key: number;
  /** Weighted share of the key's harmonic series that is present in the sound, 0..1. */
  salience: number;
  /** Measured deviation from the grid, in cents. */
  cents: number;
  /** Median width (bins, at half height) of the key's upper partials: about 2.3 for a steady string, wider for a sliding voice; 0 when too few are clear. */
  width: number;
}

const P = 40;
const FMAX = 6000;
const BAND_CENTS = 35;
const EV_LO_DB = 14;
const EV_HI_DB = 34;
const MIN_FLOOR = 1e-5;
/** Low quantile of the local spectrum, scaled to equal the median of pure noise (Rayleigh), so dense chords do not raise it. */
const FLOOR_QUANTILE = 0.3;
const FLOOR_SCALE = 1.39;
const WEIGHT_EXP = 0.6;
/** Candidates are proposed down to this share of the best rank; pruning does the real filtering. */
const PROPOSE_MIN = 0.1;
const COINCIDE_CENTS = 45;
/** Above this partial number a series is too dense and too inharmonic to say any frequency is not one of its partials. */
const DENSE = 12;
const UNIQUE_TOT_MIN = 0.6;
const UNIQUE_SAL_MIN = 0.2;
const EXCESS_DB_MIN = 0.25;
/** Partials that measure whether a sounding key grew: none is shared with a note an octave or a twelfth above. */
const RISE_PARTIALS = [1, 5, 7, 11, 13];
/** Share of the loudest of those partials that a partial needs to take part in the measure. */
const RISE_MIN_LEVEL = 0.1;
/** Salience cap for notes that are only supported as an octave above another note: heard, but never confident. */
const OCTAVE_SALIENCE = 0.45;

/** Partials (and the evidence each needs) whose peak width tells a steady string from a sliding voice. */
const WIDTH_FIRST = 6;
const WIDTH_LAST = 16;
const WIDTH_EVIDENCE = 0.3;
const WIDTH_MIN_PARTIALS = 3;
/** Widest a peak is followed outwards from its top, in bins. */
const WIDTH_SPAN = 24;

/** Cents of upward stretch per (h*h-1), fitted to the grand-piano pack; grows toward the treble. */
export function stretch(k: number): number {
  return Math.min(4, 0.28 * 2.35 ** ((k - 60) / 12));
}

const partialCentre = (f0: number, k: number, h: number): number => f0 * h * 2 ** ((stretch(k) * (h * h - 1)) / 1200);

export class PitchAnalyzer {
  private readonly binHz: number;
  private readonly nBins: number;
  private readonly floor: Float32Array;
  private readonly resid: Float32Array;
  private readonly scratch = new Float32Array(257);
  private readonly weights = new Float32Array(P + 1);
  private readonly f0 = new Float64Array(KEY_HI + 1);
  private readonly taken = new Uint8Array(KEY_HI + 1);
  /** Pristine per-partial tables, index k*(P+1)+h. */
  private readonly ev = new Float32Array((KEY_HI + 1) * (P + 1));
  private readonly amp = new Float32Array((KEY_HI + 1) * (P + 1));
  private readonly dev = new Float32Array((KEY_HI + 1) * (P + 1));
  private readonly wid = new Float32Array((KEY_HI + 1) * (P + 1));
  private readonly sal = new Float32Array(KEY_HI + 1);

  constructor(readonly sampleRate: number, readonly fftSize: number) {
    this.binHz = sampleRate / fftSize;
    this.nBins = fftSize / 2 + 1;
    this.floor = new Float32Array(this.nBins);
    this.resid = new Float32Array(this.nBins);
    for (let h = 1; h <= P; h++) this.weights[h] = h ** -WEIGHT_EXP;
  }

  /**
   * `spec` is the evidence spectrum (ringing notes removed); `raw` sets the noise floor it is judged against;
   * `range` is the heard-key span the keyboard can actually sound.
   */
  analyze(spec: Float32Array, raw: Float32Array, centsOffset: number, range: [number, number], maxNotes = 6): Pick[] {
    this.computeFloor(raw);
    this.resid.set(spec);
    this.tune(centsOffset);
    this.tabulate(spec);
    const cands = this.propose(maxNotes + 3);
    for (const k of cands.slice()) {
      for (const o of [k - 12, k + 12]) if (o >= KEY_LO && o <= KEY_HI && !cands.includes(o)) cands.push(o);
    }
    // Keys the keyboard cannot play need two clear partials: a lone high peak is more often a ringing partial than a note.
    const kept = this.prune(cands.filter((k) => (k >= range[0] && k <= range[1]) || this.strongPartials(k) >= Math.min(2, this.partials(k))));
    return kept
      .sort((a, b) => b - a)
      .slice(-maxNotes)
      .map((key) => ({ key, salience: this.octaveOnly(key, kept) ? Math.min(this.sal[key]!, OCTAVE_SALIENCE) : this.sal[key]!, cents: this.measureCents(key), width: this.measureWidth(key) }));
  }

  /**
   * How much key k, sounding in `before`, grew in `after`: the median ratio over RISE_PARTIALS, which no note an
   * octave or a twelfth above shares. Partials far below the key's loudest are skipped: a new strike's broadband
   * attack swamps them. A ringing key reads near or below 1; struck again it usually reads well above.
   */
  rise(k: number, before: Float32Array, after: Float32Array, centsOffset: number): number {
    this.tune(centsOffset);
    const found: [h: number, bin: number][] = [];
    let loudest = 0;
    for (const h of RISE_PARTIALS) {
      if (h > this.partials(k)) break;
      const b = this.peak(before, k, h);
      if (b < 0) continue;
      found.push([h, b]);
      loudest = Math.max(loudest, before[b]!);
    }
    const rises: number[] = [];
    for (const [h, b] of found) {
      if (before[b]! < RISE_MIN_LEVEL * loudest) continue;
      const a = this.peak(after, k, h);
      rises.push(a < 0 ? 0 : after[a]! / before[b]!);
    }
    rises.sort((x, y) => x - y);
    return rises.length === 0 ? 0 : rises[(rises.length - 1) >> 1]!;
  }

  /** Copies the bins around every partial of key k from `from` into `into` (after `rise`, which tunes the grid). */
  restore(k: number, from: Float32Array, into: Float32Array): void {
    for (let h = 1; h <= this.partials(k); h++) {
      const b = this.peak(from, k, h);
      if (b >= 0) for (let j = b - 3; j <= b + 3; j++) into[j] = from[j]!;
    }
  }

  private tune(centsOffset: number): void {
    for (let k = KEY_LO; k <= KEY_HI; k++) this.f0[k] = 440 * 2 ** ((k - 69 + centsOffset / 100) / 12);
  }

  private partials(k: number): number {
    return Math.min(P, Math.floor(FMAX / this.f0[k]!));
  }

  /** Local noise floor: a low quantile over a wide neighbourhood, evaluated on a coarse grid and interpolated. */
  private computeFloor(spec: Float32Array): void {
    const stride = 32;
    const half = 128;
    const top = Math.min(this.nBins - 1, Math.ceil(FMAX / this.binHz) + stride);
    let prevC = 0;
    let prevV = 0;
    for (let c = 0; c <= top + stride; c += stride) {
      const lo = Math.max(0, c - half);
      const hi = Math.min(this.nBins - 1, c + half);
      const n = hi - lo + 1;
      const s = this.scratch.subarray(0, n);
      for (let i = 0; i < n; i++) s[i] = spec[lo + i]!;
      s.sort();
      const v = Math.max(MIN_FLOOR, s[Math.floor(n * FLOOR_QUANTILE)]! * FLOOR_SCALE);
      if (c > 0) {
        for (let b = prevC; b < c && b < this.nBins; b++) this.floor[b] = prevV + ((v - prevV) * (b - prevC)) / stride;
      }
      prevC = c;
      prevV = v;
    }
  }

  /** Strongest true local maximum of `spec` within the stiffness-corrected search band of partial h of key k, or -1. */
  private peak(spec: Float32Array, k: number, h: number): number {
    const centre = partialCentre(this.f0[k]!, k, h);
    const lo = Math.max(2, Math.floor((centre * 2 ** (-BAND_CENTS / 1200)) / this.binHz));
    const hi = Math.min(this.nBins - 3, Math.ceil((centre * 2 ** (BAND_CENTS / 1200)) / this.binHz));
    let best = -1;
    let bv = 0;
    for (let b = lo; b <= hi; b++) {
      const v = spec[b]!;
      if (v > bv && v >= spec[b - 1]! && v >= spec[b + 1]! && v >= spec[b - 2]! && v >= spec[b + 2]!) {
        bv = v;
        best = b;
      }
    }
    return best;
  }

  private evidence(spec: Float32Array, b: number): number {
    const db = 20 * Math.log10(spec[b]! / this.floor[b]!);
    return Math.min(1, Math.max(0, (db - EV_LO_DB) / (EV_HI_DB - EV_LO_DB)));
  }

  /** Fractional bin of the peak at `b` by parabolic interpolation of log magnitudes. */
  private refine(spec: Float32Array, b: number): number {
    const a = Math.log(spec[b - 1]! + 1e-12);
    const c = Math.log(spec[b]! + 1e-12);
    const d = Math.log(spec[b + 1]! + 1e-12);
    const den = a - 2 * c + d;
    return den < 0 ? b + Math.max(-0.5, Math.min(0.5, (0.5 * (a - d)) / den)) : b;
  }

  /** Evidence, amplitude and pitch deviation of every partial of every key in the unmodified spectrum. */
  private tabulate(spec: Float32Array): void {
    for (let k = KEY_LO; k <= KEY_HI; k++) {
      let sum = 0;
      let tot = 0;
      const H = this.partials(k);
      for (let h = 1; h <= H; h++) {
        const i = k * (P + 1) + h;
        tot += this.weights[h]!;
        const b = this.peak(spec, k, h);
        if (b < 0) {
          this.ev[i] = 0;
          this.amp[i] = 0;
          continue;
        }
        this.ev[i] = this.evidence(spec, b);
        this.amp[i] = spec[b]!;
        this.wid[i] = this.widthAt(spec, b);
        this.dev[i] = 1200 * Math.log2((this.refine(spec, b) * this.binHz) / (this.f0[k]! * h)) - stretch(k) * (h * h - 1);
        sum += this.weights[h]! * this.ev[i]!;
      }
      this.sal[k] = tot > 0 ? sum / tot : 0;
    }
  }

  /** Weighted evidence of key k in the residual spectrum. */
  private score(k: number): { sum: number; sal: number } {
    let sum = 0;
    let tot = 0;
    const H = this.partials(k);
    for (let h = 1; h <= H; h++) {
      tot += this.weights[h]!;
      const b = this.peak(this.resid, k, h);
      if (b >= 0) sum += this.weights[h]! * this.evidence(this.resid, b);
    }
    return { sum, sal: tot > 0 ? sum / tot : 0 };
  }

  /** Iterative cancellation: take the best key, delete its partials, repeat. */
  private propose(max: number): number[] {
    this.taken.fill(0);
    const out: number[] = [];
    let first = 0;
    for (let n = 0; n < max; n++) {
      let bestKey = -1;
      let bestRank = 0;
      for (let k = KEY_LO; k <= KEY_HI; k++) {
        if (this.taken[k]) continue;
        const s = this.score(k);
        const rank = s.sum * s.sal;
        if (rank > bestRank) {
          bestRank = rank;
          bestKey = k;
        }
      }
      if (bestKey < 0 || (n > 0 && bestRank < PROPOSE_MIN * first)) break;
      if (n === 0) first = bestRank;
      out.push(bestKey);
      this.taken[bestKey] = 1;
      const H = this.partials(bestKey);
      for (let h = 1; h <= H; h++) {
        const b = this.peak(this.resid, bestKey, h);
        if (b < 0) continue;
        for (let j = Math.max(0, b - 3); j <= Math.min(this.nBins - 1, b + 3); j++) this.resid[j] = 0;
      }
    }
    return out;
  }

  /** Number of the key's partials that are clearly present: a lone spectral peak is not a pitch. */
  private strongPartials(k: number): number {
    let n = 0;
    for (let h = 1; h <= this.partials(k); h++) if (this.ev[k * (P + 1) + h]! >= 0.5) n++;
    return n;
  }

  /** True when key k is accepted only through the octave test: it has no partials of its own. */
  private octaveOnly(k: number, set: number[]): boolean {
    for (let h = 1; h <= this.partials(k); h++) {
      const f = partialCentre(this.f0[k]!, k, h);
      if (!set.some((j) => j !== k && this.coincident(j, f))) return false;
    }
    return true;
  }

  /** The partial of key j that sits within COINCIDE_CENTS of frequency f, as a partial number, or 0. */
  private coincident(j: number, f: number): number {
    const h = Math.round(f / this.f0[j]!);
    if (h < 1) return 0;
    if (h > DENSE) return h;
    const cents = Math.abs(1200 * Math.log2(f / partialCentre(this.f0[j]!, j, h)));
    return cents < COINCIDE_CENTS ? h : 0;
  }

  /**
   * Drop candidates that are not independent notes until every survivor passes. Keys that fail on partials of their
   * own go first, so a sub-octave ghost cannot outlive the real note whose partials it borrowed.
   */
  private prune(cands: number[]): number[] {
    const set = cands.slice();
    for (;;) {
      let worst = -1;
      let worstMargin = 0;
      let ownFail = false;
      for (let i = 0; i < set.length; i++) {
        const own = this.ownMargin(set[i]!, set);
        const m = own ?? this.octaveMargin(set[i]!, set);
        if (m >= 0) continue;
        // Own-partial failures go first (weakest first); borrowed-partial failures go highest key first.
        const better =
          worst < 0 ||
          (own !== null && (!ownFail || m < worstMargin)) ||
          (own === null && !ownFail && set[i]! > set[worst]!);
        if (better) {
          worst = i;
          worstMargin = m;
          ownFail = own !== null;
        }
      }
      if (worst < 0) return set;
      set.splice(worst, 1);
    }
  }

  /** Evidence on the partials no other candidate owns, minus the bar; null when the key has too few of its own. */
  private ownMargin(k: number, set: number[]): number | null {
    let uSum = 0;
    let uTot = 0;
    const H = this.partials(k);
    for (let h = 1; h <= H; h++) {
      const f = partialCentre(this.f0[k]!, k, h);
      if (set.some((j) => j !== k && this.coincident(j, f))) continue;
      uTot += this.weights[h]!;
      uSum += this.weights[h]! * this.ev[k * (P + 1) + h]!;
    }
    return uTot >= UNIQUE_TOT_MIN ? uSum / uTot - UNIQUE_SAL_MIN : null;
  }

  /** A key whose partials are all owned passes only as the octave above a member that its partials stand out from. */
  private octaveMargin(k: number, set: number[]): number {
    return set.includes(k - 12) ? this.octaveExcess(k) - EXCESS_DB_MIN : -Infinity;
  }

  /** Median level (dB) of the octave-up key's partials above what the neighbouring partials of the key below predict. */
  private octaveExcess(k: number): number {
    const o = (k - 12) * (P + 1);
    const level = (h: number): number => 20 * Math.log10(this.amp[o + h]! + 1e-12);
    const t: number[] = [];
    for (let h = 1; h <= 8 && 2 * h + 1 <= Math.min(P, this.partials(k - 12)); h++) {
      if (this.ev[o + 2 * h]! < 0.3 || this.ev[o + 2 * h - 1]! < 0.3 || this.ev[o + 2 * h + 1]! < 0.3) continue;
      t.push(level(2 * h) - (level(2 * h - 1) + level(2 * h + 1)) / 2);
    }
    if (t.length < 2) return -Infinity;
    t.sort((x, y) => x - y);
    return t[t.length >> 1]!;
  }

  /** Width in bins of the spectral peak at `b`, counted where it first falls below half its height on each side. */
  private widthAt(spec: Float32Array, b: number): number {
    const half = spec[b]! / 2;
    let w = 1;
    for (const dir of [-1, 1]) {
      let j = b;
      while (j + dir > 0 && j + dir < this.nBins && spec[j + dir]! >= half && Math.abs(j - b) < WIDTH_SPAN) j += dir;
      const inside = spec[j]!;
      const outside = spec[j + dir] ?? 0;
      w += Math.abs(j - b) + (inside > outside ? (inside - half) / (inside - outside) : 0);
    }
    return w - 1;
  }

  /** Median peak width over the key's upper partials. */
  private measureWidth(k: number): number {
    const ws: number[] = [];
    for (let h = WIDTH_FIRST; h <= WIDTH_LAST; h++) {
      const i = k * (P + 1) + h;
      if (h <= this.partials(k) && this.ev[i]! >= WIDTH_EVIDENCE) ws.push(this.wid[i]!);
    }
    ws.sort((x, y) => x - y);
    return ws.length < WIDTH_MIN_PARTIALS ? 0 : ws[ws.length >> 1]!;
  }

  /** Pitch deviation from the grid in cents: evidence-weighted mean over the lowest few partials. */
  private measureCents(k: number): number {
    let acc = 0;
    let wsum = 0;
    for (let h = 1; h <= 4; h++) {
      const i = k * (P + 1) + h;
      if (this.ev[i]! < 1) continue;
      acc += this.dev[i]! / h;
      wsum += 1 / h;
    }
    return wsum > 0 ? acc / wsum : 0;
  }
}
