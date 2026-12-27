import type { CloudConfig } from "./cloudTranscribe";
import { loadStudioSettings, saveStudioSettings } from "./studioSettings";
import type { TranscriptionResult } from "./transcribe";

/** The on-device model's sample rate: every analysis input is decoded or generated at this rate. */
export const MODEL_SAMPLE_RATE = 22_050;
const SAMPLE_RATE = MODEL_SAMPLE_RATE;
/** Input rate of the Studio separation model. */
const STUDIO_SAMPLE_RATE = 44_100;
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
  | { kind: "file"; pcm: Float32Array<ArrayBuffer>; sampleRate: number; title: string; source?: "audio" | "youtube"; studioL?: Float32Array<ArrayBuffer>; studioR?: Float32Array<ArrayBuffer>; studioSkipped?: string }
  | { kind: "sample"; sampleRate: number; title: string };

/** Analysis stages, in order: separate the voice, follow its melody, then find the instruments' notes. */
export type AnalysisStage = "voice" | "melody" | "notes";
/** What the worker is doing: fetching YouTube audio, loading the models (downloaded on first use), then each analysis stage. */
export type AnalysisStep = "fetch" | "load" | AnalysisStage | "cloud";
/** `reason` says why the on-device AI could not run; it is present only on the "basic" and "sample" fallbacks.
 * `cloudFailure` says why the optional cloud service was not used; the on-device path still transcribed. */
type AnalysisComplete = { result: TranscriptionResult; method: "ai" | "cloud" | "basic" | "sample"; reason?: string; cloudFailure?: string };
export type AnalysisMessage = AnalysisComplete | { progress: number; stage?: AnalysisStep } | { error: string };

/** Options shared by file/sample and YouTube link analysis. */
export interface AnalyzeOptions {
  cloud?: CloudConfig | null;
  /** Tags the resulting map; a fetched YouTube audio file keeps its link as the source. */
  source?: "audio" | "youtube";
  /** Display title for a fetched audio file; defaults to the file name without its extension. */
  title?: string;
}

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

/** Mono 22.05 kHz audio from the file's bytes (which the decoder detaches), and what the rest of the analysis needs of it. */
async function decodeMono(raw: ArrayBuffer): Promise<{ pcm: Float32Array<ArrayBuffer>; sampleRate: number; duration: number }> {
  let audio: AudioBuffer;
  try {
    audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(raw);
  } catch {
    throw new Error("This file could not be decoded. Try an MP3 or WAV recording.");
  }
  const pcm = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! + samples[i]! / audio.numberOfChannels;
  }
  return { pcm, sampleRate: audio.sampleRate, duration: audio.duration };
}

/**
 * The two channels of the file at 44.1 kHz for Studio separation. A mono file returns the same array twice: nothing
 * is copied for it, and the worker can tell. More than two channels use the first two (shortcut: no surround
 * downmix, so a centre-channel voice is lost; upgrade if 5.1 files turn up).
 */
async function decodeStereo(raw: ArrayBuffer): Promise<{ left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }> {
  const wide = await new OfflineAudioContext(1, 1, STUDIO_SAMPLE_RATE).decodeAudioData(raw);
  const left = wide.getChannelData(0).slice();
  return { left, right: wide.numberOfChannels > 1 ? wide.getChannelData(1).slice() : left };
}

/**
 * Crash guard: a tab killed for memory mid-separation cannot say so, so each Studio run leaves a marker in localStorage
 * (`piano61.studio.run.v2.<id>`, `id` random per run) that only the end of its analysis (or the page being hidden: a
 * reload, a service-worker update) clears. A clock cannot tell a live run from a dead one, so each run also holds an
 * exclusive Web Lock named for its id until it finishes; the browser releases a crashed or closed tab's locks. The
 * next run lists the markers and asks `navigator.locks.query()` which locks are held: a marker whose lock is held is a
 * run still going (in this tab or another) and is left alone; any other marker, or one that cannot be read, is a run
 * that never finished.
 */
const RUN_PREFIX = "piano61.studio.run.";
const MARKER_PREFIX = `${RUN_PREFIX}v2.`;
/** Never shipped, but a development machine may hold one: it is a leftover of a run that never finished. */
const LEGACY_MARKER = `${RUN_PREFIX}v1`;
const CRASHED_NOTE = "Studio stopped on this device last time, so it was turned off. You can turn it on again in Song Lab.";

/** Runs a storage call. Storage that is unavailable (private mode, denied) gives `fallback`: the guard is best effort. */
const withStorage = <T>(use: (store: Storage) => T, fallback: T): T => {
  try {
    return use(localStorage);
  } catch {
    return fallback;
  }
};
const lockManager = (): LockManager | undefined => (typeof navigator === "undefined" ? undefined : (navigator.locks as LockManager | undefined));
const markerKeys = (): string[] =>
  withStorage((store) => {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(MARKER_PREFIX) || key === LEGACY_MARKER) keys.push(key);
    }
    return keys;
  }, []);
/** The run id a marker names, or null when it cannot be read (a legacy marker included). */
const markerId = (key: string): string | null => {
  if (!key.startsWith(MARKER_PREFIX)) return null;
  try {
    const marker = JSON.parse(withStorage((store) => store.getItem(key), null) ?? "") as { id?: unknown } | null;
    return typeof marker?.id === "string" ? marker.id : null;
  } catch {
    return null;
  }
};

const studioRunGuard = () => {
  const id = Math.random().toString(36).slice(2);
  const key = `${MARKER_PREFIX}${id}`;
  let started = false;
  let release: (() => void) | undefined;
  const guard = {
    /**
     * Whether an earlier Studio run never finished, and why this could not be told for sure. Removes the markers of
     * runs that never finished. shortcut: without Web Locks (or when `query()` fails) any marker counts as a crash, so
     * a run live in another tab is taken for one; every WebGPU browser has Web Locks, so Studio never runs without;
     * upgrade if Studio ever runs where Web Locks are missing or refused.
     */
    found: async (): Promise<{ crashed: boolean; why?: string }> => {
      const keys = markerKeys();
      if (!keys.length) return { crashed: false };
      let held: Set<string | undefined> | null = null;
      let why: string | undefined;
      const locks = lockManager();
      if (locks) {
        try {
          held = new Set((await locks.query()).held?.map((lock) => lock.name));
        } catch (error) {
          why = error instanceof Error && error.message ? error.message : "the lock query failed";
        }
      }
      let crashed = false;
      for (const stale of keys) {
        const run = markerId(stale);
        if (run !== null && held?.has(`${RUN_PREFIX}${run}`)) continue; // a run still going: not ours to clear
        crashed = true;
        withStorage((store) => store.removeItem(stale), undefined);
      }
      return why ? { crashed, why } : { crashed };
    },
    /** Takes this run's lock (waits for the grant), then writes its marker. Without Web Locks only the marker is written. */
    start: async () => {
      const locks = lockManager();
      if (locks) {
        await new Promise<void>((granted) => {
          const finished = new Promise<void>((resolve) => {
            release = resolve;
          });
          // A request that fails is as good as no Web Locks: the run goes ahead with its marker alone.
          locks.request(`${RUN_PREFIX}${id}`, () => {
            granted();
            return finished;
          }).catch(() => granted());
        });
      }
      withStorage((store) => store.setItem(key, JSON.stringify({ id, startedAt: Date.now() })), undefined);
      started = true;
      globalThis.addEventListener?.("pagehide", guard.finish);
    },
    /** Releases this run's lock and removes this run's marker; any other run's marker is left alone. */
    finish: () => {
      globalThis.removeEventListener?.("pagehide", guard.finish);
      release?.();
      release = undefined;
      if (!started) return;
      started = false;
      withStorage((store) => store.removeItem(key), undefined);
    },
  };
  return guard;
};

/** Whether this browser has WebGPU, which Studio separation needs. `?studioGpu=off` pretends it does not (a test hook). */
const hasWebGpu = () =>
  typeof navigator !== "undefined" && !!(navigator as { gpu?: unknown }).gpu
  && !(typeof location !== "undefined" && new URLSearchParams(location.search).get("studioGpu") === "off");

export async function analyzeSong(
  file: File | null,
  signal: AbortSignal,
  onProgress: (progress: number, stage?: AnalysisStep) => void,
  options?: AnalyzeOptions,
): Promise<AnalysisComplete> {
  const studioRun = studioRunGuard();
  try {
    return await analyze(file, signal, onProgress, options, studioRun);
  } finally {
    studioRun.finish();
  }
}

type FileInput = Extract<AnalysisInput, { kind: "file" }>;

/**
 * Decides whether this run uses Studio separation and, if so, writes the crash marker and takes the second copy of
 * the file's bytes (`copy`): decodeAudioData detaches its input, so the wide decode needs bytes of its own. The
 * marker comes first: the copy and the wide decode are what can run a tablet out of memory. Returns the bytes for
 * `decodeStudio`, or the reason Studio will not run, or neither when it is off.
 */
async function prepareStudio(
  studioRun: ReturnType<typeof studioRunGuard>,
  copy: () => ArrayBuffer | Promise<ArrayBuffer>,
): Promise<{ bytes: ArrayBuffer | null; skipped?: string }> {
  if (!loadStudioSettings().enabled) return { bytes: null };
  const { crashed, why } = await studioRun.found();
  if (crashed) {
    // The last Studio run never finished: this device cannot take it. Turn it off (the learner can turn it on again).
    saveStudioSettings({ enabled: false });
    return { bytes: null, skipped: why ? `${CRASHED_NOTE} (Studio could not check which runs were live: ${why}.)` : CRASHED_NOTE };
  }
  if (!hasWebGpu()) return { bytes: null, skipped: "Studio needs WebGPU; used the standard separator." };
  await studioRun.start();
  try {
    return { bytes: await copy() };
  } catch (error) {
    studioRun.finish(); // out of memory for a second copy of the file: no separation will run
    return { bytes: null, skipped: error instanceof Error && error.message ? error.message : "the wide decode failed" };
  }
}

/**
 * Demucs separates 44.1 kHz audio about 2.6 points better than the 22.05 kHz the other models use, and its two
 * channels better than a mono mix; the browser's own decoder resamples to the context rate, so a second decode at that
 * rate is the cleanest source. Adds the channels (or the reason there are none) to `input`.
 */
async function decodeStudio(
  studio: Awaited<ReturnType<typeof prepareStudio>>,
  input: FileInput,
  studioRun: ReturnType<typeof studioRunGuard>,
): Promise<void> {
  let skipped = studio.skipped;
  if (studio.bytes) {
    try {
      const { left, right } = await decodeStereo(studio.bytes);
      input.studioL = left;
      input.studioR = right;
    } catch (error) {
      skipped = error instanceof Error && error.message ? error.message : "the wide decode failed"; // the worker passes the reason back
      studioRun.finish(); // the analysis goes on the standard path: there is nothing for a crash to be blamed on
    }
  }
  if (skipped) input.studioSkipped = skipped;
}

async function analyze(
  file: File | null,
  signal: AbortSignal,
  onProgress: (progress: number, stage?: AnalysisStep) => void,
  options: AnalyzeOptions | undefined,
  studioRun: ReturnType<typeof studioRunGuard>,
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
    // With a cloud service configured, Studio waits until the cloud has failed: a cloud result needs none of its work.
    const studio = options?.cloud ? { bytes: null } : await prepareStudio(studioRun, () => raw.slice(0));
    const narrow = await decodeMono(raw);
    signal.throwIfAborted();
    if (narrow.duration > SONG_LIMIT_SECONDS) throw new Error(`Trim this recording to ${SONG_LIMIT_SECONDS / 60} minutes or less.`);
    const decoded: FileInput = {
      kind: "file", pcm: narrow.pcm, sampleRate: narrow.sampleRate,
      title: (options?.title?.trim() || file.name.replace(/\.[^.]+$/, "")).slice(0, 120),
      ...(options?.source ? { source: options.source } : {}),
    };
    input = decoded;
    if (!options?.cloud) {
      await decodeStudio(studio, decoded, studioRun);
      signal.throwIfAborted();
    }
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
    if (file) {
      // The cloud failed, so the worker takes the song: Studio's prep starts now (the file's bytes are read afresh, as
      // the first read was detached by the decode).
      await decodeStudio(await prepareStudio(studioRun, () => file.arrayBuffer()), input, studioRun);
      signal.throwIfAborted();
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
    // A mono file's studioL and studioR are one array: its buffer goes once.
    const wide = input.kind === "file" && input.studioL ? [input.studioL.buffer, ...(input.studioR && input.studioR !== input.studioL ? [input.studioR.buffer] : [])] : [];
    worker.postMessage(input, input.kind === "file" ? [input.pcm.buffer, ...wide] : []);
  }).finally(() => {
    if (cancel) signal.removeEventListener("abort", cancel);
    worker.terminate();
  });
  if (!complete.result.program.steps.length) {
    throw new Error("No clear notes found. Try a recording with one instrument and a clear melody.");
  }
  return cloudFailure ? { ...complete, cloudFailure } : complete;
}

/**
 * Transcribes a YouTube video. With a configured cloud service, the service fetches the audio and
 * answers the same notes payload as the WAV mode. Otherwise the local Song Lab helper (Vite dev and
 * preview) fetches the audio over the same origin, and the existing on-device AI pipeline decodes
 * and transcribes it exactly like an uploaded recording.
 */
export async function analyzeYouTube(
  videoId: string,
  title: string,
  signal: AbortSignal,
  onProgress: (progress: number, stage?: AnalysisStep) => void,
  options?: AnalyzeOptions,
): Promise<AnalysisComplete> {
  signal.throwIfAborted();
  if (options?.cloud) {
    onProgress(0.02, "cloud");
    const { transcribeYouTubeInCloud } = await import("./cloudTranscribe");
    const result = await transcribeYouTubeInCloud(videoId, title, options.cloud, signal);
    if (!result.program.steps.length) throw new Error("Cloud transcription: the service returned no playable notes.");
    return { result, method: "cloud" };
  }
  onProgress(0, "fetch");
  const { fetchYouTubeAudio } = await import("./youtubeAudio");
  const audio = await fetchYouTubeAudio(videoId, signal);
  signal.throwIfAborted();
  onProgress(0.05, "fetch");
  // A File carries the fetched bytes through the same decode, Studio prep and worker path as an upload.
  const file = new File([audio.bytes], `${title}.${audio.extension}`, { type: audio.mime });
  return analyzeSong(file, signal, onProgress, { source: "youtube", title });
}
