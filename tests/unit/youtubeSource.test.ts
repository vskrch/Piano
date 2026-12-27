import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadYouTubeAudio,
  parseYouTubeAudioResponse,
  resolveYouTubeAudio,
  YOUTUBE_DOWNLOAD_TIMEOUT_MS,
  YOUTUBE_MAX_AUDIO_BYTES,
  YOUTUBE_MAX_SECONDS,
  YOUTUBE_PLAYER_TIMEOUT_MS,
} from "../../src/learn/youtubeSource";

const ID = "dQw4w9WgXcQ";
const AUDIO_URL = "https://rr1---sn-abcd.googlevideo.com/videoplayback?expire=1&id=o-test";
const PLAYER_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";

const format = (extra: Record<string, unknown> = {}) => ({
  itag: 140,
  mimeType: 'audio/mp4; codecs="mp4a.40.2"',
  url: AUDIO_URL,
  bitrate: 130_000,
  contentLength: "1000",
  ...extra,
});

const player = (extra: Record<string, unknown> = {}) => ({
  playabilityStatus: { status: "OK" },
  videoDetails: { title: "Test Song", lengthSeconds: "213" },
  streamingData: { adaptiveFormats: [format()] },
  ...extra,
});

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stubFetch = (fn: (url: string, init?: RequestInit) => Promise<Response>) => {
  const mock = vi.fn(fn);
  vi.stubGlobal("fetch", mock);
  return mock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("parseYouTubeAudioResponse", () => {
  it("picks the direct AAC audio stream and reads title, length and size", () => {
    const parsed = parseYouTubeAudioResponse(ID, player({
      streamingData: {
        adaptiveFormats: [
          { itag: 137, mimeType: 'video/mp4; codecs="avc1"', url: "https://rr1---sn.googlevideo.com/videoplayback?v=1" },
          format({ itag: 251, mimeType: 'audio/webm; codecs="opus"', url: "https://rr2---sn.googlevideo.com/videoplayback?a=2", bitrate: 136_000, contentLength: "2000" }),
          format({ itag: 139, contentLength: "900", bitrate: 50_000 }),
          format(),
        ],
      },
    }));
    expect(parsed).toEqual({
      url: AUDIO_URL,
      mime: "audio/mp4",
      extension: "m4a",
      title: "Test Song",
      durationSec: 213,
      contentLength: 1000,
    });
  });

  it("falls back to Opus WebM, the highest bitrate, and a generic title", () => {
    const webm = parseYouTubeAudioResponse(ID, player({
      videoDetails: {},
      streamingData: {
        adaptiveFormats: [
          format({ itag: 251, mimeType: "audio/webm", url: "https://rr1---sn.googlevideo.com/videoplayback?b=1", bitrate: 130_000, contentLength: undefined }),
          format({ itag: 250, mimeType: "audio/webm", url: "https://rr2---sn.googlevideo.com/videoplayback?b=2", bitrate: 70_000 }),
        ],
      },
    }));
    expect(webm).toEqual({
      url: "https://rr1---sn.googlevideo.com/videoplayback?b=1",
      mime: "audio/webm",
      extension: "webm",
      title: `YouTube video ${ID}`,
    });
    const unknown = parseYouTubeAudioResponse(ID, player({
      streamingData: {
        adaptiveFormats: [
          format({ itag: 999, mimeType: "audio/ogg", url: "https://rr1---sn.googlevideo.com/videoplayback?o=1" }),
          format({ itag: 998, mimeType: "audio/mp4", url: "https://rr1---sn.googlevideo.com/videoplayback?m=1", bitrate: 100_000, contentLength: 900 }),
          format({ itag: 997, mimeType: "audio/mp4", url: "https://rr1---sn.googlevideo.com/videoplayback?m=2", bitrate: 200_000, contentLength: 900 }),
        ],
      },
    }));
    expect(unknown.url).toMatch(/m=2$/);
    expect(unknown.mime).toBe("audio/mp4");
  });

  it("ignores ciphered, non-audio and off-host URLs", () => {
    const fail = (formats: unknown[]) => expect(() => parseYouTubeAudioResponse(ID, player({ streamingData: { adaptiveFormats: formats } }))).toThrow(/no playable audio/);
    fail([
      format({ url: undefined, signatureCipher: "cipher" }),
      format({ url: "https://evil.example/videoplayback" }),
      format({ url: "http://rr1---sn.googlevideo.com/videoplayback" }),
      format({ url: "https://rr1---sn.googlevideo.com:8443/videoplayback" }),
      format({ url: "https://user:pass@rr1---sn.googlevideo.com/videoplayback" }),
      format({ mimeType: 'video/mp4; codecs="avc1"' }),
      "not a format",
    ]);
    fail([]);
    expect(() => parseYouTubeAudioResponse(ID, null)).toThrow(/no playable audio/);
  });

  it("reports YouTube refusals, long videos and oversized audio", () => {
    expect(() => parseYouTubeAudioResponse(ID, player({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } })))
      .toThrow(/YouTube refused this video \(Sign in to confirm you're not a bot\)\./);
    expect(() => parseYouTubeAudioResponse(ID, player({ playabilityStatus: { status: "ERROR" } }))).toThrow(/YouTube refused this video\./);
    expect(() => parseYouTubeAudioResponse(ID, player({ videoDetails: { title: "Long", lengthSeconds: YOUTUBE_MAX_SECONDS + 1 } })))
      .toThrow(/longer than 10 minutes/);
    expect(() => parseYouTubeAudioResponse(ID, player({ streamingData: { adaptiveFormats: [format({ contentLength: String(YOUTUBE_MAX_AUDIO_BYTES + 1) })] } })))
      .toThrow(/too large/);
    expect(() => parseYouTubeAudioResponse(ID, player({ playabilityStatus: undefined, videoDetails: { title: "No status", lengthSeconds: "0" } })))
      .not.toThrow();
  });
});

describe("resolveYouTubeAudio", () => {
  it("validates the id and posts the player request", async () => {
    const fetch = stubFetch(async () => jsonResponse(player()));
    await expect(resolveYouTubeAudio("short")).rejects.toThrow(/valid YouTube link/);
    expect(fetch).not.toHaveBeenCalled();
    const resolved = await resolveYouTubeAudio(ID);
    expect(resolved.mime).toBe("audio/mp4");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(PLAYER_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      "content-type": "application/json",
      "x-youtube-client-name": "92",
      "x-youtube-client-version": "0.147.945",
    });
    const body = JSON.parse(init?.body as string) as { videoId: string; context: { client: { clientName: string } } };
    expect(body.videoId).toBe(ID);
    expect(body.context.client.clientName).toBe("IOS_PRODUCER");
  });

  it("falls back to the second player client when the first is refused", async () => {
    let call = 0;
    const fetch = stubFetch(async () => {
      call += 1;
      return call === 1
        ? jsonResponse(player({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } }))
        : jsonResponse(player());
    });
    const resolved = await resolveYouTubeAudio(ID);
    expect(resolved.mime).toBe("audio/mp4");
    expect(fetch).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetch.mock.calls[1]![1]?.body as string) as { context: { client: { clientName: string } } };
    expect(second.context.client.clientName).toBe("VISIONOS");
  });

  it("stops after a terminal length refusal without asking another client", async () => {
    const fetch = stubFetch(async () => jsonResponse(player({ videoDetails: { title: "Long", lengthSeconds: String(YOUTUBE_MAX_SECONDS + 1) } })));
    await expect(resolveYouTubeAudio(ID)).rejects.toThrow(/longer than 10 minutes/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports network, status and JSON failures readably", async () => {
    stubFetch(async () => {
      throw new TypeError("offline");
    });
    await expect(resolveYouTubeAudio(ID)).rejects.toThrow(/Could not reach YouTube \(offline\)\./);
    stubFetch(async () => jsonResponse({}, 503));
    await expect(resolveYouTubeAudio(ID)).rejects.toThrow(/YouTube answered 503\./);
    stubFetch(async () => new Response("<html>nope</html>", { status: 200 }));
    await expect(resolveYouTubeAudio(ID)).rejects.toThrow(/unreadable answer/);
  });

  it("stops on cancel and times out instead of hanging", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop now"));
    const fetch = stubFetch(async () => jsonResponse(player()));
    await expect(resolveYouTubeAudio(ID, aborted.signal)).rejects.toThrow("stop now");
    expect(fetch).not.toHaveBeenCalled();

    const during = new AbortController();
    stubFetch((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    const pending = resolveYouTubeAudio(ID, during.signal);
    await Promise.resolve();
    during.abort(new Error("cancel resolve"));
    await expect(pending).rejects.toThrow("cancel resolve");

    vi.useFakeTimers();
    stubFetch((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    const timed = resolveYouTubeAudio(ID);
    const assertion = expect(timed).rejects.toThrow(/took too long/);
    await vi.advanceTimersByTimeAsync(YOUTUBE_PLAYER_TIMEOUT_MS);
    await assertion;
  });

  it("treats an abort while reading the player answer as a cancel", async () => {
    const during = new AbortController();
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: () => new Promise<never>((_resolve, reject) => {
        during.signal.addEventListener("abort", () => reject(new Error("read stopped")));
      }),
    }) as unknown as Response);
    const pending = resolveYouTubeAudio(ID, during.signal);
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    during.abort(new Error("stop read"));
    await expect(pending).rejects.toThrow("stop read");
  });
});

describe("downloadYouTubeAudio", () => {
  it("downloads the audio stream with an open range and checks its length", async () => {
    const fetch = stubFetch(async (url) => {
      if (url === PLAYER_URL) return jsonResponse(player({ streamingData: { adaptiveFormats: [format({ contentLength: "4" })] } }));
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 206, headers: { "content-length": "4", "content-type": "audio/mp4" } });
    });
    const downloaded = await downloadYouTubeAudio(ID);
    expect(Array.from(new Uint8Array(downloaded.bytes))).toEqual([1, 2, 3, 4]);
    expect(downloaded).toMatchObject({ mime: "audio/mp4", extension: "m4a", title: "Test Song", durationSec: 213 });
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe(AUDIO_URL);
    expect(init?.headers).toMatchObject({ Range: "bytes=0-" });
  });

  it("rejects a bad audio answer, a truncated stream and an unreadable body", async () => {
    let call = 0;
    stubFetch(async () => (++call === 1 ? jsonResponse(player()) : jsonResponse({}, 403)));
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/YouTube's audio server answered 403\./);

    call = 0;
    stubFetch(async () => (++call === 1
      ? jsonResponse(player({ streamingData: { adaptiveFormats: [format({ contentLength: "10" })] } }))
      : new Response(new Uint8Array([1, 2]), { status: 206 })));
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/incomplete audio stream/);

    call = 0;
    stubFetch(async () => (++call === 1
      ? jsonResponse(player({ streamingData: { adaptiveFormats: [format({ contentLength: "4" })] } }))
      : new Response(new Uint8Array(0), { status: 206 })));
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/no audio data/);

    call = 0;
    stubFetch(async () => (++call === 1
      ? jsonResponse(player())
      : {
        ok: true,
        status: 206,
        headers: new Headers(),
        arrayBuffer: async () => {
          throw new Error("body broke");
        },
      }) as unknown as Response);
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/Could not read the YouTube audio \(body broke\)\./);

    call = 0;
    stubFetch(async () => (++call === 1 ? jsonResponse(player()) : Promise.reject(new TypeError("socket closed"))));
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/Could not download the YouTube audio \(socket closed\)\./);
  });

  it("rejects oversized audio from the declared or actual length", async () => {
    let call = 0;
    stubFetch(async () => (++call === 1
      ? jsonResponse(player({ streamingData: { adaptiveFormats: [format({ contentLength: "1" })] } }))
      : new Response(new Uint8Array([1]), { status: 206, headers: { "content-length": String(YOUTUBE_MAX_AUDIO_BYTES + 1) } })));
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/too large/);

    call = 0;
    stubFetch(async () => (++call === 1
      ? jsonResponse(player({ streamingData: { adaptiveFormats: [format({ contentLength: undefined })] } }))
      : {
        ok: true,
        status: 206,
        headers: new Headers(),
        arrayBuffer: async () => ({ byteLength: YOUTUBE_MAX_AUDIO_BYTES + 1 }) as ArrayBuffer,
      }) as unknown as Response);
    await expect(downloadYouTubeAudio(ID)).rejects.toThrow(/too large/);
  });

  it("propagates cancel and times out during the audio download", async () => {
    const during = new AbortController();
    let call = 0;
    stubFetch(async (_url, init) => {
      if (++call === 1) return jsonResponse(player());
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    });
    const pending = downloadYouTubeAudio(ID, during.signal);
    await vi.waitFor(() => expect(call).toBe(2));
    during.abort(new Error("stop download"));
    await expect(pending).rejects.toThrow("stop download");

    call = 0;
    vi.useFakeTimers();
    stubFetch(async (_url, init) => {
      if (++call === 1) return jsonResponse(player());
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });
    });
    const timed = downloadYouTubeAudio(ID);
    const assertion = expect(timed).rejects.toThrow(/took too long/);
    await vi.advanceTimersByTimeAsync(YOUTUBE_DOWNLOAD_TIMEOUT_MS);
    await assertion;
  });

  it("does not start a download when the signal is already aborted", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop first"));
    const fetch = vi.fn(async () => jsonResponse(player()));
    vi.stubGlobal("fetch", fetch);
    await expect(downloadYouTubeAudio(ID, aborted.signal)).rejects.toThrow("stop first");
    expect(fetch).not.toHaveBeenCalled();
  });
});
