import { useEffect, useRef, useState } from "react";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import { askReviewer, buildReviewMessages, type AiReview } from "../learn/aiReview";
import { isAllowedEndpoint } from "../learn/cloudEndpoint";
import { noteName } from "../music/pitch";
import { aiConfigured, clearAiSettings, loadAiSettings, saveAiSettings, type AiSettings } from "./aiSettings";

interface Props {
  program: PracticeProgram;
  step: PracticeStep;
  /** True once the learner has played the original recording from this card. */
  heard: boolean;
  /** Offered only when the suggestion can replace the step's single note. */
  canUse: boolean;
  /** Pitch class of Sa (0 = C) when known; sent with the key as context. */
  saPitchClass?: number | null | undefined;
  onUse: (midi: number) => void;
}

const percent = (confidence: number) => `${Math.round(confidence * 100)}% sure`;

function describe(review: AiReview): string {
  if (review.choice === "alt" && review.midi !== undefined) {
    return `AI suggests ${noteName(review.midi)} · ${percent(review.confidence)} — ${review.reason}`;
  }
  if (review.choice === "keep") return `AI thinks this note is right — ${review.reason}`;
  if (review.choice === "ornament") return `AI thinks this is an ornament, so keep the main note — ${review.reason}`;
  return `AI can't tell — ${review.reason}`;
}

/** Optional second opinion on a flagged note. It only suggests: the learner hears the step first and decides. */
export function AskAi({ program, step, heard, canUse, saPitchClass, onUse }: Props) {
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());
  const [draft, setDraft] = useState<AiSettings>(settings);
  const [settingsNote, setSettingsNote] = useState("");
  const [review, setReview] = useState<AiReview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const ask = async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setReview(null);
    try {
      const messages = buildReviewMessages(program, step.index, { keySignature: program.keySignature, saPitchClass: saPitchClass ?? null });
      setReview(await askReviewer(settings, messages, controller.signal));
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "The AI could not answer.");
    } finally {
      if (pending.current === controller) setBusy(false);
    }
  };

  const save = () => {
    pending.current?.abort();
    if (!isAllowedEndpoint(draft.baseUrl) || !draft.model.trim()) {
      setSettingsNote("Enter an https base URL (http is allowed on localhost) and a model name.");
      return;
    }
    const next = { baseUrl: draft.baseUrl.trim(), model: draft.model.trim(), apiKey: draft.apiKey.trim() };
    saveAiSettings(next);
    setSettings(next);
    setDraft(next);
    setSettingsNote("Saved on this device.");
  };

  const clear = () => {
    pending.current?.abort();
    clearAiSettings();
    const empty = { baseUrl: "", model: "", apiKey: "" };
    setSettings(empty);
    setDraft(empty);
    setReview(null);
    setError("");
    setSettingsNote("Cleared.");
  };

  const suggestion = review?.choice === "alt" ? review.midi : undefined;
  const offered = aiConfigured(settings) && Boolean(step.reviewReason);
  return (
    <>
      {offered && (
        <>
          <button type="button" disabled={!heard || busy} onClick={ask}>{busy ? "Asking…" : "Ask AI"}</button>
          {!heard && <span className="muted-inline">Play the original here first, then ask.</span>}
          <span className="ai-result" aria-live="polite">
            {review && describe(review)}
            {error && <span role="alert">{error}</span>}
          </span>
          {suggestion !== undefined && canUse && (
            <button type="button" onClick={() => onUse(suggestion)}>Use {noteName(suggestion)}</button>
          )}
        </>
      )}
      <details className="cloud-settings ai-settings">
        <summary>AI helper settings</summary>
        <div className="cloud-settings-body">
          <label>Base URL
            <input type="url" value={draft.baseUrl} placeholder="https://api.openai.com/v1" autoComplete="off"
              onChange={e => setDraft({ ...draft, baseUrl: e.target.value })} />
          </label>
          <label>Model
            <input type="text" value={draft.model} placeholder="gpt-4o-mini, claude-opus-5-5 or llama3.2" autoComplete="off"
              onChange={e => setDraft({ ...draft, model: e.target.value })} />
          </label>
          <label>API key
            <input type="password" value={draft.apiKey} placeholder="Optional for local servers" autoComplete="off"
              onChange={e => setDraft({ ...draft, apiKey: e.target.value })} />
          </label>
          <button type="button" onClick={save}>Save</button>
          <button type="button" onClick={clear}>Clear</button>
          <small>
            Works with any OpenAI-compatible service, for example https://api.openai.com/v1, https://api.anthropic.com/v1 or
            http://localhost:11434/v1. Sends note names and timings, never audio or the song title. Your key stays on this
            device; use a key with a spending limit.
          </small>
          <span role="status">{settingsNote}</span>
        </div>
      </details>
    </>
  );
}
