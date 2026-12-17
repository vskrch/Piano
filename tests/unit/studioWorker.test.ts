import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { synthesizeDemoMelodyPcm, makePracticeMap, type TranscriptionResult } from "../../src/learn/transcribe";
import type { StudioAudio, StudioVocals } from "../../src/learn/modelTranscription";

const CRASHED = "Studio stopped on this device last time, so it was turned off. You can turn it on again in Song Lab.";
const pcm = synthesizeDemoMelodyPcm(22_050).pcm;
const wide = new Float32Array(2 * pcm.length);
const wideR = new Float32Array(2 * pcm.length);
const mapOf = (summary: object = {}): TranscriptionResult => {
  const base = makePracticeMap([{ midi: 60, note: "C4", hz: 261.63, startMs: 0, endMs: 400, durationMs: 400, velocity: 90, confidence: 0.9 }], { durationSec: 1, bpm: 120, title: "t", source: "audio" });
  return { ...base, summary: { ...base.summary, ...summary } };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
});

interface Setup {
  studio?: Awaited<ReturnType<typeof import("../../src/learn/modelTranscription").studioVocals>>;
  transcribed?: TranscriptionResult;
  modelsFail?: boolean;
  noPitch?: boolean;
  /** Called inside the analysis step, after the worker has dealt with the wide channels. */
  during?: () => void;
  /** Whether the Studio mock keeps the channels it was given (for the test to read); off, only the worker can keep them alive. */
  keepAudio?: boolean;
}

/** Runs the worker on one message with the models and the Studio step replaced. */
async function run(message: Record<string, unknown>, { studio, transcribed = mapOf(), modelsFail = false, noPitch = false, during, keepAudio = true }: Setup = {}) {
  const posted: Array<Record<string, unknown>> = [];
  const self = { postMessage: (m: Record<string, unknown>) => posted.push(m), onmessage: null as null | ((event: { data: unknown }) => Promise<void>) };
  vi.stubGlobal("self", self);
  const audioAtCall: { left?: Float32Array | undefined; right?: Float32Array | undefined } = {};
  const studioVocals = vi.fn(async (audio: StudioAudio, _length: number, report: (f: number, stage: "load" | "voice" | "melody") => void) => {
    if (keepAudio) {
      audioAtCall.left = audio.left; // the holder is emptied after the call: what it held at the call is kept here
      audioAtCall.right = audio.right;
    }
    report(0.5, "load");
    report(1, "load");
    report(0.5, "voice");
    report(0.5, "melody");
    return studio ?? { studio: null };
  });
  const transcribeWithModel = vi.fn((_pcm: Float32Array, _title: string, _models: unknown, onProgress: (f: number, stage: string) => void, _studio?: StudioVocals) => {
    onProgress(0.9, "notes");
    during?.();
    return transcribed;
  });
  vi.doMock("../../src/learn/modelTranscription", () => ({
    loadSongModels: async () => {
      if (modelsFail) throw new Error("models gone");
      return { vocalError: null, pitch: noPitch ? null : {} };
    },
    transcribeWithModel,
    disposeSongModels: () => undefined,
    studioVocals,
    STUDIO_STAGE_WEIGHTS: { voice: [0, 0.6], melody: [0.6, 0.8], notes: [0.8, 1] },
  }));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await import("../../src/learn/transcribe.worker");
  const data: Record<string, unknown> = { kind: "file", pcm: pcm.slice(), sampleRate: 22_050, title: "t", ...message };
  await self.onmessage!({ data });
  return { data, posted, studioVocals, audioAtCall, transcribeWithModel, done: posted.at(-1) as { result: TranscriptionResult; method: string } };
}

describe("the analysis worker with the Studio pack", () => {
  it("hands both wide channels to the pack and its vocals to the analysis, mapping the progress", async () => {
    const vocals: StudioVocals = { vocals: new Float32Array(pcm.length), engine: "webgpu" };
    const { posted, studioVocals, audioAtCall, transcribeWithModel, done } = await run({ studioL: wide, studioR: wideR }, { studio: { studio: vocals }, transcribed: mapOf({ separation: "studio-webgpu" }) });
    expect(studioVocals.mock.calls[0]![0].left).toBe(wide);
    expect(studioVocals.mock.calls[0]![0].right).toBe(wideR);
    expect(audioAtCall.left).toBe(wide); // and at the moment of the call, not only through the holder afterwards
    expect(audioAtCall.right).toBe(wideR);
    expect(studioVocals.mock.calls[0]![1]).toBe(pcm.length);
    expect(transcribeWithModel.mock.calls[0]![4]).toBe(vocals);
    expect(posted.filter((m) => "progress" in m)).toEqual([
      { progress: 0, stage: "load" }, { progress: 50, stage: "load" }, { progress: 100, stage: "load" }, { progress: 30, stage: "voice" }, { progress: 70, stage: "melody" }, { progress: 90, stage: "notes" },
    ]);
    expect(done.method).toBe("ai");
    expect(done.result.summary.separation).toBe("studio-webgpu");
    expect(done.result.summary).not.toHaveProperty("studioNote");
  });

  it("lets go of the wide message fields before the analysis starts", async () => {
    const message: Record<string, unknown> = { studioL: wide, studioR: wideR };
    const vocals: StudioVocals = { vocals: new Float32Array(pcm.length), engine: "webgpu" };
    const { data } = await run(message, { studio: { studio: vocals } });
    expect(data.studioL).toBeUndefined();
    expect(data.studioR).toBeUndefined();
  });

  it("passes the pack's note on", async () => {
    const vocals: StudioVocals = { vocals: new Float32Array(pcm.length), engine: "webgpu" };
    const { done } = await run({ studioL: wide, studioR: wide }, { studio: { studio: vocals, note: "CREPE full stopped (x), so the standard pitch tracker was used" }, transcribed: mapOf({ separation: "studio-webgpu", pitchModel: "crepe-tiny" }) });
    expect(done.result.summary).toMatchObject({ separation: "studio-webgpu", pitchModel: "crepe-tiny", studioNote: "CREPE full stopped (x), so the standard pitch tracker was used" });
  });

  it("records the standard separator and the reason when the pack did not run", async () => {
    const note = "Studio needs WebGPU (no WebGPU adapter); used the standard separator.";
    const { transcribeWithModel, done } = await run({ studioL: wide, studioR: wideR }, { studio: { studio: null, note } });
    expect(transcribeWithModel.mock.calls[0]![4]).toBeUndefined();
    expect(done.result.summary).toMatchObject({ separation: "standard", studioNote: note });
  });

  it("skips Studio with a note when the standard pitch model did not load", async () => {
    const { studioVocals, transcribeWithModel, done } = await run({ studioL: wide, studioR: wideR }, { noPitch: true });
    expect(studioVocals).not.toHaveBeenCalled();
    expect(transcribeWithModel.mock.calls[0]![4]).toBeUndefined();
    expect(done.result.summary).toMatchObject({ separation: "standard", studioNote: "Studio needs the standard pitch model, which could not load; used the standard separator." });
  });

  it("passes a skip reason through without loading the pack, and keeps the notes as written", async () => {
    const reasons: Array<[string, string]> = [
      ["the wide decode failed", "Studio separation was skipped (the wide decode failed), so the standard separator was used"],
      [CRASHED, CRASHED],
      ["Studio needs WebGPU; used the standard separator.", "Studio needs WebGPU; used the standard separator."],
    ];
    for (const [reason, note] of reasons) {
      vi.resetModules();
      const { studioVocals, done } = await run({ studioSkipped: reason });
      expect(studioVocals).not.toHaveBeenCalled();
      expect(done.result.summary).toMatchObject({ separation: "standard", studioNote: note });
    }
  });

  it("still reports the standard separator and the note when only the basic detector can run", async () => {
    const { done } = await run({ studioL: wide, studioR: wideR, studioSkipped: "ignored" }, { modelsFail: true });
    expect(done.method).toBe("basic");
    expect(done.result.summary).toMatchObject({ separation: "standard", studioNote: expect.stringContaining("ignored") });
  });

  it("changes nothing when the pack was never involved", async () => {
    const transcribed = mapOf();
    const { studioVocals, done } = await run({}, { transcribed });
    expect(studioVocals).not.toHaveBeenCalled();
    expect(done.result).toBe(transcribed);
    expect(done.result.summary).not.toHaveProperty("separation");
    vi.resetModules();
    const basic = await run({}, { modelsFail: true });
    expect(basic.done.result.summary).not.toHaveProperty("separation");
  });

  it("keeps a fetched YouTube recording tagged as a YouTube source", async () => {
    const { done, transcribeWithModel } = await run({ source: "youtube", title: "YouTube video dQw4w9WgXcQ" });
    expect(transcribeWithModel.mock.calls[0]![1]).toBe("YouTube video dQw4w9WgXcQ");
    expect(done.result.program.source).toBe("youtube");
    vi.resetModules();
    const already = await run({ source: "youtube" }, { transcribed: { ...mapOf(), program: { ...mapOf().program, source: "youtube" } } });
    expect(already.done.result.program.source).toBe("youtube");
    vi.resetModules();
    const basic = await run({ source: "youtube" }, { modelsFail: true });
    expect(basic.done.method).toBe("basic");
    expect(basic.done.result.program.source).toBe("youtube");
  });
});

setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc") as () => void;

/** A message with two large wide channels, and weak references to them; made here so that no frame of the test keeps them. */
function watchedMessage() {
  const message: Record<string, unknown> = { studioL: new Float32Array(1 << 20), studioR: new Float32Array(1 << 20) };
  return { message, refs: [new WeakRef(message.studioL as Float32Array), new WeakRef(message.studioR as Float32Array)] };
}

describe("the analysis worker lets go of the wide channels it will not use", () => {
  /** True per channel when it is still reachable, read in the analysis step (a full collection first). */
  async function aliveDuring(setup: Setup) {
    const { message, refs } = watchedMessage();
    await new Promise((resolve) => setTimeout(resolve)); // a WeakRef keeps its target alive until the turn that made it ends
    const seen: boolean[][] = [];
    const alive = () => {
      delete message.studioL; // this test's own references
      delete message.studioR;
      collectGarbage();
      return refs.map((ref) => ref.deref() !== undefined);
    };
    await run(message, { ...setup, during: () => void seen.push(alive()) });
    return seen;
  }

  it("empties the holder when the standard pitch model did not load", async () => {
    const seen = await aliveDuring({ noPitch: true });
    expect(seen).toEqual([[false, false]]);
  });

  it("empties the holder before the basic detector runs", async () => {
    const { message, refs } = watchedMessage();
    await new Promise((resolve) => setTimeout(resolve));
    const seen: boolean[][] = [];
    vi.doMock("../../src/learn/transcribe", async (original) => ({
      ...(await original<typeof import("../../src/learn/transcribe")>()),
      transcribeAudioPcm: () => {
        delete message.studioL;
        delete message.studioR;
        collectGarbage();
        seen.push(refs.map((ref) => ref.deref() !== undefined));
        return mapOf();
      },
    }));
    try {
      const { done } = await run(message, { modelsFail: true });
      expect(done.method).toBe("basic");
    } finally {
      vi.doUnmock("../../src/learn/transcribe");
    }
    expect(seen).toEqual([[false, false]]);
  });

  it("control: the probe sees the channels while the worker still holds them for the pack", async () => {
    const seen = await aliveDuring({ studio: { studio: null }, keepAudio: false });
    expect(seen).toEqual([[true, true]]); // the mocked pack never empties the holder and keeps no copy: only the worker holds both
  });
});
