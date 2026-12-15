import type { PracticeProgram, PracticeStep } from "./lessons";
import { isAllowedEndpoint } from "./cloudEndpoint";
import { phraseEvidence } from "./flagResolve";
import { noteName } from "../music/pitch";

/** A second opinion on one doubtful step, from any OpenAI-compatible chat endpoint the learner supplies. */
export interface AiReview {
  choice: "keep" | "alt" | "ornament" | "cannot-tell";
  /** Present only when choice is "alt": the note the model suggests, 21..108. */
  midi?: number;
  confidence: number;
  reason: string;
}

export interface AiConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

export interface ReviewContext {
  keySignature?: string;
  /** Pitch class of Sa (0 = C) when the song's tonic is known. */
  saPitchClass?: number | null;
}

const WINDOW = 6;
const REASON_MAX = 280;
const TIMEOUT_MS = 60_000;
const MAX_CANDIDATES = 20;
const MAX_BODY_BYTES = 64 * 1024;

const SYSTEM_PROMPT = [
  "You are a music transcription reviewer. A program transcribed a melody from a recording and flagged one note as doubtful.",
  "You cannot hear audio. Judge only from the melodic context in the JSON: the notes before and after, their durations, the key and the flag reason.",
  "Suggest, never decide: a person will listen and choose.",
  'Reply with one JSON object only, no other text: {"choice":"keep"|"alt"|"ornament"|"cannot-tell","midi":<integer 21-108, only when choice is "alt">,"confidence":<0 to 1>,"reason":"<one plain sentence a learner can check by ear>"}.',
  "`repeats` lists other places where the tune around the flagged note follows the same intervals, with the note found there moved to this passage's pitch (flagged: true when that place is itself doubtful), and `noteUse` counts how often each note name is used elsewhere in the tune.",
  "Repeats can differ on purpose, especially at the end of a phrase, so they are evidence, not proof.",
  '"keep" means the flagged note fits; "alt" means another note fits better; "ornament" means it is a slide or grace note around the main note; "cannot-tell" means the context is not enough.',
].join(" ");

const names = (notes: readonly number[]) => notes.map(n => noteName(n));
const beats = (ms: number, bpm: number) => Math.round((ms * bpm) / 600) / 100;
/** Strike pitches keep the true octave that the review card edits; `notes` is folded into the 61 keys. */
const brief = (step: PracticeStep, bpm: number) => ({ notes: names(step.strikes?.map(s => s.midi) ?? step.notes), beats: beats(step.durationMs, bpm) });

/** Chat messages for one flagged step. They carry note names and timings only: no audio, no title, no file name. */
export function buildReviewMessages(program: PracticeProgram, stepIndex: number, ctx: ReviewContext = {}): ChatMessage[] {
  const step = program.steps[stepIndex];
  if (!step) throw new Error("Select a step to review.");
  const features = {
    bpm: program.bpm,
    ...(ctx.keySignature ? { key: ctx.keySignature } : {}),
    ...(ctx.saPitchClass != null ? { sa: noteName(60 + ctx.saPitchClass).replace(/\d+$/, "") } : {}),
    before: program.steps.slice(Math.max(0, stepIndex - WINDOW), stepIndex).map(s => brief(s, program.bpm)),
    flagged: { ...brief(step, program.bpm), ...(step.reviewReason ? { reason: step.reviewReason } : {}) },
    after: program.steps.slice(stepIndex + 1, stepIndex + 1 + WINDOW).map(s => brief(s, program.bpm)),
    ...phraseEvidence(program, stepIndex),
  };
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: JSON.stringify(features) },
  ];
}

/** Balanced {...} slices of the text, one per opening brace, ignoring braces inside strings. */
function objectCandidates(text: string): string[] {
  const found: string[] = [];
  for (let start = text.indexOf("{"); start >= 0 && found.length < MAX_CANDIDATES; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        found.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return found;
}

const CHOICES = ["keep", "alt", "ornament", "cannot-tell"] as const;

function validate(record: Record<string, unknown>): AiReview {
  const choice = CHOICES.find(c => c === record.choice);
  if (!choice) throw new Error("The AI reply had an unknown choice.");
  const confidence = record.confidence;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) {
    throw new Error("The AI reply had a confidence outside 0 to 1.");
  }
  if (typeof record.reason !== "string" || !record.reason.trim()) throw new Error("The AI reply gave no reason.");
  const reason = record.reason.trim().slice(0, REASON_MAX).trim();
  if (choice !== "alt") return { choice, confidence, reason };
  const midi = record.midi;
  if (typeof midi !== "number" || !Number.isInteger(midi) || midi < 21 || midi > 108) {
    throw new Error("The AI suggested a note outside the piano range.");
  }
  return { choice, midi, confidence, reason };
}

/**
 * Validate a model reply strictly. Fences, surrounding prose and a reasoning preamble are tolerated: each `{` is tried
 * in turn and the first object that is a valid review wins. Anything else throws.
 */
export function parseReviewReply(text: string): AiReview {
  const candidates = objectCandidates(text);
  if (!candidates.length) throw new Error("The AI reply had no JSON answer.");
  let failure = new Error("The AI reply was not valid JSON.");
  for (const candidate of candidates) {
    let value: unknown;
    try {
      value = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    try {
      return validate(value as Record<string, unknown>);
    } catch (e) {
      failure = e as Error;
    }
  }
  throw failure;
}

const COMPLETIONS = "/chat/completions";

/** The chat-completions URL for a base address: the path gains /chat/completions and any query (Azure api-version) stays. */
function completionsUrl(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  url.hash = "";
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith(COMPLETIONS) ? path : path + COMPLETIONS;
  return url.toString();
}

const failure = (status: number): string => {
  if (status === 401 || status === 403) return "The key was rejected.";
  if (status === 404) return "Model or URL not found.";
  if (status === 429) return "Rate limited. Try again in a minute.";
  return `The AI service returned an error (HTTP ${status}).`;
};

/** The response text, read in chunks so an oversized body is cancelled as soon as it passes the byte cap. */
async function readCapped(response: Response): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new Error("too large");
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("too large");
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Ask the learner's own OpenAI-compatible endpoint for a second opinion. Throws an Error with a readable message. */
export async function askReviewer(config: AiConfig, messages: ChatMessage[], signal?: AbortSignal): Promise<AiReview> {
  if (!isAllowedEndpoint(config.baseUrl)) throw new Error("Use an https address (http is allowed only on localhost).");
  const url = completionsUrl(config.baseUrl);
  const model = config.model.trim();
  if (!model) throw new Error("Enter a model name.");
  const key = config.apiKey.trim();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  if (new URL(url).hostname === "api.anthropic.com") headers["anthropic-dangerous-direct-browser-access"] = "true";

  const timeout = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeout.abort();
  }, TIMEOUT_MS);
  const relay = () => timeout.abort();
  signal?.addEventListener("abort", relay);
  if (signal?.aborted) relay();
  try {
    let response: Response;
    try {
      response = await fetch(url, { method: "POST", headers, body: JSON.stringify({ model, messages }), redirect: "error", referrerPolicy: "no-referrer", signal: timeout.signal });
    } catch {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (timedOut) throw new Error("The AI service took too long to answer.");
      throw new Error("Couldn't reach the AI service (it may block browser requests).");
    }
    if (!response.ok) throw new Error(failure(response.status));
    let body: unknown;
    try {
      body = JSON.parse(await readCapped(response));
    } catch {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (timedOut) throw new Error("The AI service took too long to answer.");
      throw new Error("The AI service sent a reply this app can't read.");
    }
    const message = (body as { choices?: { message?: { content?: unknown; refusal?: unknown } }[] } | null)?.choices?.[0]?.message;
    const content = Array.isArray(message?.content)
      ? message.content.map(part => (typeof part === "string" ? part : (part as { text?: unknown } | null)?.text)).filter(t => typeof t === "string").join("")
      : message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error(message?.refusal ? "The model declined to answer." : "The AI service sent an empty reply.");
    }
    return parseReviewReply(content);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}
