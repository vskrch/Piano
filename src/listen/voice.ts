import { stretch } from "./pitch";

/** The longest window a tracker follows, in samples; it steps by a quarter of its chunk. */
const MAX_CHUNK = 1536;
const MAX_PARTIAL = 6;
const MAX_HZ = 5000;
/** Partials this far (dB) below the note's strongest are too weak to follow: their phase is noise. */
const GATE_DB = 9;
const MIN_CHUNKS = 6;
const MAX_CHUNKS = 64;
const TINY = 1e-12;
/** A trace has sagged when it falls below this share of its earlier peak, and rebounded when it later regains this multiple of its low. */
const SAG_RATIO = 10 ** (-1.5 / 20);
/** A real swell has gained this much by the chunk of this index. */
const SWELL_BY = 3;
const SWELL_RATIO = 10 ** (1.5 / 20);
const DROP_RATIO = 10 ** (-2 / 20);
const REBOUND_RATIO = 10 ** (3 / 20);

/** Frequency (Hz) of partial h of the note at `hz` (heard key `key`): a string's partials sit slightly above exact multiples. */
export function partialHz(key: number, hz: number, h: number): number {
  return hz * h * 2 ** ((stretch(key) * (h * h - 1)) / 1200);
}

export interface PartialShape {
  /** Mean amplitude of the note's strongest low partial: how loud the note is, comparable between notes of one window. */
  level: number;
  /** False when every low partial of the note sits where another note's partial would blur it: nothing below says anything then. */
  clear: boolean;
  /** Largest departure (rad, rms) of a strong low partial's phase from a straight line. A string holds its pitch; a voice wavers. */
  wobble: number;
  /** Growth (dB) of the strongest partial from its first chunk to its peak: a struck string starts at its peak. */
  rise: number;
  /** Level (dB) of the strongest partial's last chunk against its peak: 0 when it is still sounding at full strength. */
  hold: number;
}

/** Follows the low partials of a note through the part of an FFT window that comes after its onset. */
export class PartialTracker {
  private readonly window: Float64Array;
  private readonly hop: number;
  /** Two partials closer than this (Hz) blur into one in a chunk: the main lobe of its Hann window. */
  private readonly blur: number;
  private readonly amp = new Float64Array(MAX_CHUNKS);
  private readonly phase = new Float64Array(MAX_CHUNKS);

  /**
   * @param chunk samples in each short window (a multiple of 4, at most MAX_CHUNK); a shorter one sees a faster change of level
   * @param settle seconds after the onset to skip: the strike itself is not yet the held pitch
   */
  constructor(readonly sampleRate: number, readonly chunk: number, readonly settle: number) {
    if (chunk > MAX_CHUNK || chunk % 4 !== 0) throw new RangeError(`chunk ${chunk} must be a multiple of 4 and at most ${MAX_CHUNK}`);
    this.hop = chunk / 4;
    this.blur = (2 * sampleRate) / chunk;
    this.window = new Float64Array(chunk);
    for (let i = 0; i < chunk; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / chunk);
  }

  /**
   * The shape of the note sounding at `hz` (heard key `key`) in `buf` after sample `onset`; `others` are the
   * frequencies (Hz) of the partials of every other note sounding. Partials that others blur, or whose level shows a
   * second strike, are not used. Null when too little sound follows the onset to judge, or the note has no partial
   * in range.
   */
  measure(buf: Float32Array, onset: number, key: number, hz: number, others: readonly number[] = []): PartialShape | null {
    const first = Math.max(0, Math.round(onset + this.settle * this.sampleRate));
    const chunks = Math.min(MAX_CHUNKS, Math.floor((buf.length - this.chunk - first) / this.hop) + 1);
    if (chunks < MIN_CHUNKS) return null;
    const found: { mean: number; clear: boolean; wobble: number; rise: number; hold: number }[] = [];
    for (let h = 1; h <= MAX_PARTIAL; h++) {
      const f = partialHz(key, hz, h);
      if (f > MAX_HZ) break;
      const mean = this.follow(buf, first, chunks, (2 * Math.PI * f) / this.sampleRate);
      let peak = 0;
      for (let c = 0; c < chunks; c++) peak = Math.max(peak, this.amp[c]!);
      found.push({
        mean,
        clear: !others.some((o) => Math.abs(o - f) < this.blur) && !this.rebounds(chunks),
        wobble: this.straightness(chunks),
        // A swell starts at once; a trace that sits level and then jumps is another strike.
        rise: this.amp[SWELL_BY]! >= this.amp[0]! * SWELL_RATIO ? 20 * Math.log10((peak + TINY) / (this.amp[0]! + TINY)) : 0,
        hold: 20 * Math.log10((this.amp[chunks - 1]! + TINY) / (peak + TINY)),
      });
    }
    if (found.length === 0) return null;
    const loudest = found.reduce((a, b) => (b.mean > a.mean ? b : a));
    // Only partials that are clear of other notes and not far below the note's loudest can be trusted.
    const clear = found.filter((p) => p.clear && p.mean >= loudest.mean * 10 ** (-GATE_DB / 20));
    if (clear.length === 0) return { level: loudest.mean, clear: false, wobble: 0, rise: 0, hold: 0 };
    const top = clear.reduce((a, b) => (b.mean > a.mean ? b : a));
    const wobble = Math.max(...clear.map((p) => p.wobble));
    return { level: loudest.mean, clear: true, wobble, rise: top.rise, hold: top.hold };
  }

  /**
   * True when the amplitude trace sank and then climbed back: a second strike on a ringing partial (the old strike
   * fades, the new one briefly cancels it and then lifts the level). A sound that only swells or only fades, as a
   * hum or a lone strike does, never does this.
   */
  private rebounds(chunks: number): boolean {
    let high = this.amp[0]!;
    let low = Infinity;
    for (let c = 1; c < chunks; c++) {
      const a = this.amp[c]! + TINY;
      // A sudden drop between neighbouring chunks is a strike cancelling a partial; so is a dip that is later regained.
      if (a < (this.amp[c - 1]! + TINY) * DROP_RATIO) return true;
      if (a < high * SAG_RATIO) low = Math.min(low, a);
      if (low < Infinity && a > low * REBOUND_RATIO) return true;
      high = Math.max(high, a);
    }
    return false;
  }

  /** Fills `amp` and the unwrapped `phase` of one partial, chunk by chunk; returns its mean amplitude. */
  private follow(buf: Float32Array, first: number, chunks: number, w: number): number {
    const cd = Math.cos(w);
    const sd = Math.sin(w);
    let total = 0;
    for (let c = 0; c < chunks; c++) {
      const s = first + c * this.hop;
      let cr = Math.cos(w * s);
      let ci = -Math.sin(w * s);
      let re = 0;
      let im = 0;
      for (let i = 0; i < this.chunk; i++) {
        const x = buf[s + i]! * this.window[i]!;
        re += x * cr;
        im += x * ci;
        const t = cr * cd + ci * sd;
        ci = ci * cd - cr * sd;
        cr = t;
      }
      this.amp[c] = Math.hypot(re, im);
      total += this.amp[c]!;
      const p = Math.atan2(im, re);
      if (c === 0) this.phase[0] = p;
      else {
        const d = p - (this.phase[c - 1]! % (2 * Math.PI));
        this.phase[c] = this.phase[c - 1]! + d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
      }
    }
    return total / chunks;
  }

  /** Amplitude-weighted rms departure of `phase` from its best straight line. */
  private straightness(n: number): number {
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const w = this.amp[i]! + TINY;
      sw += w;
      sx += w * i;
      sy += w * this.phase[i]!;
      sxx += w * i * i;
      sxy += w * i * this.phase[i]!;
    }
    const slope = (sw * sxy - sx * sy) / (sw * sxx - sx * sx);
    const icpt = (sy - slope * sx) / sw;
    let r2 = 0;
    for (let i = 0; i < n; i++) r2 += (this.amp[i]! + TINY) * (this.phase[i]! - icpt - slope * i) ** 2;
    return Math.sqrt(r2 / sw);
  }
}
