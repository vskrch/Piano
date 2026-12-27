import type { Tuning } from "./detector";

export const LISTEN_KEY = "piano61.listen.v1";

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const DEFAULT_TUNING: Tuning = { transpose: 0, cents: 0 };

/** `localStorage` throws when storage is disabled (private mode, blocked cookies), so absence is a normal answer. */
function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function clean(value: unknown): Tuning {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_TUNING };
  const { transpose, cents } = value as { transpose?: unknown; cents?: unknown };
  const t = typeof transpose === "number" && Number.isFinite(transpose) ? Math.max(-12, Math.min(12, Math.round(transpose))) : 0;
  const c = typeof cents === "number" && Number.isFinite(cents) ? Math.max(-50, Math.min(50, cents)) : 0;
  return { transpose: t, cents: c };
}

export function loadTuning(storage: StorageLike | null = browserStorage()): Tuning {
  if (!storage) return { ...DEFAULT_TUNING };
  try {
    const raw = storage.getItem(LISTEN_KEY);
    return raw === null ? { ...DEFAULT_TUNING } : clean(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_TUNING };
  }
}

/** Returns false when the tuning could not be stored (disabled or full storage). */
export function saveTuning(tuning: Tuning, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(LISTEN_KEY, JSON.stringify(clean(tuning)));
    return true;
  } catch {
    return false;
  }
}
