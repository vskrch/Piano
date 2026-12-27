import { isAllowedEndpoint } from "../learn/cloudEndpoint";
import type { CloudConfig } from "../learn/cloudTranscribe";

/** Song Lab's optional cloud transcription: off unless the learner turns it on and confirms the upload. */
export interface CloudSettings {
  endpoint: string;
  /** Optional bearer token. It stays in this browser only; a hosted proxy should keep the key instead. */
  token: string;
  enabled: boolean;
  consent: boolean;
}

export const CLOUD_SETTINGS_KEY = "piano61.cloud.v1";

const EMPTY: CloudSettings = { endpoint: "", token: "", enabled: false, consent: false };

const browserStorage = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** Stored settings from an earlier visit; anything malformed falls back to off. */
export function loadCloudSettings(storage: Storage | undefined = browserStorage()): CloudSettings {
  if (!storage) return { ...EMPTY };
  try {
    const raw = storage.getItem(CLOUD_SETTINGS_KEY);
    if (!raw) return { ...EMPTY };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return { ...EMPTY };
    const record = value as Record<string, unknown>;
    return {
      endpoint: typeof record.endpoint === "string" ? record.endpoint : "",
      token: typeof record.token === "string" ? record.token : "",
      enabled: record.enabled === true,
      consent: record.consent === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveCloudSettings(settings: CloudSettings, storage: Storage | undefined = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(CLOUD_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode or quota: the settings stay for this session only */
  }
}

/** The config to use for this analysis, or null to stay on-device. */
export function cloudConfig(settings: CloudSettings): CloudConfig | null {
  if (!settings.enabled || !settings.consent) return null;
  if (!isAllowedEndpoint(settings.endpoint)) return null;
  const token = settings.token.trim();
  return { endpoint: settings.endpoint.trim(), ...(token ? { token } : {}) };
}
