const MAP: Record<string, number> = {
  KeyA: 60,
  KeyW: 61,
  KeyS: 62,
  KeyE: 63,
  KeyD: 64,
  KeyF: 65,
  KeyT: 66,
  KeyG: 67,
  KeyY: 68,
  KeyH: 69,
  KeyU: 70,
  KeyJ: 71,
  KeyK: 72,
};

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!el || typeof el !== "object") return false;
  if (typeof HTMLElement !== "undefined" && !(el instanceof HTMLElement)) return false;
  const candidate = el as { tagName?: unknown; isContentEditable?: unknown };
  const tag = typeof candidate.tagName === "string" ? candidate.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || candidate.isContentEditable === true;
}

export function keyToMidi(code: string, octaveShift: number): number | null {
  const base = MAP[code];
  if (base == null) return null;
  return base + 12 * octaveShift;
}
