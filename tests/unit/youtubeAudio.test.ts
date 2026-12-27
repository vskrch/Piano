import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchYouTubeAudio,
  probeYouTubeAudioHelper,
  YOUTUBE_AUDIO_HELPER_MISSING,
  YOUTUBE_AUDIO_MAX_BYTES,
  YOUTUBE_AUDIO_PATH,
  youtubeAudioUrl,
} from "../../src/learn/youtubeAudio";

const ID = "dQw4w9WgXcQ";
const stubFetch = (fn: (url: string, init?: RequestInit) => Promise<Response>) => {
  const mock = vi.fn(fn);
  vi.stubGlobal("fetch", mock);
  return mock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchYouTubeAudio", () => {
  it("requests the same-origin helper and returns the audio bytes and extension", async () => {
    const fetch = stubFetch(async () => new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "audio/mp4; codecs=mp4a.40.2", "content-length": "3" },
    }));
    const audio = await fetchYouTubeAudio(ID);
    expect(youtubeAudioUrl(ID)).toBe(`${YOUTUBE_AUDIO_PATH}?v=${ID}`);
    expect(fetch.mock.calls[0]![0]).toBe(`${YOUTUBE_AUDIO_PATH}?v=${ID}`);
    expect(fetch.mock.calls[0]![1]?.headers).toEqual({ accept: "audio/*, application/json" });
    expect(Array.from(new Uint8Array(audio.bytes))).toEqual([1, 2, 3]);
    expect(audio.mime).toBe("audio/mp4");
    expect(audio.extension).toBe("m4a");

    for (const [mime, extension] of [["audio/webm", "webm"], ["audio/mpeg", "mp3"], ["audio/ogg", "audio"]] as const) {
      stubFetch(async () => new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": mime } }));
      expect((await fetchYouTubeAudio(ID)).extension).toBe(extension);
    }
  });

  it("validates the id and ignores an already aborted request", async () => {
    const fetch = stubFetch(async () => new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "audio/mp4" } }));
    await expect(fetchYouTubeAudio("nope")).rejects.toThrow("Enter a valid YouTube link.");
    expect(fetch).not.toHaveBeenCalled();
    const aborted = new AbortController();
    aborted.abort(new Error("stop now"));
    await expect(fetchYouTubeAudio(ID, aborted.signal)).rejects.toThrow("stop now");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("surfaces the helper's error message and falls back for non-JSON failures", async () => {
    stubFetch(async () => new Response(JSON.stringify({ error: "YouTube refused this video." }), {
      status: 502,
      headers: { "content-type": "application/json" },
    }));
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow("YouTube refused this video.");

    stubFetch(async () => new Response(JSON.stringify({}), { status: 500, headers: { "content-type": "application/json" } }));
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/answered 500/);

    stubFetch(async () => new Response("<html>not found</html>", { status: 404, headers: { "content-type": "text/html" } }));
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(YOUTUBE_AUDIO_HELPER_MISSING);

    stubFetch(async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(YOUTUBE_AUDIO_HELPER_MISSING);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "audio/mp4" }),
      arrayBuffer: async () => ({ byteLength: 0 }) as ArrayBuffer,
    }) as unknown as Response);
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/returned no audio/);
  });

  it("reports unreachable helpers, oversized audio and unreadable bodies", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/Could not reach the YouTube audio helper/);

    stubFetch(async () => new Response(new Uint8Array([1]), {
      status: 200,
      headers: { "content-type": "audio/mp4", "content-length": String(YOUTUBE_AUDIO_MAX_BYTES + 1) },
    }));
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/too large/);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "audio/mp4" }),
      arrayBuffer: async () => ({ byteLength: YOUTUBE_AUDIO_MAX_BYTES + 1 }) as ArrayBuffer,
    }) as unknown as Response);
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/too large/);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "audio/mp4" }),
      arrayBuffer: async () => {
        throw new Error("body gone");
      },
    }) as unknown as Response);
    await expect(fetchYouTubeAudio(ID)).rejects.toThrow(/could not be read/);
  });

  it("propagates cancel while reaching the helper or reading its body", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop request"));
    const pre = stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(fetchYouTubeAudio(ID, aborted.signal)).rejects.toThrow("stop request");
    expect(pre).not.toHaveBeenCalled();
    const called = new AbortController();
    stubFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
      called.abort(new Error("stop fetch"));
      if (init?.signal?.aborted) reject(init.signal.reason);
      else init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    await expect(fetchYouTubeAudio(ID, called.signal)).rejects.toThrow("stop fetch");

    const reading = new AbortController();
    stubFetch(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "audio/mp4" }),
      arrayBuffer: async () => {
        reading.abort(new Error("stop body"));
        throw new Error("body gone");
      },
    }) as unknown as Response);
    await expect(fetchYouTubeAudio(ID, reading.signal)).rejects.toThrow("stop body");
  });
});

describe("probeYouTubeAudioHelper", () => {
  it("reports the helper present only when its probe answers ok", async () => {
    const fetch = stubFetch(async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    expect(await probeYouTubeAudioHelper()).toBe(true);
    expect(fetch.mock.calls[0]![0]).toBe(`${YOUTUBE_AUDIO_PATH}?probe=1`);
    stubFetch(async () => new Response(JSON.stringify({ ok: false }), { status: 200, headers: { "content-type": "application/json" } }));
    expect(await probeYouTubeAudioHelper()).toBe(false);
    stubFetch(async () => new Response("no", { status: 404, headers: { "content-type": "text/plain" } }));
    expect(await probeYouTubeAudioHelper()).toBe(false);
    stubFetch(async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await probeYouTubeAudioHelper()).toBe(false);
    stubFetch(async () => {
      throw new TypeError("offline");
    });
    expect(await probeYouTubeAudioHelper()).toBe(false);
  });
});
