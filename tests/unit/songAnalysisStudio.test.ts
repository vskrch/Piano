import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSong } from "../../src/learn/songAnalysis";
import { STUDIO_SETTINGS_KEY } from "../../src/learn/studioSettings";
import { makePracticeMap } from "../../src/learn/transcribe";

/** A decoded file at the context's own rate: 0.5 s of a constant, so each rate's PCM is recognisable. */
class FakeOfflineAudioContext {
  static rates: number[] = [];
  static failAt: number | null = null;
  static onDecode: ((rate: number) => void) | null = null;
  static channels = 2;
  private readonly rate: number;
  constructor(_channels: number, _length: number, rate: number) {
    this.rate = rate;
    FakeOfflineAudioContext.rates.push(rate);
  }
  async decodeAudioData(raw: ArrayBuffer) {
    if (raw.byteLength === 0) throw new Error("detached buffer");
    FakeOfflineAudioContext.onDecode?.(this.rate);
    if (FakeOfflineAudioContext.failAt === this.rate) throw new Error("decode failed");
    const length = this.rate / 2;
    return {
      sampleRate: this.rate, length, duration: 0.5, numberOfChannels: FakeOfflineAudioContext.channels,
      // the second channel is a little louder, so a swapped or duplicated channel shows
      getChannelData: (channel: number) => new Float32Array(length).fill(this.rate / 100_000 + channel * 0.01),
    };
  }
}

class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: Record<string, unknown> | null = null;
  transfer: unknown[] = [];
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(value: Record<string, unknown>, transfer: unknown[] = []) {
    this.posted = value;
    this.transfer = transfer;
  }
  terminate() {}
}

const stubStorage = (value: string | null) => vi.stubGlobal("localStorage", {
  getItem: (key: string) => (key === STUDIO_SETTINGS_KEY ? value : null),
  setItem: () => undefined,
});

const analyse = async (song = new File([new Uint8Array(2_000)], "song.mp3")) => {
  const pending = analyzeSong(song, new AbortController().signal, () => undefined);
  await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
  const worker = FakeWorker.last!;
  const result = makePracticeMap(
    [{ midi: 60, note: "C4", hz: 261.63, startMs: 0, endMs: 400, durationMs: 400, velocity: 90, confidence: 0.9 }],
    { durationSec: 1, bpm: 120, title: "Local", source: "audio" },
  );
  worker.onmessage?.({ data: { result, method: "ai" } });
  await pending;
  return worker;
};

beforeEach(() => {
  FakeWorker.last = null;
  FakeOfflineAudioContext.rates = [];
  FakeOfflineAudioContext.failAt = null;
  FakeOfflineAudioContext.onDecode = null;
  FakeOfflineAudioContext.channels = 2;
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
  vi.stubGlobal("navigator", { gpu: {} });
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("analyzeSong with Studio separation", () => {
  it("sends only the 22.05 kHz PCM when the pack is off", async () => {
    stubStorage(null);
    const worker = await analyse();
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(Object.keys(worker.posted!).sort()).toEqual(["kind", "pcm", "sampleRate", "title"]);
    expect(worker.posted).toMatchObject({ kind: "file", sampleRate: 22_050, title: "song" });
    expect("studioL" in worker.posted!).toBe(false);
    expect(worker.transfer).toEqual([(worker.posted!.pcm as Float32Array).buffer]);
  });

  it("also decodes at 44.1 kHz and transfers the mono mix and both channels when the pack is on", async () => {
    stubStorage('{"enabled":true}');
    const worker = await analyse();
    expect(FakeOfflineAudioContext.rates).toEqual([22_050, 44_100]);
    const { pcm, studioL, studioR } = worker.posted as { pcm: Float32Array; studioL: Float32Array; studioR: Float32Array };
    expect(pcm.length).toBe(11_025);
    expect(studioL.length).toBe(22_050);
    expect(studioR.length).toBe(22_050);
    expect(studioL).not.toBe(studioR);
    // the mono mix averages the channels; the wide pair keeps them apart, left first
    expect(pcm[0]).toBeCloseTo(0.2205 + 0.005, 5);
    expect(studioL[0]).toBeCloseTo(0.441, 5);
    expect(studioR[0]).toBeCloseTo(0.451, 5);
    expect("studio" in worker.posted!).toBe(false);
    expect(worker.transfer).toEqual([pcm.buffer, studioL.buffer, studioR.buffer]);
  });

  it("passes a mono file's one channel twice, as the same array, and transfers its buffer once", async () => {
    stubStorage('{"enabled":true}');
    FakeOfflineAudioContext.channels = 1;
    const worker = await analyse();
    const { pcm, studioL, studioR } = worker.posted as { pcm: Float32Array; studioL: Float32Array; studioR: Float32Array };
    expect(studioR).toBe(studioL);
    expect(studioL[0]).toBeCloseTo(0.441, 5);
    expect(worker.transfer).toEqual([pcm.buffer, studioL.buffer]);
  });

  it("uses the first two channels of a file with more", async () => {
    stubStorage('{"enabled":true}');
    FakeOfflineAudioContext.channels = 6;
    const { studioL, studioR } = (await analyse()).posted as { studioL: Float32Array; studioR: Float32Array };
    expect([studioL[0], studioR[0]]).toEqual([expect.closeTo(0.441, 5), expect.closeTo(0.451, 5)]);
  });

  it("skips Studio with a one-line reason, before the wide decode, when the browser has no WebGPU", async () => {
    stubStorage('{"enabled":true}');
    for (const hidden of [() => vi.stubGlobal("navigator", {}), () => { vi.stubGlobal("navigator", { gpu: {} }); vi.stubGlobal("location", { search: "?studioGpu=off" }); }]) {
      FakeWorker.last = null;
      FakeOfflineAudioContext.rates = [];
      hidden();
      const worker = await analyse();
      expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
      expect(worker.posted!.studioSkipped).toBe("Studio needs WebGPU; used the standard separator.");
      expect("studioL" in worker.posted!).toBe(false);
    }
  });

  it("falls back to the 22.05 kHz PCM alone when the wide decode fails", async () => {
    stubStorage('{"enabled":true}');
    FakeOfflineAudioContext.failAt = 44_100;
    const worker = await analyse();
    expect(worker.posted).toMatchObject({ kind: "file", sampleRate: 22_050 });
    expect("studioL" in worker.posted!).toBe(false);
    expect(worker.posted!.studioSkipped).toBe("decode failed");
    expect(worker.transfer).toHaveLength(1);
  });

  it("skips the studio PCM, with the reason, when a second copy of the file does not fit in memory", async () => {
    stubStorage('{"enabled":true}');
    const song = new File([new Uint8Array(2_000)], "song.mp3");
    const bytes = new ArrayBuffer(2_000);
    bytes.slice = () => {
      throw new RangeError("Array buffer allocation failed");
    };
    vi.spyOn(song, "arrayBuffer").mockResolvedValue(bytes);
    const worker = await analyse(song);
    expect(FakeOfflineAudioContext.rates).toEqual([22_050]);
    expect(worker.posted).toMatchObject({ kind: "file", sampleRate: 22_050, studioSkipped: "Array buffer allocation failed" });
    expect("studioL" in worker.posted!).toBe(false);
  });

  it("names a generic reason when the wide decode fails without a message", async () => {
    stubStorage('{"enabled":true}');
    FakeOfflineAudioContext.onDecode = (rate) => {
      if (rate === 44_100) throw undefined;
    };
    const worker = await analyse();
    expect(worker.posted!.studioSkipped).toBe("the wide decode failed");
  });

  it("does not add studioSkipped when the pack is on and the wide decode works", async () => {
    stubStorage('{"enabled":true}');
    expect("studioSkipped" in (await analyse()).posted!).toBe(false);
  });

  it("analyses normally when storage throws on read", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => undefined });
    const worker = await analyse();
    expect(Object.keys(worker.posted!).sort()).toEqual(["kind", "pcm", "sampleRate", "title"]);
  });

  it("aborts during the wide decode", async () => {
    stubStorage('{"enabled":true}');
    const controller = new AbortController();
    const pending = analyzeSong(new File([new Uint8Array(2_000)], "song.mp3"), controller.signal, () => undefined);
    FakeOfflineAudioContext.onDecode = (rate) => {
      if (rate === 44_100) controller.abort(new Error("stop"));
    };
    await expect(pending).rejects.toThrow("stop");
    expect(FakeWorker.last).toBeNull();
  });
});
