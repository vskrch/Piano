import { noteFramesToTime, outputToNotesPoly } from "@spotify/basic-pitch";
import { loadGraphModel, setBackend, tensor3d, tidy, type GraphModel, type Tensor3D } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import wasm from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import simd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import threaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";
import { frequencyHz, noteName } from "../music/pitch";
import { makePracticeMap, type DetectedTone, type TranscriptionResult } from "./transcribe";

export const MODEL_PATH = "/models/basic-pitch-1/model.json";
export const MODEL_SAMPLE_RATE = 22050;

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
  const events = frames.length
    ? noteFramesToTime(outputToNotesPoly(frames, onsets, 0.5, 0.3, 7, false, null, null, false))
    : [];
  for (const note of events) {
    const startMs = Math.max(0, Math.round(note.startTimeSeconds * 1000));
    const endMs = Math.min(Math.round(durationSec * 1000), Math.round((note.startTimeSeconds + note.durationSeconds) * 1000));
    if (endMs <= startMs) continue;
    const midi = note.pitchMidi;
    tones.push({
      midi, note: noteName(midi), hz: frequencyHz(midi, 440), startMs, endMs,
      durationMs: endMs - startMs,
      velocity: Math.max(1, Math.min(127, Math.round(note.amplitude * 127))),
      confidence: note.amplitude,
    });
  }
  tones.sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);
  let first = 0;
  const clearTones = tones.filter((tone) => {
    while (tones[first]!.startMs < tone.startMs - 35) first++;
    for (let i = first; i < tones.length && tones[i]!.startMs <= tone.startMs + 35; i++) {
      const lower = tones[i]!;
      // A faint, shorter pitch starting with its lower octave is often a piano overtone.
      if (lower.midi === tone.midi - 12 && tone.confidence < 0.45 && tone.confidence < lower.confidence * 0.56
          && tone.durationMs < lower.durationMs * 0.75) return false;
    }
    return true;
  });
  return makePracticeMap(clearTones, { durationSec, title, source: "audio" });
}
