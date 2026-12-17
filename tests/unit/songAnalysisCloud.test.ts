import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSong, analyzeYouTube } from "../../src/learn/songAnalysis";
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

describe("analyzeYouTube", () => {
  it("fetches the audio from the local helper and transcribes it on-device when no cloud service is set", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new Uint8Array(4_000), { status: 200, headers: { "content-type": "audio/mp4" } }));
    vi.stubGlobal("fetch", fetch);
    const stages: Array<string | undefined> = [];
    const pending = analyzeYouTube("dQw4w9WgXcQ", "YouTube video dQw4w9WgXcQ", new AbortController().signal, (_progress, stage) => stages.push(stage));
    await vi.waitFor(() => expect(FakeWorker.last).not.toBeNull());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe("/__piano61/youtube-audio?v=dQw4w9WgXcQ");
    expect(stages.slice(0, 2)).toEqual(["fetch", "fetch"]);
    expect(FakeWorker.last!.posted).toMatchObject({
      kind: "file",
      title: "YouTube video dQw4w9WgXcQ",
      source: "youtube",
    });
    const youtubeResult = makePracticeMap(
      [{ midi: 60, note: "C4", hz: 261.63, startMs: 0, endMs: 400, durationMs: 400, velocity: 90, confidence: 0.9 }],
      { durationSec: 1, bpm: 120, title: "YouTube video dQw4w9WgXcQ", source: "youtube" },
    );
    FakeWorker.last!.onmessage?.({ data: { result: youtubeResult, method: "ai" } });
    const done = await pending;
    expect(done.method).toBe("ai");
    expect(done.result.program.source).toBe("youtube");
    expect(done.result.program.title).toBe("YouTube video dQw4w9WgXcQ");
  });

  it("reports a missing local helper or its error instead of starting the worker", async () => {
    const fetch = vi.fn(async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(analyzeYouTube("dQw4w9WgXcQ", "Song", new AbortController().signal, () => undefined))
      .rejects.toThrow(/no YouTube audio helper/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(FakeWorker.last).toBeNull();

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "YouTube refused this video." }), {
      status: 502,
      headers: { "content-type": "application/json" },
    })));
    await expect(analyzeYouTube("dQw4w9WgXcQ", "Song", new AbortController().signal, () => undefined, { cloud: null }))
      .rejects.toThrow("YouTube refused this video.");
    expect(FakeWorker.last).toBeNull();
  });

  it("transcribes through the cloud service and reports the cloud stage", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({
      notes: [{ midi: 64, startMs: 0, durationMs: 500 }, { midi: 67, startMs: 600, durationMs: 300 }],
      durationSec: 12,
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const stages: Array<string | undefined> = [];
    const { result, method } = await analyzeYouTube("dQw4w9WgXcQ", "YouTube video dQw4w9WgXcQ", new AbortController().signal, (_progress, stage) => stages.push(stage), {
      cloud: { endpoint: "https://transcribe.example/api" },
    });
    expect(method).toBe("cloud");
    expect(stages).toEqual(["cloud"]);
    expect(result.program.source).toBe("youtube");
    expect(result.program.title).toBe("YouTube video dQw4w9WgXcQ");
    expect(result.summary.durationSec).toBe(12);
    expect(FakeWorker.last).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://transcribe.example/api");
    expect(JSON.parse(init!.body as string)).toEqual({ kind: "youtube", youtubeId: "dQw4w9WgXcQ" });
  });

  it("propagates the service failure instead of falling back to the worker", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 501 })));
    await expect(analyzeYouTube("dQw4w9WgXcQ", "Song", new AbortController().signal, () => undefined, {
      cloud: { endpoint: "https://transcribe.example/api" },
    })).rejects.toThrow(/answered 501/);
    expect(FakeWorker.last).toBeNull();
  });

  it("rejects a cancel before the request is written", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop now"));
    await expect(analyzeYouTube("dQw4w9WgXcQ", "Song", aborted.signal, () => undefined, {
      cloud: { endpoint: "https://transcribe.example/api" },
    })).rejects.toThrow("stop now");
  });
});
