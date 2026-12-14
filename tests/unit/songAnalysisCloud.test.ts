import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSong } from "../../src/learn/songAnalysis";
import { makePracticeMap, type TranscriptionResult } from "../../src/learn/transcribe";

class FakeAudioBuffer {
  readonly sampleRate = 48_000;
  readonly length = 24_000;
  readonly duration = 0.5;
  readonly numberOfChannels = 1;
  getChannelData() {
    return new Float32Array(this.length);
  }
}

class FakeOfflineAudioContext {
  constructor(..._args: unknown[]) {}
  async decodeAudioData(_raw: ArrayBuffer) {
    return new FakeAudioBuffer();
  }
}

class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: unknown = null;
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(value: unknown) {
    this.posted = value;
  }
  terminate() {
    this.terminated = true;
  }
}

const localResult = (): TranscriptionResult => makePracticeMap(
  [{ midi: 60, note: "C4", hz: 261.63, startMs: 0, endMs: 400, durationMs: 400, velocity: 90, confidence: 0.9 }],
  { durationSec: 1, bpm: 120, title: "Local", source: "audio" },
);

const file = () => new File([new Uint8Array(2_000)], "song.mp3");
const complete = () => ({ result: localResult(), method: "ai" as const });

beforeEach(() => {
  FakeWorker.last = null;
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("analyzeSong cloud route", () => {
  it("uses the cloud result when the service answers, without starting the worker", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      notes: [{ midi: 64, startMs: 0, durationMs: 500 }, { midi: 67, startMs: 600, durationMs: 300 }],
    }), { status: 200 })));
    const controller = new AbortController();
    const stages: string[] = [];
    const result = await analyzeSong(file(), controller.signal, (_progress, stage) => stages.push(stage ?? "notes"), {
      cloud: { endpoint: "https://transcribe.example/api" },
    });
    expect(result.method).toBe("cloud");
    expect(result.result.summary.melodySource).toBe("cloud");
    expect(result.result.program.steps.length).toBe(2);
    expect(FakeWorker.last).toBeNull();
    expect(stages).toContain("cloud");
  });

  it("falls back to the on-device worker and says why the cloud was skipped", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const controller = new AbortController();
    const pending = analyzeSong(file(), controller.signal, () => undefined, {
      cloud: { endpoint: "https://transcribe.example/api" },
    });
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    FakeWorker.last!.onmessage?.({ data: complete() });
    const result = await pending;
    expect(result.method).toBe("ai");
    expect(result.cloudFailure).toContain("Failed to fetch");
    expect(FakeWorker.last!.posted).toMatchObject({ kind: "file", title: "song" });
  });

  it("falls back when the cloud returns no usable notes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notes: [] }), { status: 200 })));
    const pending = analyzeSong(file(), new AbortController().signal, () => undefined, {
      cloud: { endpoint: "https://transcribe.example/api" },
    });
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    FakeWorker.last!.onmessage?.({ data: complete() });
    const result = await pending;
    expect(result.method).toBe("ai");
    expect(result.cloudFailure).toContain("no notes");
  });

  it("stays entirely on-device without a cloud config, and for the built-in sample", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const pendingFile = analyzeSong(file(), new AbortController().signal, () => undefined);
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    FakeWorker.last!.onmessage?.({ data: complete() });
    await pendingFile;
    expect(fetch).not.toHaveBeenCalled();

    FakeWorker.last = null;
    const pendingSample = analyzeSong(null, new AbortController().signal, () => undefined, {
      cloud: { endpoint: "https://transcribe.example/api" },
    });
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    FakeWorker.last!.onmessage?.({ data: { ...complete(), method: "sample" } });
    const sample = await pendingSample;
    expect(sample.method).toBe("sample");
    expect(sample.cloudFailure).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects when the learner cancels, before or during the upload", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop now"));
    await expect(analyzeSong(file(), aborted.signal, () => undefined, { cloud: { endpoint: "https://transcribe.example/api" } }))
      .rejects.toThrow("stop now");

    const during = new AbortController();
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })));
    const pending = analyzeSong(file(), during.signal, () => undefined, { cloud: { endpoint: "https://transcribe.example/api" } });
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    during.abort(new Error("cancel upload"));
    await expect(pending).rejects.toThrow("cancel upload");
  });
});
