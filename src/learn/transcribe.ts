import { estimateKey } from "../music/key";
import { clampTo61, frequencyHz, MIDI_MAX, MIDI_MIN, noteName } from "../music/pitch";
import type { FingerCue, Hand, PracticeAct, PracticeProgram, PracticeStep } from "./lessons";
import { leadFromPcm, mixedRecordingLead } from "./leadTrack";
import type { DetectedTone } from "./tone";

export type { DetectedTone } from "./tone";

export interface ToneMapSummary {
  keySignature: string;
  /** 0..1: how clearly the detected key leads the next candidate. Low means the key is a guess. */
  keyConfidence?: number;
  /** The next most likely key ("A Minor" for "C Major"), shown when `keyConfidence` is low. */
  keyAlternative?: string;
  bpm: number;
  durationSec: number;
  noteCount: number;
  uniquePitches: number;
  dominantChords: string[];
  pitchHistogram: Array<{ note: string; midi: number; count: number }>;
  averageConfidence: number;
  /** Where the Easy melody came from: the separated voice, a lead-register line of the mix, the note
   * skyline, or an optional cloud transcription service. */
  melodySource?: "voice" | "mix" | "notes" | "cloud";
  /** The recording's distance from A4 = 440 Hz in cents, measured on the sung line. */
  tuningCents?: number;
  /** Estimated Sa pitch class, only when supported by a sustained drone and the sung line. */
  saPitchClass?: number;
  /** Why the vocal models were not used (failed to load); the melody then comes from the instruments. */
  vocalModelError?: string;
  /** Song Lab, when the Studio pack was on: which separator made the voice (`standard` when the pack did not run). */
  separation?: "studio-webgpu" | "standard";
  /** Song Lab, when the Studio pack ran: the pitch tracker that followed the separated voice. */
  pitchModel?: "crepe-full" | "crepe-tiny";
  /** Why Studio separation was skipped or did not use the fastest engine; shown as one muted line. */
  studioNote?: string;
}

export interface TranscriptionResult {
  program: PracticeProgram;
  tones: DetectedTone[];
  summary: ToneMapSummary;
  /** The tune for melody arrangements: the sung line, or a lead-register line when the note skyline leaps off it. */
  lead?: DetectedTone[];
  expressiveLead?: DetectedTone[];
}

const NOTE_NAMES_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/**
 * In-place radix-2 Cooley-Tukey FFT. Length must be a power of 2.
 */
export function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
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
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]!;
        const uIm = im[i + j]!;
        const vRe = re[i + j + half]! * wRe - im[i + j + half]! * wIm;
        const vIm = re[i + j + half]! * wIm + im[i + j + half]! * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }
}

function downsampleMono(pcm: Float32Array, srcRate: number, targetRate: number): { mono: Float32Array; rate: number } {
  if (srcRate <= targetRate * 1.15) return { mono: pcm, rate: srcRate };
  const ratio = srcRate / targetRate;
  const outLen = Math.floor(pcm.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const center = i * ratio;
    const i0 = Math.floor(center);
    const i1 = Math.min(pcm.length - 1, Math.ceil(center + ratio * 0.5));
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i0); j <= i1; j++) {
      sum += pcm[j]!;
      count += 1;
    }
    out[i] = count ? sum / count : 0;
  }
  return { mono: out, rate: targetRate };
}

function interpMag(mag: Float32Array, binFloat: number): number {
  const b0 = Math.floor(binFloat);
  if (b0 < 1 || b0 + 1 >= mag.length) return 0;
  const frac = binFloat - b0;
  const linear = mag[b0]! * (1 - frac) + mag[b0 + 1]! * frac;
  const localPeak = Math.max(mag[b0 - 1]!, mag[b0]!, mag[b0 + 1]!);
  return 0.45 * linear + 0.55 * localPeak;
}

/** The detected key's name, "Bb Major" style. See `estimateKey` in music/key.ts. */
export function detectKeySignature(tones: DetectedTone[]): string {
  return estimateKey(tones).name;
}

/**
 * Re-reads the key once the tune is known: the sung or lead line states it more reliably than the whole mix.
 * Key name, subtitle, hand tip and summary change together, so no screen shows two keys.
 */
export function withLeadKey<R extends { program: PracticeProgram; tones: DetectedTone[]; summary: ToneMapSummary }>(result: R, lead: readonly DetectedTone[]): R {
  if (!lead.length) return result;
  const key = estimateKey(result.tones, { lead });
  const old = result.program.keySignature;
  const program = key.name === old ? result.program : {
    ...result.program,
    keySignature: key.name,
    subtitle: `${key.name} · ${result.summary.bpm} BPM · ${result.program.acts.length} ${result.program.acts.length === 1 ? "Act" : "Acts"} · ${result.program.steps.length} steps`,
    handTip: `Detected in ${key.name} at ~${result.summary.bpm} BPM. Pick any Act below to loop-practice slow, or play through in Wait Mode.`,
  };
  const summary = { ...result.summary, keySignature: key.name, keyConfidence: key.confidence, ...(key.runnerUp ? { keyAlternative: key.runnerUp.name } : {}) };
  return { ...result, program, summary };
}

/**
 * Recognizes the cleanest chord label for a set of MIDI notes (Major, Minor, 7, Sus4).
 */
export function recognizeChord(midis: number[]): string | undefined {
  const pcs = new Set(midis.map(m => ((m % 12) + 12) % 12));
  if (pcs.size < 3 || pcs.size > 4) return undefined;
  for (const root of pcs) {
    for (const [suffix, intervals] of [
      ["", [0, 4, 7]], ["m", [0, 3, 7]], ["7", [0, 4, 7, 10]],
      ["m7", [0, 3, 7, 10]], ["sus4", [0, 5, 7]],
    ] as const) {
      if (intervals.length === pcs.size && intervals.every(iv => pcs.has((root + iv) % 12))) {
        return NOTE_NAMES_SHARP[root]! + suffix;
      }
    }
  }
  return undefined;
}

/**
 * Estimates tempo (BPM) from frame-level onset strength via autocorrelation in 64..176 BPM.
 */
function estimateBpm(flux: Float32Array, hopSec: number): number {
  if (flux.length < 20) return 100;
  const minLag = Math.max(1, Math.floor(60 / (176 * hopSec)));
  const maxLag = Math.min(flux.length - 2, Math.ceil(60 / (64 * hopSec)));
  let bestBpm = 100;
  let bestScore = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const count = flux.length - lag;
    for (let i = 0; i < count; i++) {
      sum += flux[i]! * flux[i + lag]!;
    }
    const bpm = 60 / (lag * hopSec);
    // Gentle perceptual prior centered near 108 BPM so tempo avoids half/double drift
    const prior = Math.exp(-0.5 * ((Math.log2(bpm / 108)) / 0.55) ** 2);
    const score = (sum / Math.max(1, count)) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }
  return Math.max(60, Math.min(180, Math.round(bestBpm)));
}

/**
 * Assigns ergonomic beginner LH/RH hand & 1..5 finger cues to a sorted step's MIDI notes.
 */
export function assignFingering(midis: number[], prevAnchorRh = 60, prevAnchorLh = 48): {
  cues: FingerCue[];
  anchorRh: number;
  anchorLh: number;
} {
  const sorted = [...new Set(midis.map(clampTo61))].sort((a, b) => a - b);
  const lhNotes: number[] = [];
  const rhNotes: number[] = [];

  if (sorted.length === 1) {
    const m = sorted[0]!;
    if (m < 57) lhNotes.push(m);
    else rhNotes.push(m);
  } else {
    // Low chords belong to the left hand even when they are close together; only a wide mixed
    // chord should be split across both hands. The old span test sent C3-E3-G3 to the right hand.
    const split = 58;
    if (sorted[sorted.length - 1]! < split) lhNotes.push(...sorted);
    else if (sorted[0]! >= split) rhNotes.push(...sorted);
    else for (const m of sorted) (m < split ? lhNotes : rhNotes).push(m);
  }

  let anchorRh = prevAnchorRh;
  let anchorLh = prevAnchorLh;
  const cues: FingerCue[] = [];

  if (lhNotes.length) {
    const span = lhNotes[lhNotes.length - 1]! - lhNotes[0]!;
    if (lhNotes.length === 1) {
      const m = lhNotes[0]!;
      const offset = m - anchorLh;
      let finger: 1 | 2 | 3 | 4 | 5 = 3;
      if (offset <= -4) {
        finger = 5;
        anchorLh = m + 4;
      } else if (offset <= -2) finger = 4;
      else if (offset <= 1) finger = 3;
      else if (offset <= 3) finger = 2;
      else {
        finger = 1;
        anchorLh = m - 4;
      }
      cues.push({ midi: m, note: noteName(m), finger, hand: "LH" });
    } else {
      for (let i = 0; i < lhNotes.length; i++) {
        const m = lhNotes[i]!;
        const norm = span > 0 ? (m - lhNotes[0]!) / span : i / Math.max(1, lhNotes.length - 1);
        const finger = Math.max(1, Math.min(5, 5 - Math.round(norm * 4))) as 1 | 2 | 3 | 4 | 5;
        cues.push({ midi: m, note: noteName(m), finger, hand: "LH" });
      }
      anchorLh = Math.round((lhNotes[0]! + lhNotes[lhNotes.length - 1]!) / 2);
    }
  }

  if (rhNotes.length) {
    const span = rhNotes[rhNotes.length - 1]! - rhNotes[0]!;
    if (rhNotes.length === 1) {
      const m = rhNotes[0]!;
      const offset = m - anchorRh;
      let finger: 1 | 2 | 3 | 4 | 5 = 3;
      if (offset <= 0) {
        finger = 1;
        if (offset < -3) anchorRh = m;
      } else if (offset <= 2) finger = 2;
      else if (offset <= 4) finger = 3;
      else if (offset <= 6) finger = 4;
      else {
        finger = 5;
        if (offset > 9) anchorRh = m - 7;
      }
      cues.push({ midi: m, note: noteName(m), finger, hand: "RH" });
    } else {
      for (let i = 0; i < rhNotes.length; i++) {
        const m = rhNotes[i]!;
        const norm = span > 0 ? (m - rhNotes[0]!) / span : i / Math.max(1, rhNotes.length - 1);
        const finger = Math.max(1, Math.min(5, 1 + Math.round(norm * 4))) as 1 | 2 | 3 | 4 | 5;
        cues.push({ midi: m, note: noteName(m), finger, hand: "RH" });
      }
      anchorRh = rhNotes[0]!;
    }
  }

  cues.sort((a, b) => a.midi - b.midi);
  return { cues, anchorRh, anchorLh };
}

function buildActs(steps: PracticeStep[]): PracticeAct[] {
  if (!steps.length) return [];
  const targetStepsPerAct = steps.length <= 12 ? steps.length : Math.min(16, Math.max(8, Math.ceil(steps.length / 4)));
  const acts: PracticeAct[] = [];
  let startIdx = 0;
  let actNum = 0;
  while (startIdx < steps.length) {
    let endIdx = Math.min(steps.length, startIdx + targetStepsPerAct);
    // Prefer splitting cleanly on a natural musical rest (>380 ms gap) near the boundary
    if (endIdx < steps.length) {
      for (let j = Math.max(startIdx + 4, endIdx - 3); j <= Math.min(steps.length - 2, endIdx + 3); j++) {
        const cur = steps[j]!;
        const nxt = steps[j + 1]!;
        if (nxt.startMs - (cur.startMs + cur.durationMs) > 380) {
          endIdx = j + 1;
          break;
        }
      }
    }
    // Avoid leaving a tiny 1–3 step orphan trailing act
    if (steps.length - endIdx > 0 && steps.length - endIdx < 4) {
      endIdx = steps.length;
    }

    const slice = steps.slice(startIdx, endIdx);
    const startMs = slice[0]!.startMs;
    const last = slice[slice.length - 1]!;
    const endMs = last.startMs + last.durationMs;

    const chordList: string[] = [];
    for (const step of slice) {
      step.actIndex = actNum;
      if (step.chord && chordList.at(-1) !== step.chord) chordList.push(step.chord);
    }

    const polyCount = slice.filter((s) => s.notes.length > 1).length;
    const spanSet = new Set(slice.flatMap((s) => s.notes));
    const difficulty: "Easy" | "Moderate" | "Challenging" =
      polyCount > slice.length * 0.35 || spanSet.size > 10
        ? "Challenging"
        : polyCount > 0 || spanSet.size > 6
          ? "Moderate"
          : "Easy";

    const fmt = (ms: number) => {
      const s = Math.floor(ms / 1000);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };

    const stepWord = slice.length === 1 ? "step" : "steps";
    acts.push({
      index: actNum,
      title: `Act ${actNum + 1}`,
      summary: `${fmt(startMs)}–${fmt(endMs)} · ${slice.length} ${stepWord}${chordList.length ? ` · ${chordList.slice(0, 4).join(" – ")}` : ""}`,
      startMs,
      endMs,
      stepStart: startIdx,
      stepEnd: endIdx,
      chords: chordList,
      difficulty,
    });

    startIdx = endIdx;
    actNum += 1;
  }

  return acts;
}

/**
 * Transcribes raw mono PCM audio into detected tones, musical summary,
 * structured Act Map, and interactive PracticeSteps for the 61-key piano.
 */
export function transcribeAudioPcm(
  pcmInput: Float32Array,
  sampleRate: number,
  opts?: { title?: string; source?: "audio" | "youtube"; maxSeconds?: number; maxPolyphony?: number },
): TranscriptionResult {
  const title = opts?.title?.trim() || "Uploaded Song";
  const source = opts?.source ?? "audio";
  const maxSeconds = opts?.maxSeconds ?? 150;
  const maxPolyphony = Math.max(1, Math.min(3, opts?.maxPolyphony ?? 3));

  const maxSamples = Math.min(pcmInput.length, Math.floor(sampleRate * maxSeconds));
  const clipped = pcmInput.subarray(0, maxSamples);
  const { mono, rate } = downsampleMono(clipped, sampleRate, 22050);

  const winSize = 4096;
  const hopSize = 512;
  const hopSec = hopSize / rate;
  const durationSec = mono.length / rate;

  // Precompute Hann window
  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
  }

  // Precompute candidate MIDI bin positions for MIDI 36..96
  const candidates: Array<{ midi: number; bins: number[] }> = [];
  for (let m = MIDI_MIN; m <= MIDI_MAX; m++) {
    const f0 = frequencyHz(m, 440);
    const bins: number[] = [];
    for (let h = 1; h <= 5; h++) {
      bins.push((f0 * h * winSize) / rate);
    }
    candidates.push({ midi: m, bins });
  }

  const numFrames = Math.max(0, Math.floor((mono.length - winSize) / hopSize) + 1);
  const re = new Float32Array(winSize);
  const im = new Float32Array(winSize);
  const halfN = winSize >> 1;
  const mag = new Float32Array(halfN);
  const prevMag = new Float32Array(halfN);
  const flux = new Float32Array(numFrames);
  const frameRms = new Float32Array(numFrames);
  const framePitches: Array<Array<{ midi: number; score: number }>> = [];

  let globalMaxRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < winSize; i++) {
      const s = mono[offset + i] ?? 0;
      sumSq += s * s;
      re[i] = s * hann[i]!;
      im[i] = 0;
    }
    const rms = Math.sqrt(sumSq / winSize);
    frameRms[f] = rms;
    if (rms > globalMaxRms) globalMaxRms = rms;

    fftRadix2(re, im);

    let frameFlux = 0;
    for (let k = 1; k < halfN; k++) {
      const m = Math.hypot(re[k]!, im[k]!);
      const diff = m - prevMag[k]!;
      if (diff > 0) frameFlux += diff;
      mag[k] = m;
      prevMag[k] = m;
    }
    flux[f] = frameFlux;

    // Harmonic salience scoring per MIDI note
    const scores: Array<{ midi: number; score: number }> = [];
    const hWeights = [1.0, 0.52, 0.32, 0.2, 0.12];
    for (const c of candidates) {
      const f1 = interpMag(mag, c.bins[0]!);
      if (f1 <= 1e-4) continue;
      let total = f1 * hWeights[0]!;
      let oddSupport = f1;
      for (let h = 1; h < c.bins.length; h++) {
        const b = c.bins[h]!;
        if (b >= halfN - 2) break;
        const hm = interpMag(mag, b);
        total += hm * hWeights[h]!;
        if ((h + 1) % 2 === 1) oddSupport += hm;
      }
      // Suppress sub-octave ghosts: a real fundamental needs meaningful f1 + odd harmonics relative to total
      const f2 = c.bins[1]! < halfN - 2 ? interpMag(mag, c.bins[1]!) : 0;
      if (f1 < f2 * 0.22 && oddSupport < f2 * 0.45) {
        total *= 0.35;
      }
      scores.push({ midi: c.midi, score: total });
    }

    scores.sort((a, b) => b.score - a.score);
    const picked: Array<{ midi: number; score: number }> = [];
    const topScore = scores[0]?.score ?? 0;
    if (topScore > 0) {
      for (const s of scores) {
        if (picked.length >= maxPolyphony) break;
        if (picked.length > 0 && s.score < topScore * 0.62) break;
        // Skip adjacent semitone spectral leakage or direct upper-octave harmonics of a much stronger picked note
        const conflict = picked.some(
          (p) =>
            Math.abs(p.midi - s.midi) <= 1 ||
            (s.midi - p.midi === 12 && s.score < p.score * 0.85) ||
            (s.midi - p.midi === 19 && s.score < p.score * 0.78),
        );
        if (!conflict) picked.push(s);
      }
    }
    framePitches.push(picked);
  }

  const silenceThreshold = Math.max(0.008, globalMaxRms * 0.085);
  const bpm = estimateBpm(flux, hopSec);

  // Adaptive onset detector for re-articulated repeated notes
  const isOnset = new Uint8Array(numFrames);
  for (let f = 2; f < numFrames - 1; f++) {
    let localSum = 0;
    let count = 0;
    for (let k = Math.max(0, f - 6); k <= Math.min(numFrames - 1, f + 6); k++) {
      localSum += flux[k]!;
      count += 1;
    }
    const avg = localSum / Math.max(1, count);
    if (
      frameRms[f]! > silenceThreshold &&
      flux[f]! > avg * 1.75 &&
      flux[f]! >= flux[f - 1]! &&
      flux[f]! > flux[f + 1]!
    ) {
      isOnset[f] = 1;
    }
  }

  // Track active pitch segments into DetectedTones
  interface ActiveTrack {
    midi: number;
    startFrame: number;
    lastFrame: number;
    maxRms: number;
    scoreSum: number;
    frames: number;
  }
  const active = new Map<number, ActiveTrack>();
  const rawTones: DetectedTone[] = [];

  const finalizeTrack = (tr: ActiveTrack) => {
    const startMs = Math.round(tr.startFrame * hopSec * 1000);
    const endMs = Math.round((tr.lastFrame + 1) * hopSec * 1000);
    const durationMs = endMs - startMs;
    if (durationMs < 75) return;
    const normEnergy = globalMaxRms > 0 ? tr.maxRms / globalMaxRms : 0.6;
    const velocity = Math.max(42, Math.min(118, Math.round(44 + normEnergy * 72)));
    const confidence = Math.max(0.45, Math.min(0.99, 0.55 + Math.min(0.44, tr.frames / 18)));
    rawTones.push({
      midi: tr.midi,
      note: noteName(tr.midi),
      hz: Number(frequencyHz(tr.midi, 440).toFixed(2)),
      startMs,
      endMs,
      durationMs,
      velocity,
      confidence: Number(confidence.toFixed(2)),
    });
  };

  for (let f = 0; f < numFrames; f++) {
    const activeNow = frameRms[f]! >= silenceThreshold ? framePitches[f]! : [];
    const nowMidis = new Set(activeNow.map((p) => p.midi));

    // Close tracks that ended or re-attacked on a strong onset
    for (const [m, tr] of [...active.entries()]) {
      const reAttack = isOnset[f] === 1 && nowMidis.has(m) && f - tr.startFrame >= 5;
      const missingLong = !nowMidis.has(m) && f - tr.lastFrame >= 2;
      if (reAttack || missingLong) {
        finalizeTrack(tr);
        active.delete(m);
      }
    }

    for (const p of activeNow) {
      const existing = active.get(p.midi);
      if (existing) {
        existing.lastFrame = f;
        existing.maxRms = Math.max(existing.maxRms, frameRms[f]!);
        existing.scoreSum += p.score;
        existing.frames += 1;
      } else {
        active.set(p.midi, {
          midi: p.midi,
          startFrame: f,
          lastFrame: f,
          maxRms: frameRms[f]!,
          scoreSum: p.score,
          frames: 1,
        });
      }
    }
  }
  for (const tr of active.values()) finalizeTrack(tr);

  const result = makePracticeMap(rawTones, { durationSec, bpm, title, source });
  const lead = leadFromPcm(mono, rate);
  return mixedRecordingLead(rawTones, lead)
    ? withLeadKey({ ...result, lead, summary: { ...result.summary, melodySource: "mix" } }, lead)
    : { ...result, summary: { ...result.summary, melodySource: "notes" } };
}

export function makePracticeMap(
  tones: DetectedTone[],
  { durationSec, bpm, title, source }: { durationSec: number; bpm?: number; title: string; source: "audio" | "youtube" },
): TranscriptionResult {
  const rawTones = [...tones].sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  if (bpm === undefined) {
    const hop = 0.02;
    const flux = new Float32Array(Math.ceil(durationSec / hop) + 1);
    for (const tone of rawTones) flux[Math.round(tone.startMs / (hop * 1000))] = 1;
    bpm = estimateBpm(flux, hop);
  }

  // Group near-simultaneous onsets (within 65 ms) into clean playable PracticeSteps
  const steps: PracticeStep[] = [];
  let anchorRh = 60;
  let anchorLh = 48;
  let i = 0;
  while (i < rawTones.length) {
    const group: DetectedTone[] = [rawTones[i]!];
    const t0 = rawTones[i]!.startMs;
    i += 1;
    while (i < rawTones.length && rawTones[i]!.startMs - t0 <= 65) {
      group.push(rawTones[i]!);
      i += 1;
    }
    // One key cannot strike twice at the same onset; a model that split a vibrato into two
    // same-pitch detections would otherwise play (and schedule) the note twice.
    const seenPitches = new Set<number>();
    const strikes = group
      .filter(({ midi }) => {
        if (seenPitches.has(midi)) return false;
        seenPitches.add(midi);
        return true;
      })
      .map(({ midi, startMs, durationMs, velocity }) => ({ midi, startMs, durationMs, velocity }));
    const midis = [...new Set(strikes.map((g) => clampTo61(g.midi)))].sort((a, b) => a - b);
    const assigned = assignFingering(midis, anchorRh, anchorLh);
    anchorRh = assigned.anchorRh;
    anchorLh = assigned.anchorLh;
    const chord = recognizeChord(midis);
    const avgDur = Math.round(group.reduce((acc, g) => acc + g.durationMs, 0) / group.length);
    const maxVel = Math.max(...group.map((g) => g.velocity));
    const step: PracticeStep = {
      index: steps.length,
      actIndex: 0,
      notes: assigned.cues.map((c) => c.midi),
      cues: assigned.cues,
      label: chord ?? assigned.cues.map((c) => c.note).join(" + "),
      startMs: t0,
      durationMs: Math.max(120, Math.min(2400, avgDur)),
      velocity: maxVel,
      strikes,
    };
    if (group.some(t => t.confidence < 0.4)) step.reviewReason = "Weak pitch evidence";
    if (chord) step.chord = chord;
    steps.push(step);
  }

  const key = estimateKey(rawTones);
  const keySignature = key.name;
  const acts = buildActs(steps);

  // Build pitch histogram & dominant chords
  const histMap = new Map<number, number>();
  for (const t of rawTones) histMap.set(t.midi, (histMap.get(t.midi) ?? 0) + 1);
  const pitchHistogram = [...histMap.entries()]
    .map(([midi, count]) => ({ midi, note: noteName(midi), count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const dominantChords = [...new Set(acts.flatMap((a) => a.chords))].slice(0, 8);
  const averageConfidence = rawTones.length
    ? Number((rawTones.reduce((acc, t) => acc + t.confidence, 0) / rawTones.length).toFixed(2))
    : 0;

  // Suggest keyboard starting octave centered on the melody
  const medianMidi = rawTones.length
    ? [...rawTones].sort((a, b) => a.midi - b.midi)[Math.floor(rawTones.length / 2)]!.midi
    : 60;
  const suggestedStartMidi = Math.max(MIDI_MIN, Math.min(MIDI_MAX - 24, Math.floor((medianMidi - 10) / 12) * 12));

  const program: PracticeProgram = {
    id: `song-${Date.now()}`,
    title,
    subtitle: `${keySignature} · ${bpm} BPM · ${acts.length} ${acts.length === 1 ? "Act" : "Acts"} · ${steps.length} steps`,
    source,
    level: "Custom",
    bpm,
    keySignature,
    suggestedStartMidi,
    handTip: `Detected in ${keySignature} at ~${bpm} BPM. Pick any Act below to loop-practice slow, or play through in Wait Mode.`,
    acts,
    steps,
  };

  return {
    program,
    tones: rawTones,
    summary: {
      keySignature,
      keyConfidence: key.confidence,
      ...(key.runnerUp ? { keyAlternative: key.runnerUp.name } : {}),
      bpm,
      durationSec: Number(durationSec.toFixed(1)),
      noteCount: rawTones.length,
      uniquePitches: histMap.size,
      dominantChords,
      pitchHistogram,
      averageConfidence,
    },
  };
}

/**
 * Generates a realistic multi-harmonic sample piano melody PCM buffer (C–E–G–A–G–F–E–D–C + chords)
 * so learners can test the full audio-to-keys DSP transcription in one click without needing an MP3 on hand.
 */
export function synthesizeDemoMelodyPcm(sampleRate = 22050): { pcm: Float32Array; expectedNotes: number[] } {
  const sequence: Array<{ midis: number[]; durSec: number }> = [
    { midis: [60], durSec: 0.42 },
    { midis: [64], durSec: 0.42 },
    { midis: [67], durSec: 0.42 },
    { midis: [69], durSec: 0.42 },
    { midis: [67], durSec: 0.55 },
    { midis: [65], durSec: 0.42 },
    { midis: [64], durSec: 0.42 },
    { midis: [62], durSec: 0.42 },
    { midis: [60], durSec: 0.65 },
    { midis: [60, 64, 67], durSec: 0.7 },
    { midis: [62, 67], durSec: 0.55 },
    { midis: [60, 64, 67], durSec: 0.75 },
  ];
  const gapSec = 0.08;
  const totalSec = sequence.reduce((s, item) => s + item.durSec + gapSec, 0.2);
  const pcm = new Float32Array(Math.ceil(totalSec * sampleRate));
  let cursor = Math.floor(0.08 * sampleRate);

  for (const item of sequence) {
    const len = Math.floor(item.durSec * sampleRate);
    const scale = 0.55 / Math.sqrt(item.midis.length);
    for (let i = 0; i < len && cursor + i < pcm.length; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 3.1) * Math.min(1, (len - i) / (sampleRate * 0.03));
      let sample = 0;
      for (const midi of item.midis) {
        const f = frequencyHz(midi, 440);
        sample +=
          Math.sin(2 * Math.PI * f * t) * 0.68 +
          Math.sin(2 * Math.PI * f * 2 * t) * 0.22 +
          Math.sin(2 * Math.PI * f * 3 * t) * 0.08 +
          Math.sin(2 * Math.PI * f * 4 * t) * 0.04;
      }
      pcm[cursor + i]! += sample * env * scale;
    }
    cursor += len + Math.floor(gapSec * sampleRate);
  }

  return {
    pcm,
    expectedNotes: sequence.flatMap((s) => s.midis),
  };
}
