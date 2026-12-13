import { noteFramesToTime, outputToNotesPoly } from "@spotify/basic-pitch";
import { loadGraphModel, setBackend, tensor3d, tidy, type GraphModel, type Tensor3D } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import wasm from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import simd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import threaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";
import { frequencyHz, noteName } from "../music/pitch";
import { MODEL_SAMPLE_RATE } from "./songAnalysis";
import { makePracticeMap, type DetectedTone, type TranscriptionResult } from "./transcribe";

export { MODEL_SAMPLE_RATE };
export const MODEL_PATH = `${import.meta.env.BASE_URL}models/basic-pitch-1/model.json`;

export async function loadTranscriptionModel(): Promise<GraphModel> {
  setWasmPaths({
    "tfjs-backend-wasm.wasm": wasm,
    "tfjs-backend-wasm-simd.wasm": simd,
    "tfjs-backend-wasm-threaded-simd.wasm": threaded,
  });
  setThreadsCount(1);
  if (!await setBackend("wasm")) throw new Error("WebAssembly inference is unavailable");
  return loadGraphModel(MODEL_PATH);
}

export function transcribeWithModel(
  pcm: Float32Array,
  title: string,
  model: GraphModel,
  onProgress: (progress: number) => void,
): TranscriptionResult {
  const frames: number[][] = [];
  const onsets: number[][] = [];
  // Basic Pitch uses 256-sample frames and 15 context frames on either side.
  const context = 15;
  const hop = 256;
  const windowSize = MODEL_SAMPLE_RATE * 2 - hop;
  const stride = windowSize - 2 * context * hop;
  const frameLimit = Math.floor(pcm.length * Math.floor(MODEL_SAMPLE_RATE / hop) / MODEL_SAMPLE_RATE);
  const segment = new Float32Array(windowSize);
  for (let offset = 0; frames.length < frameLimit; offset += stride) {
    onProgress(Math.min(0.99, offset / pcm.length));
    const start = offset - context * hop;
    segment.fill(0);
    segment.set(pcm.subarray(Math.max(0, start), start + windowSize), Math.max(0, -start));
    const [f, o] = tidy(() => {
      const input = tensor3d(segment, [1, windowSize, 1], "float32");
      const [notes, attacks] = model.execute(input, ["Identity_1", "Identity_2"]) as [Tensor3D, Tensor3D];
      const count = Math.min(notes.shape[1] - 2 * context, frameLimit - frames.length);
      return [
        notes.slice([0, context, 0], [1, count, -1]).arraySync()[0]!,
        attacks.slice([0, context, 0], [1, count, -1]).arraySync()[0]!,
      ];
    });
    frames.push(...f);
    onsets.push(...o);
  }
  onProgress(1);
  const durationSec = pcm.length / MODEL_SAMPLE_RATE;
  const tones: DetectedTone[] = [];
  const noteFrames = frames.length ? outputToNotesPoly(frames, onsets, 0.5, 0.3, 7, false, null, null, false) : [];
  const events = noteFramesToTime(noteFrames);
  events.forEach((note, n) => {
    const startMs = Math.max(0, Math.round(note.startTimeSeconds * 1000));
    const endMs = Math.min(Math.round(durationSec * 1000), Math.round((note.startTimeSeconds + note.durationSeconds) * 1000));
    if (endMs <= startMs) return;
    const midi = note.pitchMidi;
    // Strength of the model's attack evidence where the note starts (Basic Pitch key 0 is MIDI 21).
    const startFrame = noteFrames[n]!.startFrame;
    let onset = 0;
    for (let f = Math.max(0, startFrame - 1); f <= Math.min(onsets.length - 1, startFrame + 1); f++) onset = Math.max(onset, onsets[f]![midi - 21] ?? 0);
    tones.push({
      midi, note: noteName(midi), hz: frequencyHz(midi, 440), startMs, endMs,
      durationMs: endMs - startMs,
      velocity: Math.max(1, Math.min(127, Math.round(note.amplitude * 127))),
      confidence: note.amplitude,
      onset,
    });
  });
  return makePracticeMap(cleanTones(tones), { durationSec, title, source: "audio" });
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
