import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { disposeSongModels, loadVocalModels, MODEL_SAMPLE_RATE, transcribeWithModel, type SongModels } from "../../src/learn/modelTranscription";
import { synthesizeDemoMelodyPcm } from "../../src/learn/transcribe";
import type { PitchTrack } from "../../src/learn/vocalPitch";
import { loadModels } from "../songModels";

// The networks have their own parity tests (songModels.test.ts); here they are fixed so the routing is under test.
const stub = vi.hoisted(() => ({
  voiceShare: 0.5,
  track: null as PitchTrack | null,
  fetchError: null as Error | null,
  pitchError: null as Error | null,
  separator: { dispose: () => undefined },
}));
vi.mock("../../src/learn/weights", async (original) => ({
  ...await original<typeof import("../../src/learn/weights")>(),
  fetchWeights: async () => {
    if (stub.fetchError) throw stub.fetchError;
    return new Map();
  },
}));
vi.mock("../../src/learn/separate", async (original) => ({
  ...await original<typeof import("../../src/learn/separate")>(),
  createSeparator: () => stub.separator,
  separateVocals: (_sep: unknown, pcm: Float32Array, onProgress: (f: number) => void) => {
    onProgress(1);
    return pcm.map((s) => s * stub.voiceShare);
  },
}));
vi.mock("../../src/learn/vocalPitch", async (original) => ({
  ...await original<typeof import("../../src/learn/vocalPitch")>(),
  createPitchModel: () => {
    if (stub.pitchError) throw stub.pitchError;
    return { dispose: () => undefined };
  },
  trackPitch: (_model: unknown, _vocals: Float32Array, _rate: number, onProgress: (f: number) => void) => {
    onProgress(1);
    return stub.track;
  },
}));

const { pcm } = synthesizeDemoMelodyPcm(MODEL_SAMPLE_RATE);
const frames = Math.floor(pcm.length / MODEL_SAMPLE_RATE / 0.01);
const TUNE = [67, 69, 71, 72, 71, 69, 67, 65, 64, 62];

/** A sung tune at a 10 ms hop: 400 ms notes with 100 ms breaths, the whole recording through. */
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
  models = await loadModels();
});
afterAll(() => disposeSongModels(models));

describe("Song Lab routing", () => {
  it("takes the tune from the separated voice and the chords from the accompaniment", () => {
    stub.voiceShare = 0.5;
    stub.track = sungTrack();
    const progress: Array<[number, string]> = [];
    const result = transcribeWithModel(pcm, "Sung", models, (f, stage) => progress.push([f, stage]));
    expect(result.summary.melodySource).toBe("voice");
    expect(result.summary.tuningCents).toBe(0);
    expect(result.lead?.map((t) => t.midi)).toEqual(TUNE.slice(0, result.lead!.length));
    expect(result.lead!.length).toBeGreaterThanOrEqual(8);
    expect(result.tones.filter((t) => t.source === "voice")).toEqual(result.lead);
    expect(result.tones.some((t) => t.source !== "voice")).toBe(true);
    expect([...new Set(progress.map(([, stage]) => stage))]).toEqual(["voice", "melody", "notes"]);
    expect(progress.every(([f], i) => i === 0 || f >= progress[i - 1]![0])).toBe(true);
    expect(progress.at(-1)![0]).toBe(1);
  });

  it("keeps every note for the tune when nothing is sung", () => {
    stub.voiceShare = 0.01;
    stub.track = sungTrack();
    const result = transcribeWithModel(pcm, "Instrumental", models, () => undefined);
    expect(result.summary.melodySource).not.toBe("voice");
    expect(result.tones.some((t) => t.source === "voice")).toBe(false);
    expect(result.summary.tuningCents).toBeUndefined();
  });
});

describe("Song Lab vocal model loading", () => {
  afterEach(() => {
    stub.fetchError = null;
    stub.pitchError = null;
    stub.separator = { dispose: () => undefined };
  });

  it("returns no vocal pair and the reason when a weight download fails", async () => {
    stub.fetchError = new Error("HTTP 404");
    const vocal = await loadVocalModels();
    expect(vocal.separator).toBeNull();
    expect(vocal.pitch).toBeNull();
    expect(vocal.error).toContain("HTTP 404");
  });

  it("still reports an error when the failure has an empty message", async () => {
    stub.fetchError = new Error("");
    const vocal = await loadVocalModels();
    expect(vocal.error).not.toBe("");
    expect(vocal.error).toBeTruthy();
  });

  it("frees the separator when the pitch model cannot be built", async () => {
    const dispose = vi.fn();
    stub.separator = { dispose };
    stub.pitchError = new Error("bad tensor shape");
    const vocal = await loadVocalModels();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(vocal.separator).toBeNull();
    expect(vocal.pitch).toBeNull();
    expect(vocal.error).toContain("bad tensor shape");
  });

  it("loads both models with no error when nothing fails", async () => {
    const vocal = await loadVocalModels();
    expect(vocal.separator).toBe(stub.separator);
    expect(vocal.pitch).not.toBeNull();
    expect(vocal.error).toBeNull();
  });

  it("reports the missing vocal models in the summary and spends the whole progress range on the notes", () => {
    const progress: number[] = [];
    const result = transcribeWithModel(pcm, "Offline", { ...models, separator: null, pitch: null, vocalError: "x" }, (f) => progress.push(f));
    expect(result.summary.vocalModelError).toBe("x");
    expect(result.summary.melodySource).not.toBe("voice");
    expect(progress[0]).toBeLessThan(0.1);
    expect(progress.at(-1)).toBe(1);
  });
});
