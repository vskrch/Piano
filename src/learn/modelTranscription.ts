import { outputToNotesPoly } from "@spotify/basic-pitch";
import { loadGraphModel, setBackend, tensor3d, tidy, type GraphModel, type Tensor3D } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import wasm from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import simd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import threaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";
import { frequencyHz, noteName } from "../music/pitch";
import { MODEL_SAMPLE_RATE, type AnalysisStage } from "./songAnalysis";
import { leadFromPcm, mixedRecordingLead } from "./leadTrack";
import { melodyFromPitch } from "./melody";
import { createSeparator, separateVocals, type Separator } from "./separate";
import { makePracticeMap, type DetectedTone, type TranscriptionResult } from "./transcribe";
import { createPitchModel, trackPitch, type PitchModel } from "./vocalPitch";
import { fetchWeights } from "./weights";

export { MODEL_SAMPLE_RATE };
export const MODEL_PATH = `${import.meta.env.BASE_URL}models/basic-pitch-1/model.json`;
export const SEPARATOR_PATH = `${import.meta.env.BASE_URL}models/spleeter-vocals-1`;
export const PITCH_PATH = `${import.meta.env.BASE_URL}models/crepe-tiny-1`;

/**
 * Song Lab's models. Basic Pitch finds the instruments' notes; the vocal separator and pitch tracker find the sung
 * tune. Without the vocal pair (offline before they were ever cached) analysis still runs on Basic Pitch alone.
 */
export interface SongModels {
  notes: GraphModel;
  separator: Separator | null;
  pitch: PitchModel | null;
  /** Why the vocal pair is missing (fetch, checksum or parse failure), or null when it loaded or was not asked for. */
  vocalError: string | null;
}

/**
 * The vocal pair, all or nothing. Any failure (download, checksum, parse, construction) frees whatever was built
 * and comes back as `error`, so analysis can continue on Basic Pitch alone and say why.
 */
export async function loadVocalModels(): Promise<{ separator: Separator | null; pitch: PitchModel | null; error: string | null }> {
  let separator: Separator | null = null;
  try {
    const [separatorWeights, pitchWeights] = await Promise.all([fetchWeights(SEPARATOR_PATH), fetchWeights(PITCH_PATH)]);
    separator = createSeparator(separatorWeights);
    return { separator, pitch: createPitchModel(pitchWeights), error: null };
  } catch (error) {
    separator?.dispose();
    return { separator: null, pitch: null, error: (error instanceof Error ? error.message || error.name : String(error)) || "unknown error" };
  }
}

export async function loadSongModels(): Promise<SongModels> {
  setWasmPaths({
    "tfjs-backend-wasm.wasm": wasm,
    "tfjs-backend-wasm-simd.wasm": simd,
    "tfjs-backend-wasm-threaded-simd.wasm": threaded,
  });
  setThreadsCount(1);
  if (!await setBackend("wasm")) throw new Error("WebAssembly inference is unavailable");
  const [notes, vocal] = await Promise.all([loadGraphModel(MODEL_PATH), loadVocalModels()]);
  return { notes, separator: vocal.separator, pitch: vocal.pitch, vocalError: vocal.error };
}

export function disposeSongModels(models: SongModels): void {
  models.notes.dispose();
  models.separator?.dispose();
  models.pitch?.dispose();
}

/** Every note Basic Pitch hears in `pcm` (22.05 kHz), cleaned of split notes and overtone ghosts. */
export function instrumentNotes(pcm: Float32Array, model: GraphModel, onProgress: (fraction: number) => void): DetectedTone[] {
  const frames: number[][] = [];
  const onsets: number[][] = [];
  // Basic Pitch uses 256-sample frames and 15 context frames on either side.
  const context = 15;
  const hop = 256;
  const windowSize = MODEL_SAMPLE_RATE * 2 - hop;
  const stride = windowSize - 2 * context * hop;
  const frameTimes: number[] = [];
  const segment = new Float32Array(windowSize);
  const durationSec = pcm.length / MODEL_SAMPLE_RATE;
  const tones: DetectedTone[] = [];
  // Keep a minute of predictions plus release context. Each attack belongs to one batch.
  const batchFrames = Math.ceil(60 * MODEL_SAMPLE_RATE / hop);
  const tailFrames = Math.ceil(12 * MODEL_SAMPLE_RATE / hop);
  let firstBatch = true;
  for (let offset = 0; offset < pcm.length; offset += stride) {
    onProgress(Math.min(0.99, offset / pcm.length));
    const start = offset - context * hop;
    segment.fill(0);
    segment.set(pcm.subarray(Math.max(0, start), start + windowSize), Math.max(0, -start));
    const [f, o] = tidy(() => {
      const input = tensor3d(segment, [1, windowSize, 1], "float32");
      const [notes, attacks] = model.execute(input, ["Identity_1", "Identity_2"]) as [Tensor3D, Tensor3D];
      const count = Math.min(notes.shape[1] - 2 * context, Math.ceil((pcm.length - offset) / hop));
      if (count <= 0) throw new Error("Empty prediction window");
      return [
        notes.slice([0, context, 0], [1, count, -1]).arraySync()[0]!,
        attacks.slice([0, context, 0], [1, count, -1]).arraySync()[0]!,
      ];
    });
    frames.push(...f);
    onsets.push(...o);

    // Anchor each window to its PCM position. The stride is not an integer number of hops.
    for (let i = 0; i < f.length; i++) frameTimes.push(Math.round((offset + i * hop) * 1000 / MODEL_SAMPLE_RATE));
    const last = offset + stride >= pcm.length;
    if (!last && frames.length < batchFrames + tailFrames) continue;
    const end = last ? frames.length : batchFrames;
    const predictions = outputToNotesPoly(frames, onsets, 0.5, 0.3, 7, false, null, null, false);
    for (const note of predictions) {
      const startFrame = note.startFrame;
      if (startFrame >= end || (!firstBatch && startFrame < 2)) continue;
      const startMs = frameTimes[startFrame]!;
      const endMs = frameTimes[startFrame + note.durationFrames] ?? Math.round(durationSec * 1000);
      if (endMs <= startMs) continue;
      const midi = note.pitchMidi;
      let onset = 0;
      for (let i = startFrame - 1; i <= startFrame + 1; i++) onset = Math.max(onset, onsets[i]?.[midi - 21] ?? 0);
      tones.push({
        midi, note: noteName(midi), hz: frequencyHz(midi, 440), startMs, endMs,
        durationMs: endMs - startMs,
        velocity: Math.max(1, Math.min(127, Math.round(note.amplitude * 127))),
        confidence: note.amplitude, onset,
      });
    }
    if (last) break;
    // Retain the preceding frames for local onset peak detection at the boundary.
    frames.splice(0, end - 2);
    onsets.splice(0, end - 2);
    frameTimes.splice(0, end - 2);
    firstBatch = false;
  }
  onProgress(1);
  return cleanTones(tones);
}

/** A sung line covers a real share of the song; separation bleed from instruments does not. */
const MIN_SUNG_SHARE = 0.12;
const MIN_SUNG_NOTES = 8;
/** Inside the sung notes the separated voice carries real energy (above -13 dB of the mix), not bleed. */
const MIN_VOICE_ENERGY = 0.05;

export function isSungLine(notes: readonly DetectedTone[], vocals: Float32Array, mix: Float32Array, sampleRate: number): boolean {
  if (notes.length < MIN_SUNG_NOTES) return false;
  const sungMs = notes.reduce((sum, n) => sum + n.durationMs, 0);
  if (sungMs < MIN_SUNG_SHARE * (mix.length / sampleRate) * 1000) return false;
  let voice = 0;
  let total = 0;
  for (const n of notes) {
    const end = Math.min(mix.length, Math.round((n.endMs / 1000) * sampleRate));
    for (let i = Math.max(0, Math.round((n.startMs / 1000) * sampleRate)); i < end; i++) {
      voice += vocals[i]! ** 2;
      total += mix[i]! ** 2;
    }
  }
  return total > 0 && voice / total >= MIN_VOICE_ENERGY;
}

/** Share of the work each stage takes, measured on full songs: separation, the sung line, then instrument notes. */
const STAGE_WEIGHTS: Record<AnalysisStage, [number, number]> = { voice: [0, 0.12], melody: [0.12, 0.6], notes: [0.6, 1] };
/** Without the vocal stages the instrument notes are the whole job. */
const NOTES_ONLY_WEIGHTS: [number, number] = [0, 1];

/**
 * Song analysis on 22.05 kHz mono PCM. With the vocal models, the tune comes from the separated voice and the
 * instruments' notes (chords, bass, full arrangement) from the accompaniment without it; an instrumental
 * recording keeps every note for its melody.
 */
export function transcribeWithModel(
  pcm: Float32Array,
  title: string,
  models: SongModels,
  onProgress: (fraction: number, stage: AnalysisStage) => void,
): TranscriptionResult {
  const vocal = !!(models.separator && models.pitch);
  const report = (stage: AnalysisStage) => (value: number) => {
    const [a, b] = vocal ? STAGE_WEIGHTS[stage] : NOTES_ONLY_WEIGHTS;
    onProgress(a + (b - a) * value, stage);
  };
  const durationSec = pcm.length / MODEL_SAMPLE_RATE;
  let sung: { notes: DetectedTone[]; tuningCents: number } | null = null;
  let accompaniment = pcm;
  if (models.separator && models.pitch) {
    const vocals = separateVocals(models.separator, pcm, report("voice"));
    const melody = melodyFromPitch(trackPitch(models.pitch, vocals, MODEL_SAMPLE_RATE, report("melody")));
    if (isSungLine(melody.notes, vocals, pcm, MODEL_SAMPLE_RATE)) {
      sung = melody;
      accompaniment = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) accompaniment[i] = pcm[i]! - vocals[i]!;
    }
  }
  const instruments = instrumentNotes(accompaniment, models.notes, report("notes"));
  if (sung) {
    const result = makePracticeMap([...instruments, ...sung.notes], { durationSec, title, source: "audio" });
    return { ...result, lead: sung.notes, summary: { ...result.summary, melodySource: "voice", tuningCents: sung.tuningCents } };
  }
  const result = makePracticeMap(instruments, { durationSec, title, source: "audio" });
  const missing = !vocal && models.vocalError !== null ? { vocalModelError: models.vocalError } : {};
  // No separated voice: a lead-register pitch line stands in only when the note skyline leaps off the tune.
  const lead = leadFromPcm(pcm, MODEL_SAMPLE_RATE);
  return mixedRecordingLead(instruments, lead)
    ? { ...result, lead, summary: { ...result.summary, ...missing, melodySource: "mix" } }
    : { ...result, summary: { ...result.summary, ...missing, melodySource: "notes" } };
}

/** Onsets this close together are one strike (a chord), whatever model frame each note landed in. */
const CHORD_ONSET_MS = 30;
/** Same-pitch notes closer than this are touching (one held note split by the model, or a glide into it). */
const TOUCH_MS = 30;
/** Model attack evidence of a real (re)strike; vibrato or glide splits score far lower (~0.5-0.7). */
const REAL_ATTACK = 0.85;

/**
 * Joins same-pitch fragments of one held note (sung vibrato makes the model split notes; the later fragment has
 * no real attack) and drops faint, attack-less glide ghosts that run straight into a struck note of that pitch.
 */
function joinFragments(input: DetectedTone[]): DetectedTone[] {
  const byPitch = [...input].sort((a, b) => a.midi - b.midi || a.startMs - b.startMs);
  const kept: DetectedTone[] = [];
  for (let i = 0; i < byPitch.length; i++) {
    const t = byPitch[i]!;
    const next = byPitch[i + 1];
    const touchesNext = next && next.midi === t.midi && next.startMs - (t.startMs + t.durationMs) <= TOUCH_MS;
    if (touchesNext && t.confidence < 0.3 && (t.onset ?? 1) < 0.6 && (next.onset ?? 1) >= REAL_ATTACK) continue;
    const prev = kept.at(-1);
    if (prev && prev.midi === t.midi && t.startMs - (prev.startMs + prev.durationMs) <= TOUCH_MS && (t.onset ?? 1) < REAL_ATTACK) {
      prev.durationMs = Math.max(prev.durationMs, t.startMs + t.durationMs - prev.startMs);
      prev.endMs = prev.startMs + prev.durationMs;
      prev.confidence = Math.max(prev.confidence, t.confidence);
      continue;
    }
    kept.push(t);
  }
  return kept;
}

/**
 * Joins split notes, snaps chord notes to their shared onset, orders by time then pitch, and drops piano overtone
 * ghosts: a faint, faster-decaying pitch an octave above a note that starts with it. Played octaves keep more
 * level and length.
 */
export function cleanTones(input: readonly DetectedTone[]): DetectedTone[] {
  const tones = joinFragments(input.map((t) => ({ ...t }))).sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  let clusterStart = Number.NEGATIVE_INFINITY;
  for (const tone of tones) {
    if (tone.startMs - clusterStart > CHORD_ONSET_MS) clusterStart = tone.startMs;
    else {
      tone.durationMs += tone.startMs - clusterStart;
      tone.startMs = clusterStart;
    }
  }
  tones.sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  let first = 0;
  return tones.filter((tone) => {
    while (tones[first]!.startMs < tone.startMs - 35) first++;
    for (let i = first; i < tones.length && tones[i]!.startMs <= tone.startMs + 35; i++) {
      const lower = tones[i]!;
      if (lower.midi === tone.midi - 12 && tone.confidence < 0.45 && tone.confidence < lower.confidence * 0.56
          && tone.durationMs < lower.durationMs * 0.78) return false;
    }
    return true;
  });
}
