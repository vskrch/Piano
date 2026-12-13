/**
 * Safe numeric input sanitizers so NaN, Infinity, or out-of-range form inputs
 * can never reach Web Audio AudioParams or pitch math.
 */
export function clampInt(raw: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

export function clampFloat(raw: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, raw));
}
