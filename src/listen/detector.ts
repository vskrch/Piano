import { PitchAnalyzer } from "./pitch";
import { SpectrumAnalyzer } from "./spectrum";
import { partialHz, PartialTracker } from "./voice";

export interface HeardEvent {
  /** Stream time (s) of the estimated onset. */
  onsetTime: number;
  /** Stream time (s) of the frame that completed the analysis. */
  analysisTime: number;
  /** Notes heard, ascending, with the tuning already applied. */
  notes: number[];
  /** Per note, 0..1: the share of its harmonic series that is present in the sound. */
  salience: Map<number, number>;
  /** Loudest short-term level between the onset and the analysis, dBFS. */
  levelDb: number;
  /** Per note, measured pitch deviation from equal temperament in cents (includes the tuning's own cents). */
  cents?: Map<number, number>;
  /** The transpose that was applied to `notes`. */
  transpose?: number;
  /** Notes heard well off the tuned key grid (a voice, a whistle): reported, but never called a mistake. */
  unsure?: number[];
}

export interface Tuning {
  /** Semitones the keyboard sounds above the key pressed. */
  transpose: number;
  cents: number;
}

export interface DetectorOptions {
  sampleRate: number;
  fftSize?: number;
  tuning?: Tuning;
}

/** Salience a note needs to be reported; the strongest note of a strike gets the lower bar. */
const MIN_SALIENCE = 0.4;
const MIN_SALIENCE_FIRST = 0.3;
const ENERGY_N = 1024;
const BLOCK = 128;
const SNAPSHOTS = 6;
/** The analysis runs once this share of an FFT window has elapsed since the onset. */
const ANALYSIS_DELAY = 0.9;
const RISE_DB = 6;
const ABOVE_FLOOR_DB = 10;
const FLUX_MIN = 22;
const FLUX_RATIO = 2.5;
const FLUX_REF = 1e-6;
const FLUX_MAX_BIN = 213;
const SUBTRACT = 1.6;
/** Growth (see PitchAnalyzer.rise) of a ringing key that was struck again. */
const RESTRIKE_RISE = 1.25;
/** Lower growth that still means a re-strike when the onset brought nothing else, for a key just heard struck. */
const RESTRIKE_MASKED = 0.9;
/** How recently (s) a key must have been heard struck for that lower growth to count. */
const RESTRIKE_RECENT = 0.45;
const SUPPRESS_BEFORE = 0.03;
const SUPPRESS_AFTER = 0.15;
const ECHO_AFTER = 0.4;
/** A pending strike analysed this late (s) would be judged on audio from after it, so it is dropped. */
const STALE_AFTER = 0.1;
/** A pitch this far (cents) between the tuned keys is a voice or other sliding sound, not a key. */
const OFF_GRID_CENTS = 30;
/** Upper partials this wide (bins) are smeared by a sliding pitch: a piano partial holds its pitch and reads about 2.3 to 3.5. */
const SMEARED_BINS = 4;
/**
 * A held voice, as opposed to a struck string, shows in the low partials of its note: its pitch wavers (a string's phase
 * runs straight), and its level climbs after the onset and then holds (a string is loudest when struck, then decays).
 * Voices lie between about 110 Hz and 1 kHz; outside it the tests are not used (a low piano string's fundamental swells like a hum).
 */
const VOICE_LO = 45;
/** Under this a struck string's fundamental swells like a hum, so there a climb must also show in the attack of a sound that grew from silence. */
const SWELLING_BASS = 48;
const VOICE_HI = 84;
const WOBBLE_RAD = 0.4;
const CLIMB_DB = 4.3;
const HOLD_DB = -1;
/** A hum that rises from nothing has no hammer thump: the onset's sharpest 128-sample step is small. */
const THUMP_DB = 13;
const SOFT_CLIMB_DB = 5;
const SOFT_HOLD_DB = -0.6;
/** Partials of every other sounding note that blur a note's own partials. */
const BLUR_PARTIALS = 16;
const DB_FLOOR = -120;
/** The 61-key range the app teaches. */
const KEYBOARD_LO = 36;
const KEYBOARD_HI = 96;

/** True when key n sits on an upper partial (2nd to 16th) of key k. */
function isPartialOf(n: number, k: number): boolean {
  const h = 2 ** ((n - k) / 12);
  return h >= 1.9 && Math.abs(n - k - 12 * Math.log2(Math.round(h))) < 0.5 && Math.round(h) <= 16;
}

interface AppSound {
  notes: number[];
  time: number;
}

export class NoteDetector {
  readonly sampleRate: number;
  readonly fftSize: number;
  private tuning: Tuning;
  private levelDb = DB_FLOOR;

  private readonly spectrum: SpectrumAnalyzer;
  private readonly framer = new SpectrumAnalyzer(ENERGY_N);
  private readonly pitch: PitchAnalyzer;
  /** Follows a partial's pitch and level over the sound after the strike has settled. */
  private readonly tracker: PartialTracker;
  /** Follows its level from the onset itself, for a hum that is already well into its rise when it is first heard. */
  private readonly attackTracker: PartialTracker;
  private readonly mags = new Float32Array(ENERGY_N / 2 + 1);
  private lastL = new Float32Array(ENERGY_N / 2 + 1);
  private nextL = new Float32Array(ENERGY_N / 2 + 1);
  private readonly snaps: Float32Array[];
  private readonly snapTimes = new Float64Array(SNAPSHOTS);
  private snapCount = 0;
  private readonly now: Float32Array;
  private readonly pre: Float32Array;
  private readonly diff: Float32Array;

  private frames = 0;
  private floorDb = DB_FLOOR;
  private fluxAvg = 10;
  private readonly recent = [DB_FLOOR, DB_FLOOR, DB_FLOOR];
  private pending: { onsetTime: number; analyzeAt: number; peakDb: number; thump: number } | null = null;
  private holdUntil = -Infinity;
  private appSounds: AppSound[] = [];
  /** Heard-grid keys already sounding just before the pending onset. */
  private ringing: number[] = [];
  /** Onset and heard-grid keys of the last event reported. */
  private last: { onsetTime: number; keys: number[] } | null = null;

  constructor(opts: DetectorOptions) {
    this.sampleRate = opts.sampleRate;
    this.fftSize = opts.fftSize ?? 8192;
    this.tuning = opts.tuning ?? { transpose: 0, cents: 0 };
    this.spectrum = new SpectrumAnalyzer(this.fftSize);
    this.pitch = new PitchAnalyzer(this.sampleRate, this.fftSize);
    this.tracker = new PartialTracker(this.sampleRate, 1536, 0.02);
    this.attackTracker = new PartialTracker(this.sampleRate, 1024, 0);
    this.snaps = Array.from({ length: SNAPSHOTS }, () => new Float32Array(this.fftSize));
    this.now = new Float32Array(this.fftSize / 2 + 1);
    this.pre = new Float32Array(this.fftSize / 2 + 1);
    this.diff = new Float32Array(this.fftSize / 2 + 1);
  }

  get level(): number {
    return this.levelDb;
  }

  setTuning(t: Tuning): void {
    this.tuning = { transpose: t.transpose, cents: t.cents };
  }

  /**
   * The app sounds `notes` at `time`: pitches as heard in the room (after the app's Transpose), not keys. They are
   * compared with detected notes plus the calibration transpose, so the two transposes never mix.
   */
  markAppSound(notes: number[], time: number): void {
    this.appSounds = this.appSounds.filter((a) => a.time > time - 5);
    this.appSounds.push({ notes: [...notes], time });
  }

  reset(): void {
    this.frames = 0;
    this.snapCount = 0;
    this.floorDb = DB_FLOOR;
    this.fluxAvg = 10;
    this.recent.fill(DB_FLOOR);
    this.pending = null;
    this.holdUntil = -Infinity;
    this.appSounds = [];
    this.ringing = [];
    this.last = null;
    this.lastL.fill(0);
    this.levelDb = DB_FLOOR;
  }

  update(latest: Float32Array, time: number): HeardEvent | null {
    const n = Math.min(latest.length, this.fftSize);
    if (n < ENERGY_N) return null;
    const off = latest.length - ENERGY_N;
    let sum = 0;
    for (let i = off; i < latest.length; i++) sum += latest[i]! * latest[i]!;
    const db = 10 * Math.log10(sum / ENERGY_N + 1e-12);
    this.levelDb = db;
    const flux = this.fluxOf(latest, off);
    this.keepSnapshot(latest, time);

    const rise = db - Math.max(this.recent[0]!, this.recent[1]!, this.recent[2]!);
    const aboveFloor = db - this.floorDb;
    const warm = this.frames >= 4;
    this.frames++;
    this.recent[0] = this.recent[1]!;
    this.recent[1] = this.recent[2]!;
    this.recent[2] = db;

    const loud = warm && aboveFloor >= ABOVE_FLOOR_DB && (rise >= RISE_DB || flux >= Math.max(FLUX_MIN, FLUX_RATIO * this.fluxAvg));
    if (!loud) {
      this.floorDb = this.floorDb === DB_FLOOR ? db : this.floorDb + (db < this.floorDb ? 0.3 : 0.002) * (db - this.floorDb);
      this.fluxAvg += 0.05 * (flux - this.fluxAvg);
    }

    const p = this.pending;
    if (p) {
      p.peakDb = Math.max(p.peakDb, db);
      if (time < p.analyzeAt) return null;
      this.pending = null;
      // After a gap in polling (hidden tab, suspended context) the window no longer holds the strike.
      if (time - p.analyzeAt > STALE_AFTER) return null;
      return this.analyze(latest, time, p.onsetTime, p.peakDb, p.thump);
    }
    if (!loud || time < this.holdUntil) return null;

    const { onsetTime, thump } = this.locateOnset(latest, time);
    const appEnd = this.appSoundEnd(onsetTime);
    if (appEnd !== null) {
      this.holdUntil = appEnd;
      return null;
    }
    this.capturePre(onsetTime);
    this.pending = { onsetTime, analyzeAt: onsetTime + (ANALYSIS_DELAY * this.fftSize) / this.sampleRate, peakDb: db, thump };
    return null;
  }

  /** Positive log-spectral change against the previous frame's neighbourhood maximum (SuperFlux style). */
  private fluxOf(latest: Float32Array, off: number): number {
    this.framer.magnitude(latest, this.mags, off);
    const cur = this.nextL;
    const prev = this.lastL;
    let flux = 0;
    for (let b = 0; b < this.mags.length; b++) cur[b] = Math.log10(1 + this.mags[b]! / FLUX_REF);
    for (let b = 1; b < FLUX_MAX_BIN; b++) {
      const ref = Math.max(prev[b - 1]!, prev[b]!, prev[b + 1]!);
      if (cur[b]! > ref) flux += cur[b]! - ref;
    }
    this.nextL = prev;
    this.lastL = cur;
    return flux;
  }

  private keepSnapshot(latest: Float32Array, time: number): void {
    const slot = this.snapCount % SNAPSHOTS;
    const dst = this.snaps[slot]!;
    if (latest.length === this.fftSize) dst.set(latest);
    else {
      dst.fill(0);
      dst.set(latest.subarray(Math.max(0, latest.length - this.fftSize)), Math.max(0, this.fftSize - latest.length));
    }
    this.snapTimes[slot] = time;
    this.snapCount++;
  }

  /** First 128-sample block of the newest samples whose energy jumps well above what came before, and that jump (dB). */
  private locateOnset(latest: Float32Array, time: number): { onsetTime: number; thump: number } {
    const nb = Math.min(ENERGY_N / BLOCK + 2, Math.floor(latest.length / BLOCK));
    const start = latest.length - nb * BLOCK;
    let acc = 0;
    let at = 0;
    let thump = 0;
    for (let j = 0; j < nb; j++) {
      let e = 0;
      for (let i = 0; i < BLOCK; i++) e += latest[start + j * BLOCK + i]! ** 2;
      if (j > 0 && at === 0 && e > 5 * (acc / j) && e > 1e-9 * BLOCK) {
        at = j;
        thump = 10 * Math.log10(e / (acc / j));
      }
      acc += e;
    }
    if (at === 0) at = nb - 4;
    return { onsetTime: time - ((nb - at) * BLOCK) / this.sampleRate, thump };
  }

  /** End of the latest announced window that covers the onset, or null when the onset is not the app's. */
  private appSoundEnd(onsetTime: number): number | null {
    let end: number | null = null;
    for (const a of this.appSounds) {
      if (onsetTime >= a.time - SUPPRESS_BEFORE && onsetTime <= a.time + SUPPRESS_AFTER) end = Math.max(end ?? -Infinity, a.time + SUPPRESS_AFTER);
    }
    return end;
  }

  /** Magnitude spectrum of the last window that ended before the onset: what is still ringing. */
  private capturePre(onsetTime: number): void {
    const have = Math.min(this.snapCount, SNAPSHOTS);
    let pick = -1;
    let best = -Infinity;
    let oldest = -1;
    let oldestT = Infinity;
    for (let s = 0; s < have; s++) {
      const t = this.snapTimes[s]!;
      if (t < oldestT) {
        oldestT = t;
        oldest = s;
      }
      if (t <= onsetTime - 0.004 && t > best) {
        best = t;
        pick = s;
      }
    }
    this.spectrum.magnitude(this.snaps[pick >= 0 ? pick : oldest]!, this.pre);
    this.ringing = this.pitch
      .analyze(this.pre, this.pre, this.tuning.cents, this.range())
      .filter((p) => p.salience >= MIN_SALIENCE_FIRST)
      .map((p) => p.key);
  }

  /** The heard-key span the keyboard can sound under the current transpose. */
  private range(): [number, number] {
    return [KEYBOARD_LO + this.tuning.transpose, KEYBOARD_HI + this.tuning.transpose];
  }

  private analyze(latest: Float32Array, time: number, onsetTime: number, peakDb: number, thump: number): HeardEvent | null {
    const buf = latest.length === this.fftSize ? latest : this.snaps[(this.snapCount - 1) % SNAPSHOTS]!;
    this.spectrum.magnitude(buf, this.now);
    for (let b = 0; b < this.now.length; b++) this.diff[b] = Math.max(0, this.now[b]! - SUBTRACT * this.pre[b]!);
    // Subtracting what was ringing also erases a ringing key that was struck again, so put back the keys that grew.
    // Octave ghosts of a ringing key are skipped: their partials are that key's own.
    const rises = this.ringing.filter((k) => !this.ringing.includes(k - 12)).map((k) => [k, this.pitch.rise(k, this.pre, this.now, this.tuning.cents)] as const);
    for (const [k, rise] of rises) if (rise >= RESTRIKE_RISE) this.pitch.restore(k, this.now, this.diff);
    let heard = this.pick();
    // An onset that brought nothing new, or only partials of a ringing key left over from the subtraction, was that
    // key struck again even if its growth was masked, but only for a key heard struck just before: a ringing key
    // alone often reads near 1, so a tap or knock later in its decay must not bring it back.
    const recent = this.last !== null && onsetTime - this.last.onsetTime <= RESTRIKE_RECENT ? this.last.keys : [];
    const masked = rises.filter(([k, rise]) => rise >= RESTRIKE_MASKED && rise < RESTRIKE_RISE && recent.includes(k)).map(([k]) => k);
    const leftover = (n: number): boolean => masked.some((k) => isPartialOf(n + this.tuning.transpose, k));
    if (masked.length > 0 && heard.notes.every(leftover)) {
      for (const k of masked) this.pitch.restore(k, this.now, this.diff);
      heard = this.pick();
    }
    const { salience, cents, width } = heard;
    // App notes that began inside this window (the learner played just ahead of them) are not the learner's.
    const notes = heard.notes.filter((n) => !this.appSounds.some((a) => a.time > onsetTime && a.time <= time && a.notes.includes(n + this.tuning.transpose)));
    for (const n of heard.notes) {
      if (notes.includes(n)) continue;
      salience.delete(n);
      cents.delete(n);
      width.delete(n);
    }
    if (notes.length === 0) return null;
    if (this.isLateEcho(onsetTime, notes)) return null;
    // A pitch far between the keys, or one that slides across the window (smeared partials), is a voice or a
    // whistle: report it, but never as a mistake. When the strongest note is such a sound, the other notes are its
    // overtones read as keys, so none of them is a mistake either.
    const sliding = notes.filter((n) => Math.abs(cents.get(n)! - this.tuning.cents) > OFF_GRID_CENTS || width.get(n)! > SMEARED_BINS);
    const strongest = notes.reduce((a, n) => (salience.get(n)! > salience.get(a)! ? n : a));
    const voiced = this.voiced(buf, notes, cents, onsetTime, time, thump);
    // The loudest note speaks for the event: a quiet hum beside a struck key must not take the key down with it.
    const unsure = sliding.includes(strongest) || voiced.loud ? notes : notes.filter((n) => sliding.includes(n) || voiced.notes.some((v) => this.related(n, v)));
    this.last = { onsetTime, keys: notes.map((n) => n + this.tuning.transpose) };
    return { onsetTime, analysisTime: time, notes, salience, levelDb: peakDb, cents, transpose: this.tuning.transpose, ...(unsure.length > 0 ? { unsure } : {}) };
  }

  /** True when heard notes a and b are the same pitch, or one is an upper partial of the other. */
  private related(a: number, b: number): boolean {
    const t = this.tuning.transpose;
    return a === b || isPartialOf(a + t, b + t) || isPartialOf(b + t, a + t);
  }

  /**
   * Notes whose low partials behave like a voice's, and whether the loudest note is one of them. Only partials that no
   * other sounding note blurs are used, and a partial whose level sags and recovers (a second strike) is dropped.
   */
  private voiced(buf: Float32Array, notes: number[], cents: Map<number, number>, onsetTime: number, time: number, thump: number): { notes: number[]; loud: boolean } {
    const onset = buf.length - (time - onsetTime) * this.sampleRate;
    // Nothing ringing and no hammer thump at the onset: the sound grew from silence.
    const soft = this.ringing.length === 0 && thump < THUMP_DB;
    const heard = notes.map((n) => {
      const key = n + this.tuning.transpose;
      return { n, key, hz: 440 * 2 ** ((key - 69) / 12 + cents.get(n)! / 1200) };
    });
    const ringing = this.ringing.map((key) => ({ key, hz: 440 * 2 ** ((key - 69) / 12 + this.tuning.cents / 1200) }));
    const voice: number[] = [];
    let loudest = -1;
    let level = 0;
    for (const { n, key, hz } of heard) {
      const others = [...heard.filter((o) => o.n !== n), ...ringing].flatMap((o) => Array.from({ length: BLUR_PARTIALS }, (_, i) => partialHz(o.key, o.hz, i + 1)));
      const s = this.tracker.measure(buf, onset, key, hz, others);
      if (!s) continue;
      if (s.level > level) [loudest, level] = [n, s.level];
      if (!s.clear || key < VOICE_LO || key > VOICE_HI) continue;
      const grewFromSilence = soft && this.risesFromSilence(buf, onset, key, hz, others);
      const climbs = s.rise >= CLIMB_DB && s.hold >= HOLD_DB && (key >= SWELLING_BASS || grewFromSilence);
      if (s.wobble >= WOBBLE_RAD || climbs || grewFromSilence) voice.push(n);
    }
    return { notes: voice, loud: voice.includes(loudest) };
  }

  private risesFromSilence(buf: Float32Array, onset: number, key: number, hz: number, others: readonly number[]): boolean {
    const s = this.attackTracker.measure(buf, onset, key, hz, others);
    return s !== null && s.clear && s.rise >= SOFT_CLIMB_DB && s.hold >= SOFT_HOLD_DB;
  }

  /** Notes in the evidence spectrum, on the key grid, with the tuning applied. */
  private pick(): { notes: number[]; salience: Map<number, number>; cents: Map<number, number>; width: Map<number, number> } {
    const picks = this.pitch.analyze(this.diff, this.now, this.tuning.cents, this.range());
    const notes: number[] = [];
    const salience = new Map<number, number>();
    const cents = new Map<number, number>();
    const width = new Map<number, number>();
    for (const pk of picks) {
      const note = pk.key - this.tuning.transpose;
      const bar = notes.length === 0 ? MIN_SALIENCE_FIRST : MIN_SALIENCE;
      if (pk.salience < bar || note < 0 || note > 127 || salience.has(note)) continue;
      notes.push(note);
      salience.set(note, pk.salience);
      cents.set(note, this.tuning.cents + pk.cents);
      width.set(note, pk.width);
    }
    notes.sort((a, b) => a - b);
    return { notes, salience, cents, width };
  }

  /**
   * A sound the app made that reached the microphone later than the onset window allows: an app note is heard, and
   * every other note is an app note or an octave or other partial relative of one, which is how a single piano note
   * can read. A learner's octave of an app note, heard alone, is still the learner's.
   */
  private isLateEcho(onsetTime: number, notes: number[]): boolean {
    const keys = notes.map((n) => n + this.tuning.transpose);
    return this.appSounds.some(
      (a) =>
        onsetTime > a.time + SUPPRESS_AFTER &&
        onsetTime <= a.time + ECHO_AFTER &&
        keys.some((k) => a.notes.includes(k)) &&
        keys.every((k) => a.notes.some((m) => k === m || isPartialOf(k, m) || isPartialOf(m, k))),
    );
  }
}
