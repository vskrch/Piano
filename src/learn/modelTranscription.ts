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
import { estimateSa, estimateSaFromAudio } from "./sa";
import { makePracticeMap, withLeadKey, type DetectedTone, type TranscriptionResult } from "./transcribe";
import { resample } from "./resample";
import { loadStudioRuntime } from "./studioPack";
import { crepeFullActivations, reasonOf, separateVocalsStudio, StudioNeedsWebGpu, STUDIO_SAMPLE_RATE } from "./studioSeparate";
import { createPitchModel, trackPitch, trackPitchWith, type PitchModel, type PitchTrack } from "./vocalPitch";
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

/** Recover only sparse, independently corroborated melodies inside a bounded vocal break. */
export function recoverInstrumentHooks(
  voice: readonly DetectedTone[], instruments: readonly DetectedTone[], pcm: Float32Array, sampleRate: number,
  track: typeof leadFromPcm = leadFromPcm,
): DetectedTone[] {
  const sorted = [...instruments].sort((a, b) => a.startMs - b.startMs);
  const result: DetectedTone[] = [];
  let cursor = 0;
  for (let i = 0; i < voice.length; i++) {
    const note = voice[i]!;
    result.push(note);
    const next = voice[i + 1];
    if (!next) break;
    while (cursor < sorted.length && sorted[cursor]!.startMs < note.endMs) cursor++;
    const gap: DetectedTone[] = [];
    while (cursor < sorted.length && sorted[cursor]!.startMs < next.startMs) {
      const n = sorted[cursor++]!;
      if (n.midi >= 55 && n.midi <= 79 && n.confidence >= 0.5) gap.push(n);
    }
    if (next.startMs - note.endMs < 1000 || next.startMs - note.endMs > 10000 || gap.length < 3 || gap.length > 64 ||
        new Set(gap.map(n => n.midi)).size < 2 || gap.some((n, k) => n.durationMs < 120 || n.durationMs > 1200 ||
          n.endMs > next.startMs || (k > 0 && (n.startMs < gap[k - 1]!.endMs || n.startMs - gap[k - 1]!.endMs > 500)))) continue;
    const start = Math.max(0, Math.round(note.endMs * sampleRate / 1000));
    const end = Math.min(pcm.length, Math.round(next.startMs * sampleRate / 1000));
    const tracked = track(pcm.subarray(start, end), sampleRate);
    if (gap.every(n => tracked.some(t => t.midi === n.midi && Math.abs(t.startMs + note.endMs - n.startMs) <= 150 &&
      Math.min(t.endMs + note.endMs, n.endMs) - Math.max(t.startMs + note.endMs, n.startMs) >= n.durationMs * 0.5))) {
      result.push(...gap.map(n => ({ ...n, inferredLead: true as const })));
    }
  }
  return result;
}

/** Fill bounded gaps only when the instrument track repeatedly doubles the detected vocal line. */
export function recoverVoiceGaps(voice: readonly DetectedTone[], instruments: readonly DetectedTone[]): DetectedTone[] {
  const sorted = instruments.every((n, i) => i === 0 || instruments[i - 1]!.startMs <= n.startMs)
    ? instruments : [...instruments].sort((a, b) => a.startMs - b.startMs);
  const byPitch = new Map<number, DetectedTone[]>();
  for (const note of sorted) {
    if (note.confidence < 0.5) continue;
    const list = byPitch.get(note.midi) ?? [];
    list.push(note);
    byPitch.set(note.midi, list);
  }
  const reliable = voice.filter(n => n.durationMs >= 150 && n.confidence >= 0.65);
  const positions = new Map<number, number>();
  const agreed = new Set<number>();
  let matches = 0;
  for (const note of reliable) {
    const list = byPitch.get(note.midi) ?? [];
    let i = positions.get(note.midi) ?? 0;
    let found = false;
    while (i < list.length && list[i]!.startMs <= note.startMs + 80) {
      const candidate = list[i++]!;
      if (candidate.startMs >= note.startMs - 300 && candidate.endMs >= note.startMs + note.durationMs * 0.5) found = true;
    }
    positions.set(note.midi, i);
    if (found) { matches++; agreed.add(note.midi); }
  }
  if (matches < 4 || agreed.size < 2 || matches < reliable.length * 0.2) return [...voice];
  const pitches = new Set(reliable.map(n => n.midi));
  const result: DetectedTone[] = [];
  let i = 0;
  for (let j = 0; j < voice.length; j++) {
    const note = voice[j]!;
    result.push(note);
    const next = voice[j + 1];
    if (!next) break;
    while (i < sorted.length && sorted[i]!.startMs < note.endMs) i++;
    const candidates: DetectedTone[] = [];
    while (i < sorted.length && sorted[i]!.startMs < next.startMs - 100) {
      const n = sorted[i++]!;
      if (pitches.has(n.midi) && n.confidence >= 0.5 && n.durationMs >= 150) candidates.push(n);
    }
    if (next.startMs - note.endMs <= 2500 && candidates.length &&
        (candidates.length > 1 || next.startMs - note.endMs <= 1000) &&
        candidates[0]!.midi !== note.midi && candidates.at(-1)!.midi !== next.midi &&
        candidates.at(-1)!.endMs <= next.startMs &&
        candidates.every((n, k) => k === 0 || (n.midi !== candidates[k - 1]!.midi && n.startMs >= candidates[k - 1]!.endMs && n.startMs - candidates[k - 1]!.endMs <= 200))) {
      result.push(...candidates.map(n => ({ ...n, inferredLead: true as const })));
    }
  }
  return result;
}

/** Recover a late vocal attack only when a strong same-pitch instrument overlaps the sung note. */
export function recoverVoiceOnsets(voice: readonly DetectedTone[], instruments: readonly DetectedTone[]): DetectedTone[] {
  const byPitch = new Map<number, DetectedTone[]>();
  for (const tone of [...instruments].sort((a, b) => a.startMs - b.startMs)) {
    const notes = byPitch.get(tone.midi) ?? [];
    notes.push(tone);
    byPitch.set(tone.midi, notes);
  }
  const positions = new Map<number, number>();
  let previousEnd = 0;
  return voice.map(note => {
    const candidates = byPitch.get(note.midi) ?? [];
    let i = positions.get(note.midi) ?? 0;
    let start = note.startMs;
    while (i < candidates.length && candidates[i]!.startMs < note.startMs - 40) {
      const candidate = candidates[i++]!;
      if (candidate.startMs >= Math.max(previousEnd, note.startMs - 300) && candidate.confidence >= 0.5 &&
          candidate.endMs >= note.startMs + note.durationMs * 0.5) start = Math.min(start, candidate.startMs);
    }
    positions.set(note.midi, i);
    previousEnd = note.endMs;
    return start === note.startMs ? note : { ...note, startMs: start, durationMs: note.endMs - start };
  });
}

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
/** With Studio vocals the separation is most of the job (about 0.4 s of GPU time per ~6 s of song), and runs before this file's stages. */
export const STUDIO_STAGE_WEIGHTS: Record<AnalysisStage, [number, number]> = { voice: [0, 0.6], melody: [0.6, 0.8], notes: [0.8, 1] };
/** Frames per CREPE full batch on the GPU. */
export const STUDIO_PITCH_BATCH = 256;

/** Vocals separated by the Studio pack (WebGPU), at the 22.05 kHz of the rest of the analysis. */
export interface StudioVocals {
  vocals: Float32Array;
  engine: "webgpu";
  /** The sung pitch tracked with CREPE full on the GPU; absent when the standard tracker must do it. */
  track?: PitchTrack;
}

/** The one line shown when Studio could not run, and the standard separator took the whole song. */
const stopNote = (error: unknown) =>
  error instanceof StudioNeedsWebGpu
    ? `Studio needs WebGPU${error.message ? ` (${error.message})` : ""}; used the standard separator.`
    : `Studio stopped (${reasonOf(error)}); used the standard separator.`;

/**
 * The wide stereo channels `studioVocals` takes. It empties the holder once the separation is done: a paused async
 * function keeps its parameters reachable, so handing the arrays over directly would hold both channels (the
 * biggest buffers of the job) through the whole CREPE pass.
 */
export interface StudioAudio {
  left?: Float32Array | undefined;
  right?: Float32Array | undefined;
}

/** The 44.1 kHz vocals at the 22.05 kHz of the analysis, fitted to `length` samples. */
function fitVocals(wide: Float32Array, length: number): Float32Array {
  const vocals = new Float32Array(length);
  vocals.set(resample(wide, STUDIO_SAMPLE_RATE, MODEL_SAMPLE_RATE).subarray(0, length));
  return vocals;
}

/**
 * Studio separation of 44.1 kHz stereo audio (a mono file passes the same array twice), then the sung pitch with
 * CREPE full on the same GPU, never throwing. Any failure of the separation (download, integrity, no WebGPU, a lost
 * device, memory, bad output) comes back as `studio: null` and a one-line note, and the standard separator takes the
 * whole song. A CREPE full failure keeps the Studio vocals and falls back to the standard pitch tracker. `length` is
 * the 22.05 kHz clip's length, which the vocals are fitted to. Only the 22.05 kHz vocals outlive the separation:
 * `audio` is emptied, and the 44.1 kHz vocals are never held in a local.
 */
export async function studioVocals(
  audio: StudioAudio,
  length: number,
  report: (fraction: number, stage: "load" | "voice" | "melody") => void,
  options: { load?: typeof loadStudioRuntime; separate?: typeof separateVocalsStudio; pitch?: typeof crepeFullActivations } = {},
): Promise<{ studio: StudioVocals | null; note?: string }> {
  let runtime: Awaited<ReturnType<typeof loadStudioRuntime>>;
  let vocals: Float32Array;
  try {
    runtime = await (options.load ?? loadStudioRuntime)((value) => report(value, "load"));
    if (!audio.left || !audio.right) throw new Error("there is no audio to separate");
    vocals = fitVocals(await (options.separate ?? separateVocalsStudio)(runtime, audio.left, audio.right, (value) => report(value, "voice")), length);
  } catch (error) {
    return { studio: null, note: stopNote(error) };
  } finally {
    audio.left = audio.right = undefined;
  }
  const notes = [...runtime.status.notes];
  let track: PitchTrack | undefined;
  if (runtime.pitchModel) {
    // The Demucs session is released by now: the two models never share the GPU.
    try {
      const crepe = await (options.pitch ?? crepeFullActivations)(runtime);
      try {
        track = await trackPitchWith(crepe.activations, vocals, MODEL_SAMPLE_RATE, (value) => report(value, "melody"), STUDIO_PITCH_BATCH);
      } finally {
        await crepe.release();
      }
    } catch (error) {
      notes.push(`CREPE full stopped (${reasonOf(error)}), so the standard pitch tracker was used`);
    }
  }
  return { studio: { vocals, engine: "webgpu", ...(track ? { track } : {}) }, ...(notes.length ? { note: notes.join("; ") } : {}) };
}

const separationOf = (studio?: StudioVocals) =>
  studio ? { separation: `studio-${studio.engine}` as const, pitchModel: studio.track ? ("crepe-full" as const) : ("crepe-tiny" as const) } : {};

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
  studio?: StudioVocals,
): TranscriptionResult {
  const vocal = !!(models.pitch && (studio || models.separator));
  // Studio vocals count only where the pitch tracker is there to use them.
  const used = vocal ? studio : undefined;
  const report = (stage: AnalysisStage) => (value: number) => {
    const [a, b] = vocal ? (studio ? STUDIO_STAGE_WEIGHTS : STAGE_WEIGHTS)[stage] : NOTES_ONLY_WEIGHTS;
    onProgress(a + (b - a) * value, stage);
  };
  const durationSec = pcm.length / MODEL_SAMPLE_RATE;
  let sung: { notes: DetectedTone[]; expressiveNotes?: DetectedTone[]; tuningCents: number } | null = null;
  let accompaniment = pcm;
  if (vocal && models.pitch) {
    const vocals = studio ? studio.vocals : separateVocals(models.separator!, pcm, report("voice"));
    const melody = melodyFromPitch(studio?.track ?? trackPitch(models.pitch, vocals, MODEL_SAMPLE_RATE, report("melody")), true);
    if (isSungLine(melody.notes, vocals, pcm, MODEL_SAMPLE_RATE)) {
      // The Studio pack's pitch evidence flags notes by pitchOffset and offFraction (see arrange.ts), so its notes say so.
      const tagStudio = (n: DetectedTone): DetectedTone => (n.source === "voice" ? { ...n, separation: "studio" } : n);
      sung = studio
        ? { ...melody, notes: melody.notes.map(tagStudio), ...(melody.expressiveNotes ? { expressiveNotes: melody.expressiveNotes.map(tagStudio) } : {}) }
        : melody;
      accompaniment = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) accompaniment[i] = pcm[i]! - vocals[i]!;
    }
  }
  const instruments = instrumentNotes(accompaniment, models.notes, report("notes"));
  if (sung) {
    const lead = recoverVoiceOnsets(sung.notes, instruments);
    const saPitchClass = estimateSa(instruments, lead) ?? estimateSaFromAudio(pcm, MODEL_SAMPLE_RATE, lead, sung.tuningCents);
    const result = makePracticeMap([...lead, ...instruments], { durationSec, title, source: "audio" });
    const filled = recoverVoiceGaps(lead, instruments);
    const cached = new Map<string, DetectedTone[]>();
    const track = (slice: Float32Array, rate: number) => {
      const key = `${slice.byteOffset}:${slice.length}`;
      let notes = cached.get(key);
      if (!notes) { notes = leadFromPcm(slice, rate); cached.set(key, notes); }
      return notes;
    };
    const expressive = recoverVoiceGaps(recoverVoiceOnsets(sung.expressiveNotes ?? sung.notes, instruments), instruments);
    const tune = recoverInstrumentHooks(filled, instruments, pcm, MODEL_SAMPLE_RATE, track);
    return withLeadKey({ ...result, lead: tune,
      expressiveLead: recoverInstrumentHooks(expressive, instruments, pcm, MODEL_SAMPLE_RATE, track),
      summary: { ...result.summary, ...separationOf(used), melodySource: "voice", tuningCents: sung.tuningCents, ...(saPitchClass !== undefined ? { saPitchClass } : {}) } }, tune);
  }
  const result = makePracticeMap(instruments, { durationSec, title, source: "audio" });
  const missing = !vocal && models.vocalError !== null ? { vocalModelError: models.vocalError } : {};
  // No separated voice: a lead-register pitch line stands in only when the note skyline leaps off the tune.
  const lead = leadFromPcm(pcm, MODEL_SAMPLE_RATE);
  return mixedRecordingLead(instruments, lead)
    ? withLeadKey({ ...result, lead, summary: { ...result.summary, ...separationOf(used), ...missing, melodySource: "mix" } }, lead)
    : { ...result, summary: { ...result.summary, ...separationOf(used), ...missing, melodySource: "notes" } };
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
