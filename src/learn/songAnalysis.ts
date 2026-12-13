import type { TranscriptionResult } from "./transcribe";

/** The on-device model's sample rate: every analysis input is decoded or generated at this rate. */
export const MODEL_SAMPLE_RATE = 22_050;
const SAMPLE_RATE = MODEL_SAMPLE_RATE;
export const SONG_LIMIT_SECONDS = 150;
export const SONG_LIMIT_MB = 100;

export type AnalysisInput =
  | { kind: "file"; pcm: Float32Array<ArrayBuffer>; sampleRate: number; title: string }
  | { kind: "sample"; sampleRate: number; title: string };

type AnalysisComplete = { result: TranscriptionResult; method: "ai" | "basic" | "sample" };
export type AnalysisMessage = AnalysisComplete | { progress: number } | { error: string };

export async function analyzeSong(
  file: File | null,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<AnalysisComplete & { clipped: boolean }> {
  signal.throwIfAborted();
  let input: AnalysisInput = { kind: "sample", sampleRate: SAMPLE_RATE, title: "Sample Concert Melody" };
  let clipped = false;
  if (file) {
    if (file.size === 0 || file.size > SONG_LIMIT_MB * 1024 * 1024) {
      throw new Error(`Choose a non-empty audio or video file up to ${SONG_LIMIT_MB} MB.`);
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
    const length = Math.min(audio.length, SONG_LIMIT_SECONDS * audio.sampleRate);
    clipped = length < audio.length;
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

  const worker = new Worker(new URL("./transcribe.worker.ts", import.meta.url), { type: "module" });
  let cancel: (() => void) | undefined;
  const complete = await new Promise<AnalysisComplete>((resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<AnalysisMessage>) => {
      if ("progress" in data) onProgress(data.progress);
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
  return { ...complete, clipped };
}
