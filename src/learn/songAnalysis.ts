import type { CloudConfig } from "./cloudTranscribe";
import type { TranscriptionResult } from "./transcribe";

/** The on-device model's sample rate: every analysis input is decoded or generated at this rate. */
export const MODEL_SAMPLE_RATE = 22_050;
const SAMPLE_RATE = MODEL_SAMPLE_RATE;
export const SONG_LIMIT_MB = 100;
/** Decode the whole file only when it is short enough to fit comfortably in a tablet tab. */
export const SONG_LIMIT_SECONDS = 600;
/** If a browser refuses metadata, cap blind decodes far below the OOM ceiling. */
export const SONG_UNKNOWN_DURATION_MB = 12;

/**
 * Reads duration from container metadata without decoding the audio. Returns null when the browser
 * cannot provide it; callers then apply the conservative size cap.
 */
export async function probeMediaDuration(file: File, timeoutMs = 4000): Promise<number | null> {
  if (typeof document === "undefined" || typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const audio = new Audio();
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute("src");
      try {
        audio.load();
      } catch {
        /* detached media element */
      }
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

export type AnalysisInput =
  | { kind: "file"; pcm: Float32Array<ArrayBuffer>; sampleRate: number; title: string }
  | { kind: "sample"; sampleRate: number; title: string };

/** Analysis stages, in order: separate the voice, follow its melody, then find the instruments' notes. */
export type AnalysisStage = "voice" | "melody" | "notes";
/** What the worker is doing: loading the models (downloaded on first use), then each analysis stage. */
export type AnalysisStep = "load" | AnalysisStage | "cloud";
/** `reason` says why the on-device AI could not run; it is present only on the "basic" and "sample" fallbacks.
 * `cloudFailure` says why the optional cloud service was not used; the on-device path still transcribed. */
type AnalysisComplete = { result: TranscriptionResult; method: "ai" | "cloud" | "basic" | "sample"; reason?: string; cloudFailure?: string };
export type AnalysisMessage = AnalysisComplete | { progress: number; stage?: AnalysisStep } | { error: string };

const REASON_MAX = 100;

/** The line Song Lab shows after analysis: which detector made the map, and why when the AI could not run. */
export function analysisMethodText(
  method: AnalysisComplete["method"],
  summary: TranscriptionResult["summary"],
  reason?: string,
  cloudFailure?: string,
): string {
  const short = (text: string) => {
    const clean = text.trim().replace(/\.$/, "");
    return clean.length > REASON_MAX ? `${clean.slice(0, REASON_MAX - 1)}…` : clean;
  };
  if (method === "cloud") return "Transcribed with a cloud service. Its confidence is not calibrated here, so check every phrase by ear.";
  const fallback = cloudFailure
    ? ` Cloud transcription was not used (${short(cloudFailure)}), so this device transcribed the recording.`
    : "";
  const why = reason ? ` (${short(reason)})` : "";
  if (method === "ai") {
    return (summary.vocalModelError
      ? "Transcribed with on-device AI, but the vocal models could not load, so the melody comes from the instruments. Check your connection and analyse again for the sung tune."
      : "Transcribed with on-device AI.") + fallback;
  }
  return method === "basic"
    ? `The on-device AI could not run, so basic note detection was used. It is much less accurate on real songs. Reload the page (or reopen the installed app) and analyse again.${why}${fallback}`
    : `The on-device AI could not run, so the sample used basic note detection; uploaded songs would be much less accurate. Reload the page (or reopen the installed app) and try again.${why}`;
}

export async function analyzeSong(
  file: File | null,
  signal: AbortSignal,
  onProgress: (progress: number, stage?: AnalysisStep) => void,
  options?: { cloud?: CloudConfig | null },
): Promise<AnalysisComplete> {
  signal.throwIfAborted();
  let input: AnalysisInput = { kind: "sample", sampleRate: SAMPLE_RATE, title: "Sample Concert Melody" };
  if (file) {
    if (file.size === 0 || file.size > SONG_LIMIT_MB * 1024 * 1024) {
      throw new Error(`Choose a non-empty audio or video file up to ${SONG_LIMIT_MB} MB.`);
    }
    const duration = await probeMediaDuration(file);
    if (duration != null && duration > SONG_LIMIT_SECONDS) {
      throw new Error(`This recording is longer than ${SONG_LIMIT_SECONDS / 60} minutes. Trim it first.`);
    }
    if (duration == null && file.size > SONG_UNKNOWN_DURATION_MB * 1024 * 1024) {
      throw new Error(`This browser could not read the recording length. Choose a shorter file (under ${SONG_UNKNOWN_DURATION_MB} MB) or trim it first.`);
    }
    const raw = await file.arrayBuffer();
    signal.throwIfAborted();
    let audio: AudioBuffer;
    try {
      audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(raw);
    } catch {
      throw new Error("This file could not be decoded. Try an MP3 or WAV recording.");
    }
    signal.throwIfAborted();
    if (audio.duration > SONG_LIMIT_SECONDS) throw new Error(`Trim this recording to ${SONG_LIMIT_SECONDS / 60} minutes or less.`);
    const length = audio.length;
    const pcm = new Float32Array(length);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const samples = audio.getChannelData(channel);
      for (let i = 0; i < length; i++) pcm[i] = pcm[i]! + samples[i]! / audio.numberOfChannels;
    }
    input = {
      kind: "file", pcm, sampleRate: audio.sampleRate,
      title: file.name.replace(/\.[^.]+$/, "").slice(0, 120),
    };
  }

  let cloudFailure: string | undefined;
  if (input.kind === "file" && options?.cloud) {
    onProgress(0.02, "cloud");
    try {
      const { transcribeInCloud } = await import("./cloudTranscribe");
      const result = await transcribeInCloud(input.pcm, input.sampleRate, input.title, options.cloud, signal);
      if (!result.program.steps.length) throw new Error("Cloud transcription: the service returned no playable notes.");
      return { result, method: "cloud" };
    } catch (error) {
      signal.throwIfAborted();
      cloudFailure = error instanceof Error ? error.message : String(error);
    }
  }

  const worker = new Worker(new URL("./transcribe.worker.ts", import.meta.url), { type: "module" });
  let cancel: (() => void) | undefined;
  const complete = await new Promise<AnalysisComplete>((resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<AnalysisMessage>) => {
      if ("progress" in data) onProgress(data.progress, data.stage);
      else if ("error" in data) reject(new Error(data.error));
      else resolve(data);
    };
    worker.onerror = worker.onmessageerror = () => reject(new Error("Analysis stopped. Try again with a short MP3 or WAV recording."));
    worker.postMessage(input, input.kind === "file" ? [input.pcm.buffer] : []);
  }).finally(() => {
    if (cancel) signal.removeEventListener("abort", cancel);
    worker.terminate();
  });
  if (!complete.result.program.steps.length) {
    throw new Error("No clear notes found. Try a recording with one instrument and a clear melody.");
  }
  return cloudFailure ? { ...complete, cloudFailure } : complete;
}
