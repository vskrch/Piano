import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { disposeSongModels, loadVocalModels, MODEL_SAMPLE_RATE, recoverInstrumentHooks, recoverVoiceGaps, recoverVoiceOnsets, transcribeWithModel, type SongModels } from "../../src/learn/modelTranscription";
import { makePracticeMap, synthesizeDemoMelodyPcm } from "../../src/learn/transcribe";
import type { DetectedTone } from "../../src/learn/transcribe";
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

it("recovers only corroborated, sparse melodic hooks between sung passages", () => {
  const tone = (midi: number, startMs: number, endMs: number): DetectedTone =>
    ({ midi, startMs, endMs, durationMs: endMs - startMs, confidence: 0.8, note: "", hz: 0, velocity: 90 });
  const voice = [tone(60, 0, 300), tone(64, 2300, 2600)];
  const instruments = [tone(62, 600, 1000), tone(65, 1100, 1500), tone(62, 1600, 2000)];
  const tracker = () => [tone(62, 310, 710), tone(65, 810, 1210), tone(62, 1310, 1710)];
  const pcm = new Float32Array(3000);
  const result = recoverInstrumentHooks(voice, instruments, pcm, 1000, tracker);
  expect(result.map(n => n.midi)).toEqual([60, 62, 65, 62, 64]);
  expect(result.slice(1, 4).every(n => n.inferredLead)).toBe(true);
  expect(recoverInstrumentHooks(voice, instruments, pcm, 1000, () => [])).toEqual(voice);
  expect(recoverInstrumentHooks(voice, [tone(62, 600, 2000)], pcm, 1000, tracker)).toEqual(voice);
  expect(recoverInstrumentHooks(voice, [...instruments, tone(67, 700, 1200)], pcm, 1000, tracker)).toEqual(voice);
  expect(recoverInstrumentHooks([voice[1]!], instruments, pcm, 1000, tracker)).toEqual([voice[1]]);
});

it("recovers bounded gaps only on a track with repeated vocal-instrument agreement", () => {
  const tone = (midi: number, startMs: number, endMs: number): DetectedTone =>
    ({ midi, startMs, endMs, durationMs: endMs - startMs, confidence: 0.8, note: "", hz: 0, velocity: 90 });
  const voice = [tone(60, 0, 300), tone(62, 400, 700), tone(60, 800, 1100), tone(62, 1200, 1500), tone(64, 2300, 2600)];
  const backing = [...voice.slice(0, 4), tone(60, 1600, 1850), tone(62, 1900, 2200)];
  const recovered = recoverVoiceGaps(voice, backing);
  expect(recovered.map(n => n.startMs)).toEqual([0, 400, 800, 1200, 1600, 1900, 2300]);
  expect(recovered.slice(4, 6).every(n => n.inferredLead)).toBe(true);
  expect(backing.every(n => !n.inferredLead)).toBe(true);
  expect(recoverVoiceGaps(voice, backing.slice(4))).toEqual(voice);
  expect(recoverVoiceGaps(voice, [...backing, tone(62, 1700, 1950)])).toEqual(voice);
  expect(recoverVoiceGaps(voice, [...backing.slice(0, 5), tone(62, 1900, 2340)])).toEqual(voice);
  expect(recoverVoiceGaps(voice, [...backing.slice(0, 4), tone(62, 1600, 1800)])).toEqual(voice);
});

it("recovers late voice attacks only from overlapping same-pitch evidence", () => {
  const tone = (midi: number, startMs: number, endMs: number, confidence = 0.8): DetectedTone =>
    ({ midi, startMs, endMs, durationMs: endMs - startMs, confidence, note: "", hz: 0, velocity: 90 });
  const voice = [tone(67, 90, 300), tone(69, 400, 600), tone(72, 868, 1100), tone(72, 1200, 1400)];
  const backing = [tone(67, 2, 280), tone(57, 310, 700), tone(72, 606, 1050), tone(72, 1000, 1400)];
  const recovered = recoverVoiceOnsets(voice, backing);
  expect(recovered.map(n => n.startMs)).toEqual([2, 400, 606, 1200]);
  expect(recovered.map(n => n.endMs)).toEqual([300, 600, 1100, 1400]);
  expect(recovered.map(n => n.durationMs)).toEqual([298, 200, 494, 200]);
  expect(voice[0]!.startMs).toBe(90);
  const map = makePracticeMap([...recovered, ...backing], { durationSec: 2, bpm: 120, title: "Voice", source: "audio" });
  expect(map.program.steps[0]!.strikes?.filter(n => n.midi === 67)).toEqual([
    { midi: 67, startMs: 2, durationMs: 298, velocity: 90 },
  ]);
  expect(recoverVoiceOnsets([tone(67, 400, 600)], [tone(67, 99, 600)])[0]!.startMs).toBe(400);
  expect(recoverVoiceOnsets([tone(67, 400, 600)], [tone(67, 200, 600, 0.49)])[0]!.startMs).toBe(400);
  expect(recoverVoiceOnsets([tone(67, 400, 600)], [tone(67, 200, 499)])[0]!.startMs).toBe(400);
  expect(recoverVoiceOnsets([tone(67, 400, 600)], [tone(67, 360, 600)])[0]!.startMs).toBe(400);
});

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
  it("keeps the recovered vocal release in Full playback", () => {
    stub.voiceShare = 0.5;
    const track = sungTrack();
    for (let i = 0; i < 50; i++) {
      track.midi[i] = i >= 18 && i < 49 ? 60 : Number.NaN;
      track.confidence[i] = i >= 18 && i < 49 ? 0.9 : 0;
    }
    stub.track = track;
    const result = transcribeWithModel(pcm, "Recovered", models, () => undefined);
    const first = result.lead![0]!;
    expect(first.startMs).toBeLessThan(180);
    const strike = result.program.steps.flatMap(s => s.strikes ?? []).find(s => s.midi === 60 && s.startMs === first.startMs);
    expect(strike?.durationMs).toBe(first.durationMs);
  });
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
