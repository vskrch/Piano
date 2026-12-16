import { add, conv2d, matMul, maxPool, mul, relu, reshape, sigmoid, tensor1d, tensor2d, tensor4d, tidy, type Tensor1D, type Tensor2D, type Tensor4D } from "@tensorflow/tfjs";
import { tensorOf, type Weights } from "./weights";
import { resample } from "./resample";

export { resample };

/**
 * Sung pitch from the separated vocal: CREPE tiny (Kim et al. 2018, MIT; torchcrepe weights, MIT) on 64 ms frames
 * every 10 ms, decoded with a Viterbi path that keeps the line continuous and models rests.
 */
export const PITCH_RATE = 16_000;
const FRAME = 1024;
const HOP = 160;
export const PITCH_HOP_SEC = HOP / PITCH_RATE;
const BINS = 360;
/** CREPE's bin 0 in cents above 10 Hz. */
const CENTS_BIN0 = 1997.3794084376191;
/** Cents above 10 Hz of A4 (440 Hz). */
const CENTS_A4 = 1200 * Math.log2(44);
/** Frames this far below the loud part of the vocal are breath or bleed; the network never sees them. */
const GATE_DB = -35;
const BATCH = 256;
/** At most 30 s of frames per Viterbi region bounds its memory; a longer voiced stretch continues as the next region. */
export const MAX_REGION_FRAMES = 3000;

interface Layer {
  kernel: Tensor4D;
  bias: Tensor1D;
  scale: Tensor1D;
  shift: Tensor1D;
}

export interface PitchModel {
  readonly layers: readonly Layer[];
  readonly dense: Tensor2D;
  readonly denseBias: Tensor1D;
  dispose(): void;
}

export interface PitchTrack {
  /** Fractional MIDI pitch per 10 ms frame; NaN where no voice was decoded. */
  midi: Float32Array;
  /** Network confidence (0..1) at the decoded pitch. */
  confidence: Float32Array;
  /** Frame level in dB relative to the loud (95th percentile) part of the vocal. */
  levelDb: Float32Array;
}

export function createPitchModel(weights: Weights): PitchModel {
  const vec = (name: string) => tensor1d(tensorOf(weights, name).data);
  const layers: Layer[] = [];
  for (let i = 1; i <= 6; i++) {
    const k = tensorOf(weights, `conv${i}.kernel`);
    layers.push({
      kernel: tensor4d(k.data, k.shape as [number, number, number, number]),
      bias: vec(`conv${i}.bias`),
      scale: vec(`conv${i}.scale`),
      shift: vec(`conv${i}.shift`),
    });
  }
  const d = tensorOf(weights, "dense.kernel");
  const dense = tensor2d(d.data, d.shape as [number, number]);
  const denseBias = vec("dense.bias");
  return {
    layers, dense, denseBias,
    dispose: () => {
      for (const l of layers) for (const t of [l.kernel, l.bias, l.scale, l.shift]) t.dispose();
      dense.dispose();
      denseBias.dispose();
    },
  };
}

/** CREPE activations (n x 360) for n normalized 1024-sample frames. */
export function pitchActivations(model: PitchModel, frames: Float32Array, n: number): Float32Array {
  return tidy(() => {
    let h: Tensor4D = tensor4d(frames.subarray(0, n * FRAME), [n, FRAME, 1, 1]);
    model.layers.forEach((layer, i) => {
      const c = relu(add<Tensor4D>(conv2d(h, layer.kernel, [i === 0 ? 4 : 1, 1], "same"), layer.bias));
      h = maxPool(add<Tensor4D>(mul<Tensor4D>(c, layer.scale), layer.shift), [2, 1], [2, 1], "valid");
    });
    return sigmoid(add(matMul(reshape(h, [n, -1]), model.dense), model.denseBias)).dataSync() as Float32Array;
  });
}

/** Fills `dest` with frame `index` (centred on index * HOP), mean-removed and scaled to unit deviation. */
export function normalizedFrame(audio: Float32Array, index: number, dest: Float32Array): void {
  const start = index * HOP - FRAME / 2;
  let sum = 0;
  for (let i = 0; i < FRAME; i++) {
    const v = audio[start + i] ?? 0;
    dest[i] = v;
    sum += v;
  }
  const m = sum / FRAME;
  let sq = 0;
  for (let i = 0; i < FRAME; i++) {
    dest[i] = dest[i]! - m;
    sq += dest[i]! ** 2;
  }
  const sd = Math.max(1e-10, Math.sqrt(sq / (FRAME - 1)));
  for (let i = 0; i < FRAME; i++) dest[i] = dest[i]! / sd;
}

function frameLevels(audio: Float32Array, frames: number): Float32Array {
  const db = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    const start = t * HOP - FRAME / 2;
    let sq = 0;
    for (let i = Math.max(0, start); i < Math.min(audio.length, start + FRAME); i++) sq += audio[i]! ** 2;
    db[t] = 10 * Math.log10(sq / FRAME + 1e-18);
  }
  const loud = Float32Array.from(db).sort()[Math.floor(frames * 0.95)] ?? 0;
  for (let t = 0; t < frames; t++) db[t] = db[t]! - loud;
  return db;
}

/** Viterbi decode parameters: cost per 20-cent bin of movement, rest probability and the cost of starting or ending a rest. */
const STEP_COST = 0.12;
const REST = Math.log(0.25);
const REST_SWITCH = 3;

/**
 * Best path through `n` frames of activations with an extra "rest" state. Moving k bins costs STEP_COST*k, so a
 * jump of an octave (60 bins) needs strong evidence; the L1 distance transform makes each frame O(bins).
 * Returns the bin per frame, -1 for rest.
 */
export function decodePitchPath(acts: Float32Array, n: number): Int16Array {
  const path = new Int16Array(n).fill(-1);
  if (n === 0) return path;
  let prev = new Float64Array(BINS);
  let next = new Float64Array(BINS);
  const best = new Float64Array(BINS);
  const arg = new Int16Array(BINS);
  const back = new Int16Array(n * BINS);
  const restBack = new Int16Array(n).fill(-1);
  for (let b = 0; b < BINS; b++) prev[b] = Math.log(acts[b]! + 1e-3);
  let rest = REST;
  for (let t = 1; t < n; t++) {
    for (let b = 0; b < BINS; b++) {
      best[b] = prev[b]!;
      arg[b] = b;
    }
    for (let b = 1; b < BINS; b++) {
      if (best[b - 1]! - STEP_COST > best[b]!) {
        best[b] = best[b - 1]! - STEP_COST;
        arg[b] = arg[b - 1]!;
      }
    }
    for (let b = BINS - 2; b >= 0; b--) {
      if (best[b + 1]! - STEP_COST > best[b]!) {
        best[b] = best[b + 1]! - STEP_COST;
        arg[b] = arg[b + 1]!;
      }
    }
    const fromRest = rest - REST_SWITCH;
    let top = 0;
    for (let b = 0; b < BINS; b++) {
      if (prev[b]! > prev[top]!) top = b;
      const viaRest = fromRest > best[b]!;
      back[t * BINS + b] = viaRest ? -1 : arg[b]!;
      next[b] = (viaRest ? fromRest : best[b]!) + Math.log(acts[t * BINS + b]! + 1e-3);
    }
    if (prev[top]! - REST_SWITCH > rest) {
      rest = prev[top]! - REST_SWITCH + REST;
      restBack[t] = top;
    } else {
      rest += REST;
    }
    [prev, next] = [next, prev];
  }
  let state = -1;
  let score = rest;
  for (let b = 0; b < BINS; b++) {
    if (prev[b]! > score) {
      score = prev[b]!;
      state = b;
    }
  }
  for (let t = n - 1; t >= 0; t--) {
    path[t] = state;
    if (t === 0) break;
    state = state < 0 ? restBack[t]! : back[t * BINS + state]!;
  }
  return path;
}

/** A batch of normalised frames the network must turn into activations: `size` rows of 1024 samples. */
interface ActivationRequest {
  frames: Float32Array;
  size: number;
}

/**
 * The tracking itself as a coroutine, so the network behind it can be synchronous (tfjs) or not (ONNX Runtime):
 * it yields a batch of frames, is sent that batch's activations (size x 360), and returns the track.
 */
function* trackSteps(
  vocals: Float32Array,
  sampleRate: number,
  onProgress: (fraction: number) => void,
  batchSize: number,
): Generator<ActivationRequest, PitchTrack, Float32Array> {
  const audio = resample(vocals, sampleRate, PITCH_RATE);
  const frames = 1 + Math.floor(audio.length / HOP);
  const levelDb = frameLevels(audio, frames);
  const midi = new Float32Array(frames).fill(Number.NaN);
  const confidence = new Float32Array(frames);
  const batch = new Float32Array(batchSize * FRAME);
  for (let start = 0; start < frames;) {
    if (levelDb[start]! < GATE_DB) {
      start++;
      continue;
    }
    let end = start;
    while (end < frames && end - start < MAX_REGION_FRAMES && levelDb[end]! >= GATE_DB) end++;
    // One gated region: activations, then its own Viterbi path, so memory follows the longest phrase.
    const n = end - start;
    const acts = new Float32Array(n * BINS);
    for (let b = 0; b < n; b += batchSize) {
      const size = Math.min(batchSize, n - b);
      for (let k = 0; k < size; k++) normalizedFrame(audio, start + b + k, batch.subarray(k * FRAME, (k + 1) * FRAME));
      acts.set(yield { frames: batch, size }, b * BINS);
    }
    const path = decodePitchPath(acts, n);
    for (let k = 0; k < n; k++) {
      const bin = path[k]!;
      if (bin < 0) continue;
      let w = 0;
      let c = 0;
      for (let j = Math.max(0, bin - 4); j <= Math.min(BINS - 1, bin + 4); j++) {
        const a = acts[k * BINS + j]!;
        w += a;
        c += a * j;
      }
      const cents = CENTS_BIN0 + 20 * (w > 0 ? c / w : bin);
      midi[start + k] = 69 + (cents - CENTS_A4) / 100;
      confidence[start + k] = acts[k * BINS + bin]!;
    }
    onProgress(end / frames);
    start = end;
  }
  onProgress(1);
  return { midi, confidence, levelDb };
}

/** Pitch track of a separated vocal at 22.05 kHz (or any rate). */
export function trackPitch(
  model: PitchModel,
  vocals: Float32Array,
  sampleRate: number,
  onProgress: (fraction: number) => void = () => undefined,
): PitchTrack {
  const steps = trackSteps(vocals, sampleRate, onProgress, BATCH);
  let step = steps.next();
  while (!step.done) step = steps.next(pitchActivations(model, step.value.frames, step.value.size));
  return step.value;
}

/**
 * The same track, with the activations from `activations(frames, n)` (n x 360 for n normalised 1024-sample frames):
 * a network that runs asynchronously, such as CREPE full on ONNX Runtime. Gating, region splitting and the Viterbi
 * decode are the code `trackPitch` runs.
 */
export async function trackPitchWith(
  activations: (frames: Float32Array, n: number) => Promise<Float32Array>,
  vocals: Float32Array,
  sampleRate: number,
  onProgress: (fraction: number) => void = () => undefined,
  batchSize = BATCH,
): Promise<PitchTrack> {
  const steps = trackSteps(vocals, sampleRate, onProgress, batchSize);
  let step = steps.next();
  while (!step.done) step = steps.next(await activations(step.value.frames, step.value.size));
  return step.value;
}
