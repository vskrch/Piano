import { afterEach, describe, expect, it, vi } from "vitest";
import {
  crepeFullActivations, FIRST_RUN_CAP_MS, planSegments, RELEASE_MS, RUN_FLOOR_MS, segmentWeights, separateVocalsStudio, STUDIO_SEGMENT, STUDIO_STRIDE, studioIstft, studioStft,
  type OrtLike, type OrtTensorLike, type StudioRuntime,
} from "../../src/learn/studioSeparate";
import { CheckedTensor } from "./studioHelpers";

const SEG = STUDIO_SEGMENT;
const BINS_FRAMES = 4 * 2048 * 336;

/** A deterministic test signal that is not periodic over a segment. */
const signal = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i * 0.011) + 0.3 * Math.sin(i * 0.37 + 1) + 0.1 * Math.sin(i * 0.0007));
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
  return worst;
};

type Outputs = { spec: Float32Array; wave: Float32Array };
type Core = (mag: Float32Array, mix: Float32Array) => Outputs | Promise<Outputs>;

interface Harness {
  runtime: StudioRuntime;
  disposed: () => number;
  released: () => number;
  /** Resolves the device's `lost` promise. */
  lose: () => void;
  created: () => number;
}

/** An ONNX Runtime stand-in whose model is `core`, with a device that can be lost and a session that counts its release. */
function harness(core: Core, options: { release?: () => Promise<void> | void; failCreate?: Error; purge?: () => Promise<void> } = {}): Harness {
  let disposed = 0;
  let released = 0;
  let created = 0;
  let lose: () => void = () => undefined;
  const lost = new Promise<unknown>((resolve) => { lose = () => resolve({ reason: "unknown" }); });
  class Tensor extends CheckedTensor {
    override dispose() { disposed++; }
  }
  const ort: OrtLike = {
    Tensor,
    env: { webgpu: { device: { lost } } },
    InferenceSession: {
      async create() {
        created++;
        if (options.failCreate) throw options.failCreate;
        return {
          async run(feeds) {
            const { spec, wave } = await core(feeds.mag!.data as Float32Array, feeds.mix!.data as Float32Array);
            // A model that returns no data at all is a tensor without a buffer, which a checked Tensor could not be built from.
            const tensor = (data: Float32Array): OrtTensorLike => (data instanceof Float32Array ? new Tensor("float32", data, [data.length]) : { data, dispose() { disposed++; } });
            return { spec_out: tensor(spec), wave_out: tensor(wave) };
          },
          release() { released++; return options.release?.(); },
        };
      },
    },
  };
  const runtime: StudioRuntime = { ort, model: new Uint8Array(1), pitchModel: null, executionProviders: ["webgpu"], status: { engine: null, notes: [] }, ...(options.purge ? { purgeRuntime: options.purge } : {}) };
  return { runtime, disposed: () => disposed, released: () => released, lose, created: () => created };
}
const runtimeOf = (core: Core) => harness(core).runtime;

/** The time branch passes the mix straight through; the spectrum branch outputs nothing. */
const passMix: Core = (_mag, mix) => ({ spec: new Float32Array(BINS_FRAMES), wave: mix.slice() });
const constant = (c: number): Core => () => ({ spec: new Float32Array(BINS_FRAMES), wave: new Float32Array(2 * SEG).fill(c) });

describe("STFT and iSTFT (HTDemucs._spec / _ispec)", () => {
  it("gives ceil(n / 1024) frames of 2048 bins", () => {
    const { re, im, frames } = studioStft(signal(SEG));
    expect(frames).toBe(336);
    expect(re.length).toBe(2048 * 336);
    expect(im.length).toBe(re.length);
  });

  it("puts a pure tone's energy in its bin, scaled by n_fft^-1/2", () => {
    const bin = 200;
    const tone = Float32Array.from({ length: SEG }, (_, i) => Math.cos((2 * Math.PI * bin * i) / 4096));
    const { re, im, frames } = studioStft(tone);
    const t = 150;
    // sum of the Hann window (2048) x amplitude 1/2 (one of the two conjugate lines) / sqrt(4096)
    expect(Math.hypot(re[bin * frames + t]!, im[bin * frames + t]!)).toBeCloseTo((2048 * 0.5) / 64, 3);
    expect(Math.hypot(re[(bin + 5) * frames + t]!, im[(bin + 5) * frames + t]!)).toBeLessThan(0.05);
  });

  it("round-trips a signal away from the segment edges (Demucs's own iSTFT is lossy there)", () => {
    const x = signal(SEG);
    const y = studioIstft(studioStft(x), SEG);
    let worst = 0;
    for (let i = 4096; i < SEG - 4096; i++) worst = Math.max(worst, Math.abs(x[i]! - y[i]!));
    expect(worst).toBeLessThan(1e-4);
  });
});

describe("segmenting", () => {
  it("starts a segment every 257,985 samples and pads the last to the training length", () => {
    expect(STUDIO_STRIDE).toBe(257_985);
    expect(planSegments(882_000).map((s) => s.offset)).toEqual([0, 257_985, 515_970, 773_955]);
    expect(planSegments(882_000).at(-1)).toMatchObject({ length: 108_045, delta: SEG - 108_045 });
    // a clip of one sample sits in the middle of an all-zero segment (half of the padding in front)
    expect(planSegments(1)).toEqual([{ offset: 0, length: 1, delta: SEG - 1, from: 0, to: 1, zerosBefore: (SEG - 1) >> 1, zerosAfter: SEG - 1 - ((SEG - 1) >> 1) }]);
  });

  it("weights triangularly, peaking at 1 in the middle", () => {
    const w = segmentWeights();
    expect(w.length).toBe(SEG);
    expect(w[0]).toBeCloseTo(1 / 171_990, 9);
    expect(w[171_989]).toBe(1);
    expect(w[171_990]).toBe(1);
    expect(w[SEG - 1]).toBeCloseTo(1 / 171_990, 9);
  });

  it.each([
    ["a clip shorter than one segment", 50_000],
    ["a single sample", 1],
    ["a clip of exactly two strides", 2 * STUDIO_STRIDE],
    ["a clip of exactly one segment", SEG],
    ["a clip with a short last segment", SEG + 123_456],
  ])("returns the clip itself for %s when the model passes its input through", async (_name, n) => {
    const x = signal(n);
    const steps: number[] = [];
    const vocals = await separateVocalsStudio(runtimeOf(passMix), x, x, (f) => steps.push(f));
    expect(vocals.length).toBe(n);
    expect(maxDiff(vocals, x)).toBeLessThan(1e-5);
    expect(steps).toHaveLength(planSegments(n).length);
    expect(steps.at(-1)).toBe(1);
  });

  it("blends overlapping segments to a constant exactly: the weights are normalised by their sum, in each overlap", async () => {
    const x = signal(2 * STUDIO_STRIDE + 5000);
    // the clip is normalised before the model and scaled back after: a model that returns c in that domain gives c * std + mean
    const ref = Float32Array.from(x);
    const mean = ref.reduce((a, b) => a + b, 0) / ref.length;
    const std = Math.sqrt(ref.reduce((a, b) => a + (b - mean) ** 2, 0) / (ref.length - 1));
    const vocals = await separateVocalsStudio(runtimeOf(constant(0.25)), x, x, () => undefined);
    expect(maxDiff(vocals, new Float32Array(x.length).fill(0.25 * (std + 1e-8) + mean))).toBeLessThan(1e-5);
  });

  it("averages the two output channels", async () => {
    const x = signal(30_000);
    const unequal: Core = () => {
      const wave = new Float32Array(2 * SEG);
      wave.fill(0.5, 0, SEG);
      wave.fill(-0.1, SEG);
      return { spec: new Float32Array(BINS_FRAMES), wave };
    };
    const vocals = await separateVocalsStudio(runtimeOf(unequal), x, x, () => undefined);
    const mean = x.reduce((a, b) => a + b, 0) / x.length;
    const std = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / (x.length - 1));
    expect(vocals[15_000]).toBeCloseTo(0.2 * (std + 1e-8) + mean, 5);
  });

  it("normalises the clip as demucs does and scales the vocals back", async () => {
    const quiet = signal(30_000).map((v) => v * 0.01);
    let seen: Float32Array | null = null;
    const spy: Core = (mag, mix) => {
      seen = mix.slice(0, SEG);
      return passMix(mag, mix);
    };
    const vocals = await separateVocalsStudio(runtimeOf(spy), quiet, quiet, () => undefined);
    const mid = SEG >> 1; // the clip is centred: its first sample is at (SEG - 30000) >> 1
    const inClip = seen!.subarray((SEG - 30_000) >> 1, ((SEG - 30_000) >> 1) + 30_000);
    expect(Math.max(...Array.from(inClip.subarray(0, 2000)).map(Math.abs))).toBeGreaterThan(0.5); // unit-deviation scale, not 0.01
    expect(seen![mid]).not.toBe(quiet[mid - ((SEG - 30_000) >> 1)]);
    expect(maxDiff(vocals, quiet)).toBeLessThan(1e-6);
  });

  it("feeds the model the real left and right: spectrogram order left re, left im, right re, right im, and stereo mix", async () => {
    const left = signal(20_000);
    const right = left.map((v, i) => 0.5 * v + 0.3 * Math.sin(i * 0.5));
    let seen: { mag: Float32Array; mix: Float32Array } | null = null;
    const spy: Core = (mag, mix) => {
      seen = { mag: mag.slice(), mix: mix.slice() };
      return passMix(mag, mix);
    };
    await separateVocalsStudio(runtimeOf(spy), left, right, () => undefined);
    const { mag, mix } = seen!;
    const start = (SEG - 20_000) >> 1;
    // both channels were normalised with the mean and deviation of their mean (demucs's ref); undo that to compare
    const ref = left.map((v, i) => (v + right[i]!) / 2);
    const m = ref.reduce((a, b) => a + b, 0) / ref.length;
    const s = Math.sqrt(ref.reduce((a, b) => a + (b - m) ** 2, 0) / (ref.length - 1)) + 1e-8;
    const back = (channel: Float32Array, from: number) => Float32Array.from({ length: 20_000 }, (_, i) => channel[from + start + i]! * s + m);
    expect(maxDiff(back(mix, 0), left)).toBeLessThan(1e-5);
    expect(maxDiff(back(mix, SEG), right)).toBeLessThan(1e-5);
    const planes = 2048 * 336;
    const l = studioStft(mix.slice(0, SEG));
    const r = studioStft(mix.slice(SEG));
    const same = (offset: number, plane: Float32Array) => Buffer.from(mag.buffer, mag.byteOffset + 4 * offset, 4 * planes).equals(Buffer.from(plane.buffer));
    expect([same(0, l.re), same(planes, l.im), same(2 * planes, r.re), same(3 * planes, r.im)]).toEqual([true, true, true, true]);
    expect(same(2 * planes, l.re)).toBe(false); // the channels differ, so an order mix-up would show
  });

  it("transforms a mono clip once and sends it as both channels", async () => {
    const x = signal(20_000);
    let seen: Float32Array | null = null;
    const spy: Core = (mag, mix) => {
      seen = mag.slice();
      return passMix(mag, mix);
    };
    await separateVocalsStudio(runtimeOf(spy), x, x, () => undefined);
    const planes = 2048 * 336;
    expect(Buffer.from(seen!.buffer, 0, 8 * planes).equals(Buffer.from(seen!.buffer, 8 * planes, 8 * planes))).toBe(true);
  });
});

describe("a GPU that fails sends the whole song to the standard separator", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports WebGPU and releases the session when it finishes", async () => {
    const h = harness(passMix);
    await separateVocalsStudio(h.runtime, signal(10_000), signal(10_000), () => undefined);
    expect(h.runtime.status).toEqual({ engine: "webgpu", notes: [] });
    expect(h.runtime.model).toBeNull();
    expect(h.created()).toBe(1);
    expect(h.released()).toBe(1);
  });

  it("does not retry on another engine when the session cannot be created, and has the runtime files fetched afresh next time", async () => {
    const purge = vi.fn(async () => undefined);
    const h = harness(passMix, { failCreate: new Error("no shader-f16"), purge });
    const x = signal(1000);
    await expect(separateVocalsStudio(h.runtime, x, x, () => undefined)).rejects.toThrow("no shader-f16");
    expect(h.created()).toBe(1);
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it("throws, without a second attempt, when a run fails", async () => {
    const calls = vi.fn(() => { throw new Error("out of memory"); });
    const h = harness(calls);
    const x = signal(1000);
    await expect(separateVocalsStudio(h.runtime, x, x, () => undefined)).rejects.toThrow("out of memory");
    expect(calls).toHaveBeenCalledTimes(1);
    expect(h.released()).toBe(1);
  });

  it("throws on output that is not numbers, and frees the output tensors anyway", async () => {
    const nan: Core = () => ({ spec: new Float32Array(BINS_FRAMES), wave: new Float32Array(2 * SEG).fill(Number.NaN) });
    const h = harness(nan);
    const x = signal(10_000);
    await expect(separateVocalsStudio(h.runtime, x, x, () => undefined)).rejects.toThrow("not numbers");
    expect(h.disposed()).toBe(2);
  });

  it("throws on silence from a non-silent mix, and frees the output tensors", async () => {
    const h = harness(constant(0));
    const x = signal(10_000);
    await expect(separateVocalsStudio(h.runtime, x, x, () => undefined)).rejects.toThrow("silence");
    expect(h.disposed()).toBe(2);
  });

  it("frees the output tensors of every segment that succeeds", async () => {
    const h = harness(passMix);
    const x = signal(SEG + 100_000);
    await separateVocalsStudio(h.runtime, x, x, () => undefined);
    expect(h.disposed()).toBe(4);
  });

  it("accepts silence for a silent mix", async () => {
    const silent = new Float32Array(10_000);
    const vocals = await separateVocalsStudio(runtimeOf(constant(0)), silent, silent, () => undefined);
    expect(vocals.every((v) => v === 0)).toBe(true);
  });

  it("rejects an output of the wrong shape", async () => {
    const odd: Core = () => ({ spec: new Float32Array(3), wave: new Float32Array(3) });
    const x = signal(1000);
    await expect(separateVocalsStudio(runtimeOf(odd), x, x, () => undefined)).rejects.toThrow("wrong size");
    const none: Core = () => ({ spec: undefined as unknown as Float32Array, wave: undefined as unknown as Float32Array });
    await expect(separateVocalsStudio(runtimeOf(none), x, x, () => undefined)).rejects.toThrow("no spectrogram");
  });

  it("refuses to run without a model", async () => {
    const h = harness(passMix);
    h.runtime.model = null;
    const x = signal(1000);
    await expect(separateVocalsStudio(h.runtime, x, x, () => undefined)).rejects.toThrow("not loaded");
  });

  it("stops between segments when aborted, and releases the session", async () => {
    const h = harness(passMix);
    const controller = new AbortController();
    const x = signal(3 * STUDIO_STRIDE);
    await expect(separateVocalsStudio(h.runtime, x, x, () => controller.abort(), controller.signal)).rejects.toThrow();
    expect(h.released()).toBe(1);
  });

  it("gives up when the device is lost during a run that never settles, without waiting for the session to release", async () => {
    const h = harness(() => new Promise<Outputs>(() => undefined), { release: () => new Promise<void>(() => undefined) });
    const x = signal(10_000);
    const pending = separateVocalsStudio(h.runtime, x, x, () => undefined);
    const outcome = pending.then(() => "done", (e: Error) => e.message);
    await vi.waitFor(() => expect(h.created()).toBe(1));
    h.lose();
    expect(await outcome).toBe("the GPU was reset");
    expect(h.released()).toBe(1); // asked to release, not waited for
  });

  it("stops waiting for a session that never finishes releasing, after the release cap", async () => {
    vi.useFakeTimers();
    const h = harness(passMix, { release: () => new Promise<void>(() => undefined) });
    const x = signal(10_000);
    let settled = false;
    const outcome = separateVocalsStudio(h.runtime, x, x, () => undefined).then((vocals) => { settled = true; return vocals; });
    await vi.advanceTimersByTimeAsync(RELEASE_MS - 1);
    expect(h.released()).toBe(1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(await outcome).toHaveLength(x.length);
  });

  it("gives up when the first segment takes longer than two minutes", async () => {
    vi.useFakeTimers();
    const h = harness(() => new Promise<Outputs>(() => undefined));
    const x = signal(10_000);
    const outcome = separateVocalsStudio(h.runtime, x, x, () => undefined).then(() => "done", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(FIRST_RUN_CAP_MS - 1000);
    expect(h.released()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await outcome).toBe("no answer from the GPU in 120 s");
    expect(h.released()).toBe(1);
  });

  it.each([
    ["a minute at least", 2_000, RUN_FLOOR_MS],
    ["ten times the first segment's time", 10_000, 100_000],
  ])("gives up on a later segment after %s", async (_name, firstMs, limit) => {
    vi.useFakeTimers();
    let calls = 0;
    const slowThenHang: Core = (mag, mix) => {
      if (++calls === 1) return new Promise<Outputs>((resolve) => { setTimeout(() => resolve(passMix(mag, mix) as Outputs), firstMs); });
      return new Promise<Outputs>(() => undefined);
    };
    const h = harness(slowThenHang);
    const x = signal(SEG + 100_000); // two segments
    const outcome = separateVocalsStudio(h.runtime, x, x, () => undefined).then(() => "done", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(firstMs);
    await vi.advanceTimersByTimeAsync(limit - 1000);
    expect(h.released()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await outcome).toBe(`no answer from the GPU in ${limit / 1000} s`);
  });

  it("gives up on a session that never finishes starting", async () => {
    vi.useFakeTimers();
    const h = harness(passMix);
    h.runtime.ort.InferenceSession.create = () => new Promise(() => undefined);
    const purge = vi.fn(async () => undefined);
    h.runtime.purgeRuntime = purge;
    const x = signal(1000);
    const outcome = separateVocalsStudio(h.runtime, x, x, () => undefined).then(() => "done", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(FIRST_RUN_CAP_MS);
    expect(await outcome).toBe("no answer from the GPU in 120 s");
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it("works on a runtime that exposes no device to watch", async () => {
    const h = harness(passMix);
    delete (h.runtime.ort as { env?: unknown }).env;
    const x = signal(5000);
    expect(maxDiff(await separateVocalsStudio(h.runtime, x, x, () => undefined), x)).toBeLessThan(1e-5);
  });
});

describe("CREPE full on the GPU", () => {
  const crepeRuntime = (run: (frames: Float32Array) => Float32Array | Promise<Float32Array>) => {
    const h = harness(passMix);
    let disposed = 0;
    class Tensor extends CheckedTensor {
      override dispose() { disposed++; }
    }
    h.runtime.ort.Tensor = Tensor;
    h.runtime.ort.InferenceSession.create = async () => ({
      run: async (feeds) => {
        const data = await run(feeds.frames!.data as Float32Array);
        return { activations: new Tensor("float32", data, [data.length]) };
      },
      release: () => undefined,
    });
    h.runtime.pitchModel = new Uint8Array(1);
    return { runtime: h.runtime, disposed: () => disposed };
  };

  it("returns n x 360 activations as a copy, and frees the output", async () => {
    const { runtime, disposed } = crepeRuntime((frames) => new Float32Array((frames.length / 1024) * 360).fill(0.5));
    const crepe = await crepeFullActivations(runtime);
    const got = await crepe.activations(new Float32Array(5 * 1024), 5);
    expect(got).toHaveLength(5 * 360);
    expect(disposed()).toBe(1);
    expect(runtime.pitchModel).toBeNull();
    await crepe.release();
    await expect(crepe.activations(new Float32Array(1024), 1)).rejects.toThrow("closed");
  });

  it.each([
    ["the wrong size", () => new Float32Array(7), "wrong size"],
    ["values that are not numbers", () => new Float32Array(360).fill(Number.NaN), "not numbers"],
  ])("throws on %s, frees the output and closes the session", async (_name, run, message) => {
    const { runtime, disposed } = crepeRuntime(run);
    const crepe = await crepeFullActivations(runtime);
    await expect(crepe.activations(new Float32Array(1024), 1)).rejects.toThrow(message);
    expect(disposed()).toBe(1);
    await expect(crepe.activations(new Float32Array(1024), 1)).rejects.toThrow("closed");
  });

  it("feeds the model exactly n frames when the caller's buffer holds more", async () => {
    const fed: number[] = [];
    const { runtime } = crepeRuntime((frames) => { fed.push(frames.length); return new Float32Array((frames.length / 1024) * 360); });
    const crepe = await crepeFullActivations(runtime);
    expect(await crepe.activations(new Float32Array(8 * 1024), 5)).toHaveLength(5 * 360);
    expect(fed).toEqual([5 * 1024]);
  });

  it("stops waiting for a session that never finishes releasing, after the release cap", async () => {
    vi.useFakeTimers();
    const { runtime } = crepeRuntime(() => new Float32Array(360));
    runtime.ort.InferenceSession.create = async () => ({ run: async () => ({}), release: () => new Promise<void>(() => undefined) });
    const crepe = await crepeFullActivations(runtime);
    let settled = false;
    const outcome = crepe.release().then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(RELEASE_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    expect(settled).toBe(true);
  });

  it("needs the model", async () => {
    await expect(crepeFullActivations(harness(passMix).runtime)).rejects.toThrow("not loaded");
  });
});
