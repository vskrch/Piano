import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeWav } from "../../src/engine/decode";
import { arrangeSong } from "../../src/learn/arrange";
import {
  CLOUD_MAX_NOTES,
  CLOUD_MAX_SECONDS,
  CLOUD_SAMPLE_RATE,
  CLOUD_TIMEOUT_MS,
  encodeMonoWav,
  isAllowedEndpoint,
  parseCloudPayload,
  transcribeInCloud,
  transcribeYouTubeInCloud,
} from "../../src/learn/cloudTranscribe";

const config = { endpoint: "https://transcribe.example/api", token: "secret-token" };

const pcm = (samples = CLOUD_SAMPLE_RATE) => {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) out[i] = Math.sin((2 * Math.PI * 440 * i) / CLOUD_SAMPLE_RATE) * 0.25;
  return out;
};

const payload = (notes: unknown[], bpm?: number) => ({ notes, ...(bpm !== undefined ? { bpm } : {}) });
const note = (extra: Record<string, unknown> = {}) => ({ midi: 60, startMs: 100, durationMs: 400, ...extra });
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const stubFetch = (fn: (url: string, init: RequestInit) => Promise<Response>) => {
  const mock = vi.fn(fn);
  vi.stubGlobal("fetch", mock);
  return mock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("cloud endpoints", () => {
  it("allows https anywhere and http only on loopback", () => {
    expect(isAllowedEndpoint("https://transcribe.example/api")).toBe(true);
    expect(isAllowedEndpoint("https://example.test")).toBe(true);
    expect(isAllowedEndpoint("http://localhost:8787/transcribe")).toBe(true);
    expect(isAllowedEndpoint("http://127.0.0.1:8787")).toBe(true);
    expect(isAllowedEndpoint("http://[::1]:8787")).toBe(true);
    expect(isAllowedEndpoint("http://transcribe.example/api")).toBe(false);
    expect(isAllowedEndpoint("ftp://example.test")).toBe(false);
    expect(isAllowedEndpoint("not a url")).toBe(false);
    expect(isAllowedEndpoint("")).toBe(false);
  });
});

describe("request encoding", () => {
  it("writes a mono 16-bit WAV the decoder reads back", () => {
    const buffer = encodeMonoWav(new Float32Array([0, 0.5, -0.5]), CLOUD_SAMPLE_RATE);
    expect(buffer.byteLength).toBe(44 + 3 * 2);
    const wav = decodeWav(buffer);
    expect(wav.sampleRate).toBe(CLOUD_SAMPLE_RATE);
    expect(wav.channels).toHaveLength(1);
    const samples = wav.channels[0]!;
    expect(Array.from(samples).map((s) => Number(s.toFixed(3)))).toEqual([0, 0.5, -0.5]);
  });

  it("clips samples beyond full scale", () => {
    const wav = decodeWav(encodeMonoWav(new Float32Array([2, -2]), CLOUD_SAMPLE_RATE));
    expect(Array.from(wav.channels[0]!)).toEqual([32767 / 32768, -1]);
  });
});

describe("cloud payload", () => {
  it("accepts notes and defaults, and rounds the bpm when sane", () => {
    const parsed = parseCloudPayload(payload([
      note(),
      note({ midi: 64, startMs: 500, durationMs: 250.4, velocity: 100, confidence: 0.5 }),
    ], 119.6));
    expect(parsed.notes).toEqual([
      { midi: 60, startMs: 100, durationMs: 400, velocity: 90, confidence: 1 },
      { midi: 64, startMs: 500, durationMs: 250, velocity: 100, confidence: 0.5 },
    ]);
    expect(parsed.bpm).toBe(120);
    expect(parseCloudPayload(payload([note()], 900)).bpm).toBeUndefined();
  });

  it("rejects broken payloads instead of building half a map", () => {
    const fail = (value: unknown) => expect(() => parseCloudPayload(value)).toThrow(/Cloud transcription/);
    fail(null);
    fail({ notes: "sixty" });
    fail(payload([]));
    fail(payload(Array.from({ length: CLOUD_MAX_NOTES + 1 }, () => note())));
    fail(payload([42]));
    fail(payload([note({ midi: 20 })]));
    fail(payload([note({ midi: 60.5 })]));
    fail(payload([note({ startMs: -1 })]));
    fail(payload([note({ durationMs: 0 })]));
    fail(payload([note({ velocity: 0 })]));
    fail(payload([note({ confidence: 2 })]));
  });
});

describe("cloud transcription", () => {
  it("posts a mono WAV with auth and builds the practice map from the notes", async () => {
    const fetch = stubFetch(async () => jsonResponse(payload([note({ midi: 60 }), note({ midi: 64, startMs: 600, durationMs: 300 })], 96)));
    const result = await transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Uploaded Song", config);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(config.endpoint);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "content-type": "audio/wav", "x-piano61-schema": "1", authorization: "Bearer secret-token" });
    const body = decodeWav(init.body as ArrayBuffer);
    expect(body.sampleRate).toBe(CLOUD_SAMPLE_RATE);
    expect(body.channels[0]!.length).toBe(CLOUD_SAMPLE_RATE);
    expect(result.summary.melodySource).toBe("cloud");
    expect(result.summary.bpm).toBe(96);
    expect(result.lead?.map((t) => t.midi)).toEqual([60, 64]);
    expect(result.lead?.every((t) => t.source === "cloud")).toBe(true);
    expect(result.program.title).toBe("Uploaded Song");
    expect(result.program.steps.length).toBeGreaterThan(0);
  });

  it("does not flag cloud melody steps as detector disagreement", async () => {
    stubFetch(async () => jsonResponse(payload([note({ midi: 60 }), note({ midi: 64, startMs: 600, durationMs: 300 })])));
    const result = await transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config);
    const easy = arrangeSong(result.program, result.tones, "melody", result.lead);
    expect(easy.steps.map((s) => s.notes[0])).toEqual([60, 64]);
    expect(easy.steps.every((s) => s.reviewReason === undefined)).toBe(true);
  });

  it("resamples to the upload rate and omits the auth header without a token", async () => {
    const fetch = stubFetch(async () => jsonResponse(payload([note()])));
    const fortyEight = new Float32Array(48_000);
    await transcribeInCloud(fortyEight, 48_000, "Song", { endpoint: config.endpoint });
    const [, init] = fetch.mock.calls[0]!;
    expect(init.headers).not.toHaveProperty("authorization");
    expect(Math.abs(decodeWav(init.body as ArrayBuffer).channels[0]!.length - CLOUD_SAMPLE_RATE)).toBeLessThanOrEqual(1);
  });

  it("fails with a readable reason for a bad endpoint, status, JSON or payload", async () => {
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", { endpoint: "http://remote.example" })).rejects.toThrow(/https URL/);
    stubFetch(async () => jsonResponse({}, 500));
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config)).rejects.toThrow(/answered 500/);
    stubFetch(async () => new Response("<html>nope</html>", { status: 200 }));
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config)).rejects.toThrow(/invalid JSON/);
    stubFetch(async () => jsonResponse({ notes: [] }));
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config)).rejects.toThrow(/no notes/);
  });

  it("wraps a network failure", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config)).rejects.toThrow(/request failed \(Failed to fetch\)/);
  });

  it("stops on cancel and times out instead of hanging", async () => {
    const abort = new AbortController();
    abort.abort(new Error("stop now"));
    stubFetch(async () => jsonResponse(payload([note()])));
    await expect(transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config, abort.signal)).rejects.toThrow("stop now");

    vi.useFakeTimers();
    stubFetch((_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    const pending = transcribeInCloud(pcm(), CLOUD_SAMPLE_RATE, "Song", config);
    const assertion = expect(pending).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(CLOUD_TIMEOUT_MS);
    await assertion;
  });
});

describe("cloud youtube mode", () => {
  it("posts the video id as JSON with the schema header and builds the same practice map", async () => {
    const fetch = stubFetch(async () => jsonResponse(payload([note({ midi: 60 }), note({ midi: 67, startMs: 600, durationMs: 300 })], 96)));
    const result = await transcribeYouTubeInCloud("dQw4w9WgXcQ", "YouTube video dQw4w9WgXcQ", config);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(config.endpoint);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "content-type": "application/json", "x-piano61-schema": "1", authorization: "Bearer secret-token" });
    expect(JSON.parse(init.body as string)).toEqual({ kind: "youtube", youtubeId: "dQw4w9WgXcQ" });
    expect(result.program.source).toBe("youtube");
    expect(result.program.title).toBe("YouTube video dQw4w9WgXcQ");
    expect(result.summary.melodySource).toBe("cloud");
    expect(result.summary.bpm).toBe(96);
    expect(result.lead?.map((t) => t.midi)).toEqual([60, 67]);
  });

  it("honours the duration the service reports, and derives it from the last note otherwise", async () => {
    stubFetch(async () => jsonResponse(payload([note({ startMs: 100, durationMs: 400 })], 120)));
    const derived = await transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config);
    expect(derived.summary.durationSec).toBe(0.5);
    stubFetch(async () => jsonResponse({ notes: [note()], durationSec: 42 }));
    const reported = await transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config);
    expect(reported.summary.durationSec).toBe(42);
  });

  it("rejects a broken or impossible duration from the service", () => {
    expect(() => parseCloudPayload({ notes: [note()], durationSec: -1 })).toThrow(/invalid duration/);
    expect(() => parseCloudPayload({ notes: [note()], durationSec: CLOUD_MAX_SECONDS + 1 })).toThrow(/longer than 30 minutes/);
    expect(() => parseCloudPayload({ notes: [note()], durationSec: "42" })).toThrow(/invalid duration/);
  });

  it("fails with a readable reason for a bad endpoint, status, JSON or payload", async () => {
    await expect(transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", { endpoint: "http://remote.example" })).rejects.toThrow(/https URL/);
    stubFetch(async () => jsonResponse({}, 415));
    await expect(transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config)).rejects.toThrow(/answered 415/);
    stubFetch(async () => new Response("<html>nope</html>", { status: 200 }));
    await expect(transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config)).rejects.toThrow(/invalid JSON/);
    stubFetch(async () => jsonResponse({ notes: [] }));
    await expect(transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config)).rejects.toThrow(/no notes/);
  });

  it("stops on cancel like the WAV mode", async () => {
    const abort = new AbortController();
    abort.abort(new Error("stop now"));
    stubFetch(async () => jsonResponse(payload([note()])));
    await expect(transcribeYouTubeInCloud("dQw4w9WgXcQ", "Song", config, abort.signal)).rejects.toThrow("stop now");
  });
});
