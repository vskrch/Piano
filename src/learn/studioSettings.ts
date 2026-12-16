/** Song Lab's optional Studio separation pack (a larger vocal-separation model): off unless the learner turns it on. */
export interface StudioSettings {
  enabled: boolean;
}

export const STUDIO_SETTINGS_KEY = "piano61.studio.v1";

const browserStorage = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** The last choice made in this session, kept even when storage refused it, so the switch and the analysis agree. */
let sessionChoice: boolean | undefined;

/** The saved choice from an earlier visit; anything missing, malformed or unreadable means off. The choice made in
 * this session wins when no storage is passed. */
export function loadStudioSettings(storage?: Storage): StudioSettings {
  if (!storage && sessionChoice !== undefined) return { enabled: sessionChoice };
  try {
    storage ??= browserStorage();
    const raw = storage?.getItem(STUDIO_SETTINGS_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return { enabled: typeof value === "object" && value !== null && (value as Record<string, unknown>).enabled === true };
  } catch {
    return { enabled: false };
  }
}

export function saveStudioSettings(settings: StudioSettings, storage?: Storage): void {
  if (!storage) sessionChoice = settings.enabled;
  storage ??= browserStorage();
  if (!storage) return;
  try {
    storage.setItem(STUDIO_SETTINGS_KEY, JSON.stringify({ enabled: settings.enabled }));
  } catch {
    /* private mode or quota: the choice stays for this session only */
  }
}
