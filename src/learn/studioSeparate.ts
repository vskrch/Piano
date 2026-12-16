import { fftRadix2 } from "./transcribe";

/**
 * Studio separation: the Demucs v4 (htdemucs_ft) vocals specialist, exported to ONNX without its STFT and iSTFT
 * (tools/export_song_models.py). This file ports the rest of `demucs.apply.apply_model` for one source: the STFT
 * and iSTFT of `HTDemucs._spec` / `_ispec`, the 7.8 s segments with triangular blending, and the ONNX calls.
 * The model runs on onnxruntime-web's WebGPU engine in the browser and on onnxruntime-node's CPU in tests. There is
 * no WASM engine: a single-threaded WASM run needs about 3.4 GB for one segment and 19 minutes for a 10-minute
 * song, which a tablet cannot survive, so a GPU that fails sends the whole song to the standard separator.
 */

export const STUDIO_SAMPLE_RATE = 44_100;
/** Training length of the model: int(39/5 s x 44.1 kHz). Every segment is padded to it. */
export const STUDIO_SEGMENT = 343_980;
const OVERLAP = 0.25;
export const STUDIO_STRIDE = Math.floor((1 - OVERLAP) * STUDIO_SEGMENT);
const NFFT = 4096;
const HOP = 1024;
const BINS = NFFT / 2;
/** `_spec` pads by 1/4 of the kernel on each side, and its STFT adds two frames either side that it then trims. */
const SPEC_PAD = (HOP / 2) * 3;
const EDGE_FRAMES = 2;

const hann = new Float32Array(NFFT);
const hannSquared = new Float32Array(NFFT);
for (let i = 0; i < NFFT; i++) {
  hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT);
  hannSquared[i] = hann[i]! * hann[i]!;
}

/** Torch's `reflect` padding, for one reflection (the pad is always shorter than the signal). */
const reflect = (i: number, length: number) => (i < 0 ? -i : i >= length ? 2 * (length - 1) - i : i);

/** A spectrogram as two planes laid out [bin][frame], the real and imaginary parts. */
export interface Spectrogram {
  re: Float32Array;
  im: Float32Array;
  frames: number;
}

/**
 * `HTDemucs._spec` for one channel: reflect-pad, Hann STFT (n_fft 4096, hop 1024, centred, scaled by n_fft^-1/2),
 * drop the Nyquist bin and the two edge frames each side. A signal of n samples gives ceil(n / 1024) frames.
 */
export function studioStft(x: Float32Array): Spectrogram {
  const frames = Math.ceil(x.length / HOP);
  const padded = new Float32Array(frames * HOP + 2 * SPEC_PAD);
  for (let i = 0; i < padded.length; i++) padded[i] = x[reflect(i - SPEC_PAD, x.length)]!;
  const re = new Float32Array(BINS * frames);
  const im = new Float32Array(BINS * frames);
  const fr = new Float32Array(NFFT);
  const fi = new Float32Array(NFFT);
  const scale = 1 / Math.sqrt(NFFT);
  for (let t = 0; t < frames; t++) {
    // Frame t of the trimmed result is frame t + 2 of the centred STFT, which starts at t * HOP in `padded`.
    for (let i = 0; i < NFFT; i++) fr[i] = padded[t * HOP + i]! * hann[i]!;
    fi.fill(0);
    fftRadix2(fr, fi);
    for (let k = 0; k < BINS; k++) {
      re[k * frames + t] = fr[k]! * scale;
      im[k * frames + t] = fi[k]! * scale;
    }
  }
  return { re, im, frames };
}

/**
 * `HTDemucs._ispec` for one channel: zero Nyquist bin and edge frames, inverse STFT with the window-envelope
 * division of `torch.istft`, then trim to `length` samples.
 */
export function studioIstft({ re, im, frames }: Spectrogram, length: number): Float32Array {
  const total = frames + 2 * EDGE_FRAMES;
  const span = (total - 1) * HOP + NFFT;
  const signal = new Float32Array(span);
  const envelope = new Float32Array(span);
  const fr = new Float32Array(NFFT);
  const fi = new Float32Array(NFFT);
  for (let f = 0; f < total; f++) {
    for (let i = 0; i < NFFT; i++) envelope[f * HOP + i]! += hannSquared[i]!;
  }
  for (let t = 0; t < frames; t++) {
    fr.fill(0);
    fi.fill(0);
    for (let k = 0; k < BINS; k++) {
      fr[k] = re[k * frames + t]!;
      fi[k] = k === 0 ? 0 : im[k * frames + t]!; // a real signal's DC bin has no imaginary part
      if (k > 0) {
        fr[NFFT - k] = fr[k]!;
        fi[NFFT - k] = -fi[k]!;
      }
    }
    // For a Hermitian spectrum, fft(X)[(N - n) mod N] = N x[n]; times sqrt(N) for the normalised transform.
    fftRadix2(fr, fi);
    const base = (t + EDGE_FRAMES) * HOP;
    const gain = 1 / Math.sqrt(NFFT);
    for (let n = 0; n < NFFT; n++) signal[base + n]! += fr[(NFFT - n) & (NFFT - 1)]! * gain * hann[n]!;
  }
  const out = new Float32Array(length);
  const start = NFFT / 2 + SPEC_PAD;
  for (let i = 0; i < length; i++) out[i] = signal[start + i]! / envelope[start + i]!;
  return out;
}

/** Where each segment of an n-sample clip starts, and how it is cut from and padded back to the training length. */
export interface SegmentPlan {
  /** Output position of the segment's first sample. */
  offset: number;
  /** Samples of the clip this segment contributes. */
  length: number;
  /** Padding the segment gets to reach the training length: half goes in front. */
  delta: number;
  /** The clip range the model sees, and the zeros before and after it. */
  from: number;
  to: number;
  zerosBefore: number;
  zerosAfter: number;
}

export function planSegments(n: number): SegmentPlan[] {
  const plan: SegmentPlan[] = [];
  for (let offset = 0; offset < n; offset += STUDIO_STRIDE) {
    const length = Math.min(STUDIO_SEGMENT, n - offset);
    const delta = STUDIO_SEGMENT - length;
    const start = offset - (delta >> 1);
    const from = Math.max(0, start);
    const to = Math.min(n, start + STUDIO_SEGMENT);
    plan.push({ offset, length, delta, from, to, zerosBefore: from - start, zerosAfter: start + STUDIO_SEGMENT - to });
  }
  return plan;
}

/** Triangular blend weight: a ramp up and down, scaled to peak at 1. The first `length` entries weigh a short segment. */
export function segmentWeights(): Float32Array {
  const half = STUDIO_SEGMENT >> 1;
  const weights = new Float32Array(STUDIO_SEGMENT);
  for (let i = 0; i < STUDIO_SEGMENT; i++) weights[i] = Math.fround((i < half ? i + 1 : STUDIO_SEGMENT - i) / half);
  return weights;
}

/** The slice of the ONNX Runtime API the separator uses, so onnxruntime-web and onnxruntime-node both fit. */
export interface OrtTensorLike {
  readonly data: unknown;
  dispose?(): void;
}
export interface OrtSessionLike {
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>>;
  release?(): Promise<void> | void;
}
export interface OrtLike {
  InferenceSession: {
    create(model: Uint8Array, options?: { executionProviders?: unknown[] }): Promise<OrtSessionLike>;
  };
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => OrtTensorLike;
  /** onnxruntime-web's global settings; `webgpu.device` is the device it made, once a session exists. */
  env?: { webgpu?: { device?: unknown } };
}

/** What happened during a run: the engine that finished (WebGPU) and anything worth telling the learner. */
export interface StudioStatus {
  engine: "webgpu" | null;
  notes: string[];
}
export interface StudioRuntime {
  ort: OrtLike;
  /** The reassembled model.onnx; dropped as soon as the session exists. */
  model: Uint8Array | null;
  /** The reassembled CREPE full model.onnx, or null when it could not be loaded (the tiny tracker then runs). */
  pitchModel: Uint8Array | null;
  /** onnxruntime's name for the engine: "webgpu" in the browser, "cpu" in the Node tests. */
  executionProviders: unknown[];
  status: StudioStatus;
  /** Called when a session cannot be created, so the runtime files are fetched afresh next time. */
  purgeRuntime?: () => Promise<void>;
}

/** The learner's GPU cannot run Studio; the message says why, for "Studio needs WebGPU (why); used the standard separator." */
export class StudioNeedsWebGpu extends Error {}

export const reasonOf = (error: unknown) => ((error instanceof Error ? error.message || error.name : String(error)) || "unknown error").slice(0, 160);
const SILENT = 1e-7;
const PRESENT = 1e-3;
/** The first GPU call compiles shaders; it may take a while, but not forever. Later calls get 10x that, at least a minute. */
export const FIRST_RUN_CAP_MS = 120_000;
export const RUN_FLOOR_MS = 60_000;
const RUN_FACTOR = 10;
/** A session that is still releasing after this long is abandoned. */
export const RELEASE_MS = 5_000;
export const STUDIO_DEVICE_NOTE = "the GPU was reset";

function peak(data: ArrayLike<number>): number {
  let max = 0;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]!));
  return max;
}

/** The device ORT made, when it made one: it can say when it is lost. */
async function deviceOf(ort: OrtLike): Promise<{ lost?: Promise<unknown> } | null> {
  const device = (await Promise.resolve(ort.env?.webgpu?.device)) as { lost?: Promise<unknown> } | undefined;
  return device && typeof device === "object" ? device : null;
}

/** One ONNX session on the GPU whose every call is raced against the device being lost and a time limit. */
class GuardedSession {
  private firstMs = 0;
  private constructor(private readonly session: OrtSessionLike, private readonly lost: Promise<unknown> | null) {}

  /** Creates the session, then watches the device ORT made for it. */
  static async create(runtime: StudioRuntime, model: Uint8Array): Promise<GuardedSession> {
    const created = runtime.ort.InferenceSession.create(model, { executionProviders: runtime.executionProviders });
    try {
      const session = await within(created, FIRST_RUN_CAP_MS, null);
      return new GuardedSession(session, (await deviceOf(runtime.ort))?.lost ?? null);
    } catch (error) {
      created.then((session) => abandon(session), () => undefined);
      await runtime.purgeRuntime?.();
      throw error;
    }
  }

  async run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>> {
    const started = Date.now();
    const limit = this.firstMs === 0 ? FIRST_RUN_CAP_MS : Math.max(RUN_FLOOR_MS, RUN_FACTOR * this.firstMs);
    const outputs = await within(this.session.run(feeds), limit, this.lost);
    this.firstMs ||= Math.max(1, Date.now() - started);
    return outputs;
  }

  /** Releases the session, giving up on it after a few seconds. */
  async release(): Promise<void> {
    await within(Promise.resolve(this.session.release?.()), RELEASE_MS, null).catch(() => undefined);
  }

  /** Gives up on a session that cannot be trusted to answer: nothing waits for it. */
  abandon(): void {
    abandon(this.session);
  }
}

function abandon(session: OrtSessionLike): void {
  try {
    void Promise.resolve(session.release?.()).catch(() => undefined);
  } catch {
    /* a lost device may throw on release; there is nothing left to free */
  }
}

/** `work`, unless the device is lost or `ms` pass first (ms = 0 means no time limit). */
function within<T>(work: Promise<T>, ms: number, lost: Promise<unknown> | null): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new Promise<never>((_, reject) => {
    if (ms > 0) timer = setTimeout(() => reject(new Error(`no answer from the GPU in ${Math.round(ms / 1000)} s`)), ms);
    void lost?.then(() => reject(new Error(STUDIO_DEVICE_NOTE)));
  });
  work.catch(() => undefined); // if the race is lost first, the work's own failure is not an unhandled rejection
  return Promise.race([work, stop]).finally(() => clearTimeout(timer));
}

/** The model outputs as flat float arrays, or an error naming what is wrong with them. */
function readOutputs(outputs: Record<string, OrtTensorLike>): { spec: Float32Array; wave: Float32Array } {
  const spec = outputs.spec_out?.data;
  const wave = outputs.wave_out?.data;
  if (!(spec instanceof Float32Array) || !(wave instanceof Float32Array)) throw new Error("the model returned no spectrogram or waveform");
  if (spec.length !== 4 * BINS * Math.ceil(STUDIO_SEGMENT / HOP) || wave.length !== 2 * STUDIO_SEGMENT) throw new Error("the model output has the wrong size");
  return { spec, wave };
}

function allFinite(data: Float32Array): boolean {
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i]!)) return false;
  return true;
}

/** Mean and standard deviation of the two-channel mean, and the peak of either channel: demucs's `ref`. */
function referenceStats(left: Float32Array, right: Float32Array): { mean: number; std: number; peak: number } {
  const n = left.length;
  let sum = 0;
  let top = 0;
  for (let i = 0; i < n; i++) {
    sum += (left[i]! + right[i]!) / 2;
    top = Math.max(top, Math.abs(left[i]!), Math.abs(right[i]!));
  }
  const mean = n ? sum / n : 0;
  let squares = 0;
  for (let i = 0; i < n; i++) squares += ((left[i]! + right[i]!) / 2 - mean) ** 2;
  return { mean, std: n > 1 ? Math.sqrt(squares / (n - 1)) : 0, peak: top };
}

/**
 * Mono vocals at 44.1 kHz from stereo 44.1 kHz audio (a mono file passes the same array as both channels). Port of
 * `demucs_apply_vocals` (tools/export_song_models.py) with demucs's own input normalisation: segments every 257,985
 * samples, each padded to the training length, blended with triangular weights that are normalised by their sum. The
 * two vocal channels are averaged; the STFT, the iSTFT and the CaC mask are linear, so that average is done once, on
 * the spectrum and on the time branch.
 *
 * Any failure (a lost device, a hung run, output that is not numbers or is silent) throws, and the caller sends the
 * whole song to the standard separator: a half-Studio, half-standard vocal track would change character mid-song.
 */
export async function separateVocalsStudio(
  runtime: StudioRuntime,
  left: Float32Array,
  right: Float32Array,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const n = left.length;
  const frames = Math.ceil(STUDIO_SEGMENT / HOP);
  const planes = BINS * frames;
  const same = left === right;
  const weights = segmentWeights();
  const out = new Float32Array(n);
  const mix = new Float32Array(2 * STUDIO_SEGMENT);
  const chunkL = mix.subarray(0, STUDIO_SEGMENT);
  const chunkR = mix.subarray(STUDIO_SEGMENT);
  const mag = new Float32Array(4 * BINS * frames);
  const stats = referenceStats(left, right);
  // demucs: wav = (wav - ref.mean()) / ref.std(); the sources are scaled back the same way.
  const scale = stats.std + 1e-8;
  const plan = planSegments(n);
  const model = runtime.model;
  if (!model) throw new Error("the Studio model is not loaded");
  runtime.model = null; // the session keeps its own copy
  let session: GuardedSession | null = await GuardedSession.create(runtime, model);
  try {
    for (let index = 0; index < plan.length; index++) {
      signal?.throwIfAborted();
      const { offset, length, delta, from, to, zerosBefore } = plan[index]!;
      chunkL.fill(0);
      chunkR.fill(0);
      for (let j = from; j < to; j++) {
        chunkL[zerosBefore + j - from] = (left[j]! - stats.mean) / scale;
      }
      if (same) chunkR.set(chunkL);
      else for (let j = from; j < to; j++) chunkR[zerosBefore + j - from] = (right[j]! - stats.mean) / scale;
      const zl = studioStft(chunkL);
      const zr = same ? zl : studioStft(chunkR);
      // CaC channel order, as HTDemucs._magnitude: left re, left im, right re, right im.
      mag.set(zl.re, 0);
      mag.set(zl.im, planes);
      mag.set(zr.re, 2 * planes);
      mag.set(zr.im, 3 * planes);
      const outputs = await session.run({
        mag: new runtime.ort.Tensor("float32", mag, [1, 4, BINS, frames]),
        mix: new runtime.ort.Tensor("float32", mix, [1, 2, STUDIO_SEGMENT]),
      });
      try {
        const result = readOutputs(outputs);
        if (!allFinite(result.wave) || !allFinite(result.spec)) throw new Error("the model returned values that are not numbers");
        if (peak(mix) > PRESENT && peak(result.wave) < SILENT && peak(result.spec) < SILENT) throw new Error("the model returned silence");
        // Left and right of the CaC output: channels 0,1 and 2,3 are (re, im).
        const spec: Spectrogram = { re: new Float32Array(planes), im: new Float32Array(planes), frames };
        for (let i = 0; i < planes; i++) {
          spec.re[i] = (result.spec[i]! + result.spec[2 * planes + i]!) / 2;
          spec.im[i] = (result.spec[planes + i]! + result.spec[3 * planes + i]!) / 2;
        }
        const vocals = studioIstft(spec, STUDIO_SEGMENT);
        const skip = delta >> 1;
        for (let i = 0; i < length; i++) {
          out[offset + i]! += weights[i]! * (vocals[skip + i]! + (result.wave[skip + i]! + result.wave[STUDIO_SEGMENT + skip + i]!) / 2);
        }
      } finally {
        for (const tensor of Object.values(outputs)) tensor.dispose?.();
      }
      // Samples before the next segment's start have all their segments: divide by the weights that were added.
      const settled = plan[index + 1]?.offset ?? n;
      const previous = plan[index - 1];
      for (let i = offset; i < settled; i++) {
        const overlap = previous && i - previous.offset < previous.length ? weights[i - previous.offset]! : 0;
        out[i] = (out[i]! / (weights[i - offset]! + overlap)) * scale + stats.mean;
      }
      onProgress((index + 1) / plan.length);
    }
    runtime.status.engine = "webgpu";
  } catch (error) {
    session.abandon();
    session = null;
    throw error;
  } finally {
    await session?.release();
  }
  if (stats.peak > PRESENT && peak(out) < SILENT) throw new Error("the separated voice is silent");
  return out;
}

/**
 * CREPE full's activations on the GPU (n x 360 for n normalised 1024-sample frames), for `trackPitchWith`. Call
 * `release` when done. The Demucs session must be released first: both are big.
 */
export async function crepeFullActivations(runtime: StudioRuntime): Promise<{
  activations: (frames: Float32Array, n: number) => Promise<Float32Array>;
  release: () => Promise<void>;
}> {
  const model = runtime.pitchModel;
  if (!model) throw new Error("the CREPE full model is not loaded");
  runtime.pitchModel = null;
  let session: GuardedSession | null = await GuardedSession.create(runtime, model);
  return {
    activations: async (frames, n) => {
      if (!session) throw new Error("the CREPE full session is closed");
      try {
        const outputs = await session.run({ frames: new runtime.ort.Tensor("float32", frames.subarray(0, n * 1024), [n, 1024]) });
        try {
          const data = outputs.activations?.data;
          if (!(data instanceof Float32Array) || data.length !== n * 360) throw new Error("CREPE full returned the wrong size");
          if (!allFinite(data)) throw new Error("CREPE full returned values that are not numbers");
          return data.slice();
        } finally {
          for (const tensor of Object.values(outputs)) tensor.dispose?.();
        }
      } catch (error) {
        session.abandon();
        session = null;
        throw error;
      }
    },
    release: async () => {
      await session?.release();
      session = null;
    },
  };
}
