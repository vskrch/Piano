import { frequencyHz, noteName } from "../music/pitch";
import { isAllowedEndpoint } from "./cloudEndpoint";
import { makePracticeMap, type DetectedTone, type TranscriptionResult } from "./transcribe";
import { resample } from "./resample";

/**
 * Optional cloud transcription. The app posts either a mono 16-bit WAV of the recording or, for a
 * YouTube link, a JSON request with the video id, to an endpoint that speaks the `x-piano61-schema: 1`
 * JSON contract, and builds the same practice map from the returned notes, so chords, sections,
 * fingering and review stay local. Any failure falls back to the on-device models.
 */

/** Contract version: bump when the request or response shape changes incompatibly. */
export const CLOUD_SCHEMA = 1;
/** One rate for every upload keeps payloads bounded (~22 kB per audio second). */
export const CLOUD_SAMPLE_RATE = 22_050;
/** A 10-minute melody has far fewer notes than this; a larger payload is a broken or hostile response. */
export const CLOUD_MAX_NOTES = 20_000;
/** Long enough for a 10-minute upload on a slow link, short enough to fall back before the user gives up. */
export const CLOUD_TIMEOUT_MS = 120_000;
/** A video longer than this is outside Song Lab's scope; a larger claim from a service is hostile. */
export const CLOUD_MAX_SECONDS = 1_800;

export interface CloudConfig {
  endpoint: string;
  /** Optional bearer token for a direct service; a server-side proxy should keep the key instead. */
  token?: string;
}

export interface CloudNote {
  midi: number;
  startMs: number;
  durationMs: number;
  velocity: number;
  confidence: number;
}

export interface CloudPayload {
  notes: CloudNote[];
  bpm?: number;
  /** Song length in seconds; the WAV request derives it from the recording, a video request may report it. */
  durationSec?: number;
}

/** Mono 16-bit PCM WAV of the decoded recording, the request body of the contract. */
export function encodeMonoWav(pcm: Float32Array, sampleRate: number): ArrayBuffer {
  const dataSize = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < pcm.length; i++) {
    const sample = Math.max(-1, Math.min(1, pcm[i]!));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

function bad(message: string): never {
  throw new Error(`Cloud transcription: ${message}.`);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Strict response validation: a malformed payload falls back to the on-device analysis instead of a half map. */
export function parseCloudPayload(value: unknown): CloudPayload {
  if (!isObject(value) || !Array.isArray(value.notes)) bad("the response has no notes array");
  if (!value.notes.length) bad("the response has no notes");
  if (value.notes.length > CLOUD_MAX_NOTES) bad(`the response has more than ${CLOUD_MAX_NOTES} notes`);
  const notes = value.notes.map((raw, index): CloudNote => {
    if (!isObject(raw)) bad(`note ${index + 1} is not an object`);
    const { midi, startMs, durationMs } = raw;
    if (typeof midi !== "number" || !Number.isInteger(midi) || midi < 21 || midi > 108) bad(`note ${index + 1} has an invalid midi`);
    if (typeof startMs !== "number" || !Number.isFinite(startMs) || startMs < 0) bad(`note ${index + 1} has an invalid start`);
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) bad(`note ${index + 1} has an invalid duration`);
    const velocity = raw.velocity ?? 90;
    const confidence = raw.confidence ?? 1;
    if (typeof velocity !== "number" || !Number.isFinite(velocity) || velocity < 1 || velocity > 127) bad(`note ${index + 1} has an invalid velocity`);
    if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) bad(`note ${index + 1} has an invalid confidence`);
    return {
      midi,
      startMs: Math.round(startMs),
      durationMs: Math.round(durationMs),
      velocity: Math.round(velocity),
      confidence,
    };
  });
  const bpm = typeof value.bpm === "number" && Number.isFinite(value.bpm) && value.bpm >= 40 && value.bpm <= 300
    ? Math.round(value.bpm) : undefined;
  let durationSec: number | undefined;
  if (value.durationSec !== undefined) {
    if (typeof value.durationSec !== "number" || !Number.isFinite(value.durationSec) || value.durationSec < 0) {
      bad("the response has an invalid duration");
    }
    if (value.durationSec > CLOUD_MAX_SECONDS) bad(`the response claims a song longer than ${CLOUD_MAX_SECONDS / 60} minutes`);
    durationSec = value.durationSec;
  }
  return {
    notes,
    ...(bpm !== undefined ? { bpm } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
  };
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)) || "unknown error";
}

/**
 * Sends the recording to the configured service and turns its notes into the Song Lab result. Resolves
 * only with a complete map; every failure (endpoint, network, status, JSON, malformed notes, timeout,
 * cancel) throws so the caller can run the on-device models instead.
 */
export { isAllowedEndpoint };

function validatedEndpoint(config: CloudConfig): string {
  const endpoint = config.endpoint.trim();
  if (!isAllowedEndpoint(endpoint)) throw new Error("Cloud transcription: the endpoint must be an https URL (or http on localhost).");
  return endpoint;
}

/**
 * Posts one request body and returns the parsed JSON response. Both request modes (a WAV recording
 * and a YouTube video id) share the headers, timeout, cancel relay and status handling, so a service
 * failure always throws the same way and the caller can fall back or explain.
 */
async function postToCloud(
  endpoint: string,
  body: ArrayBuffer | string,
  contentType: string,
  config: CloudConfig,
  signal?: AbortSignal,
): Promise<unknown> {
  const headers: Record<string, string> = {
    "content-type": contentType,
    "x-piano61-schema": String(CLOUD_SCHEMA),
  };
  const token = config.token?.trim();
  if (token) headers.authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Cloud transcription timed out after ${CLOUD_TIMEOUT_MS / 1000} s.`)), CLOUD_TIMEOUT_MS);
  const relay = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relay, { once: true });
  if (signal?.aborted) relay();
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      throw new Error(`Cloud transcription: the request failed (${errorText(error)}).`);
    }
    if (!response.ok) throw new Error(`Cloud transcription: the service answered ${response.status}.`);
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      throw new Error(`Cloud transcription: the response could not be read (${errorText(error)}).`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("Cloud transcription: the service returned invalid JSON.");
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}

function payloadToResult(
  payload: unknown,
  options: { durationSec: number | null; title: string; source: "audio" | "youtube" },
): TranscriptionResult {
  const { notes, bpm, durationSec } = parseCloudPayload(payload);
  // A video response may omit the length; the last note's end is the honest lower bound.
  const seconds = options.durationSec
    ?? durationSec
    ?? notes.reduce((max, note) => Math.max(max, note.startMs + note.durationMs), 0) / 1000;
  const tones: DetectedTone[] = notes.map((note) => ({
    midi: note.midi,
    note: noteName(note.midi),
    hz: frequencyHz(note.midi, 440),
    startMs: note.startMs,
    endMs: note.startMs + note.durationMs,
    durationMs: note.durationMs,
    velocity: note.velocity,
    confidence: note.confidence,
    source: "cloud",
  }));
  const result = makePracticeMap(tones, {
    durationSec: seconds,
    ...(bpm !== undefined ? { bpm } : {}),
    title: options.title,
    source: options.source,
  });
  return { ...result, lead: result.tones, summary: { ...result.summary, melodySource: "cloud" } };
}

/**
 * Sends the recording to the configured service and turns its notes into the Song Lab result. Resolves
 * only with a complete map; every failure (endpoint, network, status, JSON, malformed notes, timeout,
 * cancel) throws so the caller can run the on-device models instead.
 */
export async function transcribeInCloud(
  pcm: Float32Array,
  sampleRate: number,
  title: string,
  config: CloudConfig,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const endpoint = validatedEndpoint(config);
  const mono = sampleRate === CLOUD_SAMPLE_RATE ? pcm : resample(pcm, sampleRate, CLOUD_SAMPLE_RATE);
  const payload = await postToCloud(endpoint, encodeMonoWav(mono, CLOUD_SAMPLE_RATE), "audio/wav", config, signal);
  return payloadToResult(payload, { durationSec: pcm.length / sampleRate, title, source: "audio" });
}

/**
 * Asks the configured service to transcribe a YouTube video by id. The service fetches the audio
 * itself and owns the rights question; the browser cannot take audio from YouTube, so this mode has
 * no on-device fallback. The request is JSON (`{"kind":"youtube","youtubeId":...}`) with the same
 * headers, and the response is the same notes payload as the WAV mode.
 */
export async function transcribeYouTubeInCloud(
  videoId: string,
  title: string,
  config: CloudConfig,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const endpoint = validatedEndpoint(config);
  const payload = await postToCloud(endpoint, JSON.stringify({ kind: "youtube", youtubeId: videoId }), "application/json", config, signal);
  return payloadToResult(payload, { durationSec: null, title, source: "youtube" });
}
