import { isAllowedEndpoint } from "../learn/cloudEndpoint";
import type { AiConfig } from "../learn/aiReview";

/** The learner's own OpenAI-compatible endpoint for "Ask AI". The key stays in this browser only. */
export type AiSettings = AiConfig;

export const AI_SETTINGS_KEY = "piano61.ai.v1";

const EMPTY: AiSettings = { baseUrl: "", model: "", apiKey: "" };

const browserStorage = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** Stored settings from an earlier visit; anything malformed falls back to empty. */
export function loadAiSettings(storage: Storage | undefined = browserStorage()): AiSettings {
  if (!storage) return { ...EMPTY };
  try {
    const raw = storage.getItem(AI_SETTINGS_KEY);
    if (!raw) return { ...EMPTY };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return { ...EMPTY };
    const record = value as Record<string, unknown>;
    return {
      baseUrl: typeof record.baseUrl === "string" ? record.baseUrl : "",
      model: typeof record.model === "string" ? record.model : "",
      apiKey: typeof record.apiKey === "string" ? record.apiKey : "",
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveAiSettings(settings: AiSettings, storage: Storage | undefined = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode or quota: the settings stay for this session only */
  }
}

export function clearAiSettings(storage: Storage | undefined = browserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AI_SETTINGS_KEY);
  } catch {
    /* storage unavailable: nothing was saved to clear */
  }
}

/** Ask AI is offered only with a usable address and a model; the key is optional (local servers need none). */
export function aiConfigured(settings: AiSettings): boolean {
  return isAllowedEndpoint(settings.baseUrl) && settings.model.trim().length > 0;
}
