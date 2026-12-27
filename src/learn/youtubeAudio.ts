import { isYouTubeId } from "./youtube";

/** Same-origin endpoint served by the local Song Lab helper in Vite dev and preview. */
export const YOUTUBE_AUDIO_PATH = "/__piano61/youtube-audio";
export const YOUTUBE_AUDIO_MAX_BYTES = 24 * 1024 * 1024;
export const YOUTUBE_AUDIO_HELPER_MISSING =
  "This copy of Piano61 has no YouTube audio helper. Run `npm run dev` or `npm run preview` on your computer to transcribe links on-device, or add a cloud transcription service.";

export interface YouTubeAudioData {
  bytes: ArrayBuffer;
  mime: string;
  extension: string;
}

export function youtubeAudioUrl(videoId: string): string {
  return `${YOUTUBE_AUDIO_PATH}?v=${encodeURIComponent(videoId)}`;
}

const cleanMime = (value: string | null): string => (value ?? "").split(";")[0]!.trim().toLowerCase();

const extensionFor = (mime: string): string => {
  if (mime === "audio/mp4" || mime === "audio/x-m4a" || mime === "audio/aac") return "m4a";
  if (mime === "audio/webm") return "webm";
  if (mime === "audio/mpeg") return "mp3";
  return "audio";
};

const errorMessage = async (response: Response): Promise<string | null> => {
  try {
    const payload: unknown = JSON.parse(await response.text());
    const error = typeof payload === "object" && payload !== null ? (payload as { error?: unknown }).error : undefined;
    if (typeof error === "string" && error.trim()) return error.trim();
  } catch {
    /* not JSON */
  }
  return null;
};

/** Fetches the YouTube audio from the local helper and returns its bytes for on-device decoding. */
export async function fetchYouTubeAudio(videoId: string, signal?: AbortSignal): Promise<YouTubeAudioData> {
  if (!isYouTubeId(videoId)) throw new Error("Enter a valid YouTube link.");
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Analysis cancelled.");
  let response: Response;
  try {
    response = await fetch(youtubeAudioUrl(videoId), {
      headers: { accept: "audio/*, application/json" },
      ...(signal ? { signal } : {}),
    });
  } catch {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Analysis cancelled.");
    throw new Error("Could not reach the YouTube audio helper. Run `npm run dev` or `npm run preview` on your computer, or add a cloud transcription service.");
  }
  const mime = cleanMime(response.headers.get("content-type"));
  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message ?? (mime === "application/json" ? `YouTube audio helper answered ${response.status}.` : YOUTUBE_AUDIO_HELPER_MISSING));
  }
  if (!mime.startsWith("audio/")) throw new Error(YOUTUBE_AUDIO_HELPER_MISSING);
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > YOUTUBE_AUDIO_MAX_BYTES) {
    throw new Error("The audio for this YouTube video is too large for Song Lab.");
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await response.arrayBuffer();
  } catch {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("Analysis cancelled.");
    throw new Error("The YouTube audio helper's answer could not be read.");
  }
  if (!bytes.byteLength) throw new Error("The YouTube audio helper returned no audio.");
  if (bytes.byteLength > YOUTUBE_AUDIO_MAX_BYTES) throw new Error("The audio for this YouTube video is too large for Song Lab.");
  return { bytes, mime, extension: extensionFor(mime) };
}

/** Whether this copy of the app is served with the local YouTube audio helper. */
export async function probeYouTubeAudioHelper(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${YOUTUBE_AUDIO_PATH}?probe=1`, {
      headers: { accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    return typeof payload === "object" && payload !== null && (payload as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}
