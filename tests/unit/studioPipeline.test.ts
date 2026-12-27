import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  disposeSongModels, MODEL_SAMPLE_RATE, STUDIO_PITCH_BATCH, STUDIO_STAGE_WEIGHTS, studioVocals, transcribeWithModel, type SongModels, type StudioVocals,
} from "../../src/learn/modelTranscription";
import type { OrtLike, StudioRuntime } from "../../src/learn/studioSeparate";
import { synthesizeDemoMelodyPcm } from "../../src/learn/transcribe";
import type { PitchTrack } from "../../src/learn/vocalPitch";
import { loadModels } from "../songModels";
import { CheckedTensor } from "./studioHelpers";

// As in songPipeline.test.ts: the networks have their own parity tests; here the routing is under test.
const stub = vi.hoisted(() => ({
  voiceShare: 0.5,
  track: null as PitchTrack | null,
  separated: 0,
  pitched: [] as Float32Array[],
  withCalls: [] as Array<{ fn: unknown; batch: unknown }>,
}));
vi.mock("../../src/learn/separate", async (original) => ({
  ...await original<typeof import("../../src/learn/separate")>(),
  separateVocals: (_sep: unknown, pcm: Float32Array, onProgress: (f: number) => void) => {
    stub.separated++;
    onProgress(1);
    return pcm.map((s) => s * stub.voiceShare);
  },
}));
vi.mock("../../src/learn/vocalPitch", async (original) => ({
  ...await original<typeof import("../../src/learn/vocalPitch")>(),
  trackPitch: (_model: unknown, vocals: Float32Array, _rate: number, onProgress: (f: number) => void) => {
    stub.pitched.push(vocals);
    onProgress(1);
    return stub.track;
  },
  trackPitchWith: async (fn: unknown, _vocals: Float32Array, _rate: number, onProgress: (f: number) => void, batch: unknown) => {
    stub.withCalls.push({ fn, batch });
    await (fn as (frames: Float32Array, count: number) => Promise<Float32Array>)(new Float32Array(1024), 1);
    onProgress(0.5);
    return stub.track;
  },
}));

const { pcm } = synthesizeDemoMelodyPcm(MODEL_SAMPLE_RATE);
const frames = Math.floor(pcm.length / MODEL_SAMPLE_RATE / 0.01);
const TUNE = [67, 69, 71, 72, 71, 69, 67, 65, 64, 62];

function sungTrack(): PitchTrack {
  const midi = new Float32Array(frames).fill(Number.NaN);
  const confidence = new Float32Array(frames);
  const levelDb = new Float32Array(frames).fill(-60);
  TUNE.forEach((key, i) => {
    for (let t = i * 50; t < i * 50 + 40 && t < frames; t++) {
      midi[t] = key;
      confidence[t] = 0.9;
      levelDb[t] = -6;
    }
  });
  return { midi, confidence, levelDb };
}

let models: SongModels;
beforeAll(async () => {
  const base = await loadModels(false);
  models = { ...base, separator: { dispose: () => undefined } as SongModels["separator"], pitch: { dispose: () => undefined } as SongModels["pitch"] };
});
afterAll(() => disposeSongModels({ ...models, separator: null, pitch: null }));
beforeEach(() => {
  stub.voiceShare = 0.5;
  stub.track = sungTrack();
  stub.separated = 0;
  stub.pitched = [];
  stub.withCalls = [];
});

const studio = (engine: StudioVocals["engine"] = "webgpu", share = 0.5): StudioVocals => ({ vocals: pcm.map((s) => s * share), engine });

describe("transcribeWithModel with Studio vocals", () => {
  it("tracks the Studio voice instead of running the standard separator, and marks every voice note", () => {
    const vocals = studio();
    const progress: Array<[number, string]> = [];
    const result = transcribeWithModel(pcm, "Sung", models, (f, stage) => progress.push([f, stage]), vocals);
    expect(stub.separated).toBe(0);
    expect(stub.pitched).toEqual([vocals.vocals]);
    expect(result.summary.separation).toBe("studio-webgpu");
    expect(result.summary.melodySource).toBe("voice");
    const voice = result.tones.filter((t) => t.source === "voice");
    expect(voice.length).toBeGreaterThanOrEqual(8);
    expect(voice.every((t) => t.separation === "studio")).toBe(true);
    expect(result.lead!.filter((t) => t.source === "voice").every((t) => t.separation === "studio")).toBe(true);
    expect(result.expressiveLead!.filter((t) => t.source === "voice").length).toBeGreaterThan(0);
    expect(result.expressiveLead!.filter((t) => t.source === "voice").every((t) => t.separation === "studio")).toBe(true);
    expect(result.tones.filter((t) => t.source !== "voice").some((t) => t.separation !== undefined)).toBe(false);
    // The voice stage is done before this runs: the rest of the bar goes from 0.6 to 1, in order.
    expect([...new Set(progress.map(([, stage]) => stage))]).toEqual(["melody", "notes"]);
    expect(progress[0]![0]).toBeGreaterThanOrEqual(STUDIO_STAGE_WEIGHTS.melody[0]);
    expect(progress.every(([f], i) => i === 0 || f >= progress[i - 1]![0])).toBe(true);
    expect(progress.at(-1)![0]).toBe(1);
  });

  it("works when the standard separator never loaded", () => {
    const result = transcribeWithModel(pcm, "Sung", { ...models, separator: null }, () => undefined, studio());
    expect(result.summary.separation).toBe("studio-webgpu");
    expect(result.summary.pitchModel).toBe("crepe-tiny");
    expect(result.summary.melodySource).toBe("voice");
  });

  it("uses the CREPE full track from Studio instead of running the standard tracker, and says so", () => {
    const track = sungTrack();
    const result = transcribeWithModel(pcm, "Sung", models, () => undefined, { ...studio(), track });
    expect(stub.pitched).toEqual([]);
    expect(result.summary.pitchModel).toBe("crepe-full");
    expect(result.summary.separation).toBe("studio-webgpu");
    expect(result.tones.filter((t) => t.source === "voice").length).toBeGreaterThanOrEqual(8);
  });

  it("subtracts the Studio voice from the mix for the instruments' notes", () => {
    const loud = transcribeWithModel(pcm, "Sung", models, () => undefined, studio("webgpu", 0.5));
    const silent = transcribeWithModel(pcm, "Sung", models, () => undefined, studio("webgpu", 0.001));
    expect(loud.summary.melodySource).toBe("voice");
    expect(silent.summary.melodySource).not.toBe("voice"); // 0.1% of the mix is bleed, not a sung line
  }, 20_000); // two full analyses of the demo song: about 1.3 s idle, more on a loaded CI runner

  it("says Studio ran even when the recording has no sung line, and marks no note", () => {
    const result = transcribeWithModel(pcm, "Instrumental", models, () => undefined, studio("webgpu", 0.001));
    expect(result.summary.separation).toBe("studio-webgpu");
    expect(result.tones.some((t) => t.separation !== undefined)).toBe(false);
  });

  it("does not claim Studio when there is no pitch tracker to use its vocals", () => {
    const result = transcribeWithModel(pcm, "No tracker", { ...models, pitch: null }, () => undefined, studio());
    expect(result.summary.separation).toBeUndefined();
  });

  it("is unchanged without Studio vocals: the standard separator, no marks, no separation field", () => {
    const result = transcribeWithModel(pcm, "Sung", models, () => undefined);
    expect(stub.separated).toBe(1);
    expect(result.summary.melodySource).toBe("voice");
    expect("separation" in result.summary).toBe(false);
    expect("studioNote" in result.summary).toBe(false);
    expect(result.tones.some((t) => "separation" in t)).toBe(false);
    expect(result.lead!.some((t) => "separation" in t)).toBe(false);
    const stages = new Set<string>();
    transcribeWithModel(pcm, "Sung", models, (_f, stage) => stages.add(stage));
    expect([...stages]).toEqual(["voice", "melody", "notes"]);
  });
});

/** A runtime whose model returns `wave` for every segment (both channels), and whose CREPE full reports `level`. */
function runtimeReturning(wave: number, pitchModel: Uint8Array | null = null): StudioRuntime {
  const Tensor = CheckedTensor;
  const ort: OrtLike = {
    env: { wasm: {}, webgpu: {} },
    Tensor,
    InferenceSession: {
      create: async () => ({
        run: async () => ({ spec_out: new Tensor("float32", new Float32Array(4 * 2048 * 336), [4 * 2048 * 336]), wave_out: new Tensor("float32", new Float32Array(2 * 343_980).fill(wave), [2 * 343_980]) }),
        release: async () => undefined,
      }),
    },
  } as unknown as OrtLike;
  return { ort, model: new Uint8Array(1), pitchModel, executionProviders: ["webgpu"], status: { engine: null, notes: [] } };
}
const left = Float32Array.from({ length: 2 * pcm.length + 3 }, (_, i) => 0.3 * Math.sin(i * 0.05));
const right = Float32Array.from(left, (v, i) => 0.5 * v + 0.1 * Math.cos(i * 0.011));
const loadOf = (runtime: StudioRuntime) => async (progress: (f: number) => void) => { progress(1); return runtime; };
const noPitch = { pitch: async () => { throw new Error("not used"); } };

describe("studioVocals", () => {
  it("returns the vocals at 22.05 kHz, fitted to the clip, with the engine that ran", async () => {
    const reports: Array<[number, string]> = [];
    const runtime = runtimeReturning(0.2);
    runtime.status.notes.push("something worth saying");
    const { studio: found, note } = await studioVocals({ left, right }, pcm.length, (f, stage) => reports.push([f, stage]), { load: loadOf(runtime) });
    expect(found!.vocals).toHaveLength(pcm.length);
    expect(found!.engine).toBe("webgpu");
    expect(found!.track).toBeUndefined(); // no CREPE full in this runtime
    expect(found!.vocals[pcm.length >> 1]).toBeGreaterThan(0.01); // 0.2 from the model, scaled back by the music's level
    expect(note).toBe("something worth saying");
    expect(reports[0]).toEqual([1, "load"]);
    expect(reports.at(-1)).toEqual([1, "voice"]);
  });

  it("fits vocals that come out shorter than the clip with silence at the end", async () => {
    const short = Float32Array.from({ length: pcm.length }, () => 0.1);
    const { studio: found } = await studioVocals({ left: short, right: short }, pcm.length, () => undefined, { load: async () => runtimeReturning(0.1) });
    expect(found!.vocals).toHaveLength(pcm.length);
    expect(found!.vocals.at(-1)).toBe(0);
  });

  it("passes the stereo channels to the separator as they are", async () => {
    const separate = vi.fn(async () => new Float32Array(2 * pcm.length));
    await studioVocals({ left, right }, pcm.length, () => undefined, { load: loadOf(runtimeReturning(0.2)), separate });
    expect(separate).toHaveBeenCalledWith(expect.anything(), left, right, expect.any(Function));
  }, 20_000); // runs CREPE on the clip: under 5 s idle, more on a loaded CI runner

  it("tracks the pitch with CREPE full on the same runtime, after the separation, and releases it", async () => {
    const track = sungTrack();
    const release = vi.fn(async () => undefined);
    const activations = vi.fn(async (frames: Float32Array, count: number) => new Float32Array(count * 360));
    const order: string[] = [];
    const pitch = vi.fn(async () => { order.push("pitch"); return { activations, release }; });
    const reports: Array<[number, string]> = [];
    stub.track = track;
    const runtime = runtimeReturning(0.2, new Uint8Array(1));
    const result = await studioVocals({ left, right }, pcm.length, (f, stage) => reports.push([f, stage]), {
      load: loadOf(runtime), separate: async (...args) => { order.push("separate"); return new Float32Array(2 * pcm.length).fill(0.1); }, pitch,
    });
    expect(stub.withCalls).toEqual([{ fn: activations, batch: STUDIO_PITCH_BATCH }]);
    expect(order).toEqual(["separate", "pitch"]);
    expect(result.studio!.track).toBe(track);
    expect(result.note).toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
    expect(reports).toContainEqual([0.5, "melody"]);
  });

  it("empties the audio holder before the pitch step starts, so only the 22.05 kHz vocals live through CREPE", async () => {
    const audio = { left: Float32Array.from(left), right: Float32Array.from(right) };
    const seen: Array<{ left: unknown; right: unknown }> = [];
    const pitch = async () => {
      seen.push({ left: audio.left, right: audio.right });
      return { activations: async (_frames: Float32Array, count: number) => new Float32Array(count * 360), release: async () => undefined };
    };
    const result = await studioVocals(audio, pcm.length, () => undefined, {
      load: loadOf(runtimeReturning(0.2, new Uint8Array(1))), separate: async () => new Float32Array(2 * pcm.length).fill(0.1), pitch,
    });
    expect(seen).toEqual([{ left: undefined, right: undefined }]);
    expect(result.studio!.vocals).toHaveLength(pcm.length);
  });

  it("empties the audio holder when the separation fails, and says there is no audio when it is empty", async () => {
    const audio = { left: Float32Array.from(left), right: Float32Array.from(right) };
    const failed = await studioVocals(audio, pcm.length, () => undefined, { load: loadOf(runtimeReturning(0.2)), separate: async () => { throw new Error("device lost"); } });
    expect(failed.studio).toBeNull();
    expect(audio).toEqual({ left: undefined, right: undefined });
    const empty = await studioVocals(audio, pcm.length, () => undefined, { load: loadOf(runtimeReturning(0.2)) });
    expect(empty).toEqual({ studio: null, note: "Studio stopped (there is no audio to separate); used the standard separator." });
  });

  it("creates the CREPE full session only after the Demucs session has finished releasing", async () => {
    const events: string[] = [];
    stub.track = sungTrack();
    const runtime = runtimeReturning(0.2, new Uint8Array([2]));
    const create = runtime.ort.InferenceSession.create;
    runtime.ort.InferenceSession.create = async (model, options) => {
      const name = model[0] === 2 ? "CREPE full" : "Demucs";
      events.push(`create ${name}`);
      const session = await create(model, options);
      return {
        run: name === "Demucs" ? session.run : async () => ({ activations: new CheckedTensor("float32", new Float32Array(360), [1, 360]) }),
        release: async () => { await new Promise((resolve) => setTimeout(resolve, 10)); events.push(`released ${name}`); },
      };
    };
    await studioVocals({ left, right }, pcm.length, () => undefined, { load: loadOf(runtime) });
    expect(events).toEqual(["create Demucs", "released Demucs", "create CREPE full", "released CREPE full"]);
  });

  it("keeps the Studio vocals and says so when CREPE full cannot start or stops", async () => {
    const runtime = () => runtimeReturning(0.2, new Uint8Array(1));
    const separate = async () => new Float32Array(2 * pcm.length).fill(0.1);
    const failed = await studioVocals({ left, right }, pcm.length, () => undefined, { load: loadOf(runtime()), separate, pitch: async () => { throw new Error("session failed"); } });
    expect(failed.studio!.track).toBeUndefined();
    expect(failed.studio!.vocals).toHaveLength(pcm.length);
    expect(failed.note).toBe("CREPE full stopped (session failed), so the standard pitch tracker was used");
    const release = vi.fn(async () => undefined);
    const midway = await studioVocals({ left, right }, pcm.length, () => undefined, {
      load: loadOf(runtime()), separate,
      pitch: async () => ({ activations: async () => { throw new Error("the GPU was reset"); }, release }),
    });
    expect(midway.studio!.track).toBeUndefined();
    expect(midway.note).toContain("CREPE full stopped (the GPU was reset)");
    expect(release).toHaveBeenCalled();
  });

  it("explains a missing WebGPU in one line and hands the whole song to the standard separator", async () => {
    const { StudioNeedsWebGpu } = await import("../../src/learn/studioSeparate");
    const result = await studioVocals({ left, right }, pcm.length, () => undefined, { load: async () => { throw new StudioNeedsWebGpu("no WebGPU adapter"); } });
    expect(result).toEqual({ studio: null, note: "Studio needs WebGPU (no WebGPU adapter); used the standard separator." });
    const bare = await studioVocals({ left, right }, pcm.length, () => undefined, { load: async () => { throw new StudioNeedsWebGpu(""); } });
    expect(bare.note).toBe("Studio needs WebGPU; used the standard separator.");
  });

  it("falls back to the standard separator, with a one-line reason, when the pack is missing", async () => {
    const result = await studioVocals({ left, right }, pcm.length, () => undefined, { load: async () => { throw new Error("manifest.json unavailable (404)"); }, ...noPitch });
    expect(result).toEqual({ studio: null, note: "Studio stopped (manifest.json unavailable (404)); used the standard separator." });
  });

  it("falls back when the model returns NaN", async () => {
    const result = await studioVocals({ left, right }, pcm.length, () => undefined, { load: loadOf(runtimeReturning(Number.NaN)) });
    expect(result.studio).toBeNull();
    expect(result.note).toContain("the model returned values that are not numbers");
  });

  it("falls back when the model returns silence for audible music", async () => {
    const result = await studioVocals({ left, right }, pcm.length, () => undefined, { load: loadOf(runtimeReturning(0)) });
    expect(result.studio).toBeNull();
    expect(result.note).toContain("silence");
  });

  it("falls back on a thrown non-Error", async () => {
    const result = await studioVocals({ left, right }, pcm.length, () => undefined, { separate: async () => { throw "boom"; }, load: loadOf(runtimeReturning(0.1)) });
    expect(result.note).toBe("Studio stopped (boom); used the standard separator.");
  });
});
