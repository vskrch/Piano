import { isYouTubeId } from "./youtube";

/**
 * Server-side YouTube audio lookup for the local Song Lab helper (Vite dev/preview middleware).
 * The browser cannot read googlevideo bytes (CORS) or capture the embed player's audio, so the
 * local server resolves the public player response and streams the audio back to the same origin,
 * where the on-device models transcribe it. Only a strict 11-character video id is accepted.
 */

export const YOUTUBE_MAX_SECONDS = 600;
export const YOUTUBE_MAX_AUDIO_BYTES = 24 * 1024 * 1024;
export const YOUTUBE_PLAYER_TIMEOUT_MS = 20_000;
export const YOUTUBE_DOWNLOAD_TIMEOUT_MS = 120_000;

const PLAYER_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
const PLAYER_CLIENTS = [
  {
    id: 92,
    userAgent: "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    context: {
      clientName: "IOS_PRODUCER",
      clientVersion: "0.147.945",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
    },
  },
  {
    id: 101,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    context: {
      clientName: "VISIONOS",
      clientVersion: "1.02",
      deviceMake: "Apple",
      deviceModel: "RealityDevice17,1",
      osName: "visionOS",
      osVersion: "26.5.23O471",
    },
  },
] as const;
const PREFERRED_ITAGS = [140, 139, 251, 250, 249];

export class YouTubeAudioError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "YouTubeAudioError";
    this.status = status;
  }
}

export interface ResolvedYouTubeAudio {
  url: string;
  mime: string;
  extension: "m4a" | "webm";
  title: string;
  durationSec?: number;
  contentLength?: number;
}

export interface DownloadedYouTubeAudio {
  bytes: ArrayBuffer;
  mime: string;
  extension: "m4a" | "webm";
  title: string;
  durationSec?: number;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : null;

const positiveNumber = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
};

const googlevideoUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (host !== "googlevideo.com" && !host.endsWith(".googlevideo.com")) return null;
    return url.toString();
  } catch {
    return null;
  }
};

const errorText = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error)) || "unknown error";

/**
 * Picks a direct audio format from a YouTube player response. Direct URLs only: a ciphered
 * signatureCipher cannot be fetched by this helper. Prefers AAC audio/mp4 (itag 140) at 128 kbps,
 * then the smaller AAC stream, then Opus WebM.
 */
export function parseYouTubeAudioResponse(videoId: string, payload: unknown): ResolvedYouTubeAudio {
  const root = record(payload) ?? {};
  const playability = record(root.playabilityStatus);
  const status = typeof playability?.status === "string" ? playability.status : "OK";
  if (status !== "OK") {
    const reason = typeof playability?.reason === "string" ? playability.reason.trim() : "";
    throw new YouTubeAudioError(`YouTube refused this video${reason ? ` (${reason})` : ""}.`, 502);
  }
  const details = record(root.videoDetails);
  const rawTitle = typeof details?.title === "string" ? details.title.trim() : "";
  const durationSec = positiveNumber(details?.lengthSeconds);
  if (durationSec !== null && durationSec > YOUTUBE_MAX_SECONDS) {
    throw new YouTubeAudioError(`This YouTube video is longer than ${YOUTUBE_MAX_SECONDS / 60} minutes. Choose a shorter video.`, 413);
  }
  const streaming = record(root.streamingData);
  const formats = Array.isArray(streaming?.adaptiveFormats) ? streaming.adaptiveFormats : [];
  const candidates: Array<{ url: string; mime: string; extension: "m4a" | "webm"; itag: number; bitrate: number; contentLength?: number }> = [];
  for (const raw of formats) {
    const format = record(raw);
    if (!format) continue;
    const mime = typeof format.mimeType === "string" ? format.mimeType.split(";")[0]!.trim().toLowerCase() : "";
    if (!mime.startsWith("audio/")) continue;
    const extension = mime === "audio/mp4" ? "m4a" : mime === "audio/webm" ? "webm" : null;
    const url = googlevideoUrl(format.url);
    if (!extension || !url) continue;
    const contentLength = positiveNumber(format.contentLength);
    candidates.push({
      url,
      mime,
      extension,
      itag: typeof format.itag === "number" ? format.itag : -1,
      bitrate: positiveNumber(format.bitrate) ?? 0,
      ...(contentLength !== null ? { contentLength } : {}),
    });
  }
  if (!candidates.length) {
    throw new YouTubeAudioError("YouTube returned no playable audio for this video.", 502);
  }
  const rank = (candidate: (typeof candidates)[number]): number => {
    const preferred = PREFERRED_ITAGS.indexOf(candidate.itag);
    if (preferred >= 0) return 1000 - preferred;
    return candidate.mime === "audio/mp4" ? 500 : 400;
  };
  candidates.sort((a, b) => rank(b) - rank(a) || b.bitrate - a.bitrate || a.itag - b.itag);
  const best = candidates[0]!;
  if (best.contentLength !== undefined && best.contentLength > YOUTUBE_MAX_AUDIO_BYTES) {
    throw new YouTubeAudioError("The audio for this YouTube video is too large for Song Lab.", 413);
  }
  return {
    url: best.url,
    mime: best.mime,
    extension: best.extension,
    title: rawTitle || `YouTube video ${videoId}`,
    ...(durationSec !== null ? { durationSec } : {}),
    ...(best.contentLength !== undefined ? { contentLength: best.contentLength } : {}),
  };
}

const abortReason = (reason: unknown): Error => {
  if (reason instanceof Error) return reason;
  if (typeof reason === "object" && reason !== null && "message" in reason) {
    const message = (reason as { message?: unknown }).message;
    return new YouTubeAudioError(typeof message === "string" && message ? message : "The YouTube request was cancelled.", 499);
  }
  return new YouTubeAudioError(typeof reason === "string" && reason ? reason : "The YouTube request was cancelled.", 499);
};

function timeoutController(timeoutMs: number, timeoutMessage: string, signal?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new YouTubeAudioError(timeoutMessage, 504)), timeoutMs);
  const relay = () => controller.abort(signal?.reason ?? new YouTubeAudioError("The YouTube request was cancelled.", 499));
  signal?.addEventListener("abort", relay, { once: true });
  if (signal?.aborted) relay();
  return {
    controller,
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", relay);
    },
  };
}

/**
 * Resolves a direct audio URL from YouTube's public player response for a strict video id.
 * Tries IOS_PRODUCER first (direct AAC URLs, no signature cipher), then VISIONOS, so a client
 * YouTube refuses or stops returning direct formats for does not end the lookup.
 */
export async function resolveYouTubeAudio(videoId: string, signal?: AbortSignal): Promise<ResolvedYouTubeAudio> {
  if (!isYouTubeId(videoId)) throw new YouTubeAudioError("Enter a valid YouTube link.", 400);
  if (signal?.aborted) throw abortReason(signal.reason);
  const { controller, done } = timeoutController(YOUTUBE_PLAYER_TIMEOUT_MS, "YouTube took too long to answer. Try again.", signal);
  try {
    let failure: YouTubeAudioError | null = null;
    for (const client of PLAYER_CLIENTS) {
      if (controller.signal.aborted) throw abortReason(controller.signal.reason);
      let response: Response;
      try {
        response = await fetch(PLAYER_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": client.userAgent,
            "x-youtube-client-name": String(client.id),
            "x-youtube-client-version": client.context.clientVersion,
            origin: "https://www.youtube.com",
            accept: "application/json",
          },
          body: JSON.stringify({
            context: { client: { ...client.context, hl: "en", gl: "US", timeZone: "UTC", utcOffsetMinutes: 0 } },
            videoId,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) throw abortReason(controller.signal.reason);
        failure = new YouTubeAudioError(`Could not reach YouTube (${errorText(error)}).`, 502);
        continue;
      }
      if (!response.ok) {
        failure = new YouTubeAudioError(`YouTube answered ${response.status}.`, 502);
        continue;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        if (controller.signal.aborted) throw abortReason(controller.signal.reason);
        failure = new YouTubeAudioError("YouTube returned an unreadable answer.", 502);
        continue;
      }
      try {
        return parseYouTubeAudioResponse(videoId, payload);
      } catch (error) {
        if (!(error instanceof YouTubeAudioError)) throw error;
        if (error.status === 413) throw error;
        failure = error;
      }
    }
    throw failure ?? new YouTubeAudioError("YouTube returned no playable audio for this video.", 502);
  } finally {
    done();
  }
}

/** Downloads the selected audio stream in full, bounded by duration and byte limits. */
export async function downloadYouTubeAudio(videoId: string, signal?: AbortSignal): Promise<DownloadedYouTubeAudio> {
  const source = await resolveYouTubeAudio(videoId, signal);
  if (signal?.aborted) throw abortReason(signal.reason);
  const { controller, done } = timeoutController(YOUTUBE_DOWNLOAD_TIMEOUT_MS, "Downloading the YouTube audio took too long. Try again.", signal);
  try {
    if (controller.signal.aborted) throw abortReason(controller.signal.reason);
    let response: Response;
    try {
      response = await fetch(source.url, {
        headers: {
          Range: "bytes=0-",
          "user-agent": PLAYER_CLIENTS[0].userAgent,
          origin: "https://www.youtube.com",
        },
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw abortReason(controller.signal.reason);
      throw new YouTubeAudioError(`Could not download the YouTube audio (${errorText(error)}).`, 502);
    }
    if (!response.ok) throw new YouTubeAudioError(`YouTube's audio server answered ${response.status}.`, 502);
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > YOUTUBE_MAX_AUDIO_BYTES) {
      throw new YouTubeAudioError("The audio for this YouTube video is too large for Song Lab.", 413);
    }
    let bytes: ArrayBuffer;
    try {
      bytes = await response.arrayBuffer();
    } catch (error) {
      if (controller.signal.aborted) throw abortReason(controller.signal.reason);
      throw new YouTubeAudioError(`Could not read the YouTube audio (${errorText(error)}).`, 502);
    }
    if (!bytes.byteLength) throw new YouTubeAudioError("YouTube returned no audio data for this video.", 502);
    if (bytes.byteLength > YOUTUBE_MAX_AUDIO_BYTES) {
      throw new YouTubeAudioError("The audio for this YouTube video is too large for Song Lab.", 413);
    }
    if (source.contentLength !== undefined && bytes.byteLength !== source.contentLength) {
      throw new YouTubeAudioError("YouTube sent an incomplete audio stream. Try again.", 502);
    }
    return {
      bytes,
      mime: source.mime,
      extension: source.extension,
      title: source.title,
      ...(source.durationSec !== undefined ? { durationSec: source.durationSec } : {}),
    };
  } finally {
    done();
  }
}
