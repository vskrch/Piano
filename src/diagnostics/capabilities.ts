export interface CapabilityReport {
  audioContext: boolean;
  pointer: boolean;
  midi: boolean;
  storage: boolean;
  serviceWorker: boolean;
  indexedDB: boolean;
  viewport: { w: number; h: number };
  userAgent: string;
}

export function probeCapabilities(forceMissing: string[] = []): CapabilityReport {
  const missing = new Set(forceMissing);
  return {
    audioContext:
      !missing.has("audio") &&
      (typeof AudioContext !== "undefined" ||
        (typeof window !== "undefined" && typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== "undefined")),
    pointer: !missing.has("pointer") && typeof PointerEvent !== "undefined",
    midi: !missing.has("midi") && typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function",
    storage: !missing.has("storage") && typeof navigator !== "undefined" && typeof navigator.storage !== "undefined",
    serviceWorker: !missing.has("sw") && typeof navigator !== "undefined" && "serviceWorker" in navigator,
    indexedDB: !missing.has("idb") && typeof indexedDB !== "undefined",
    viewport: {
      w: typeof window === "undefined" ? 0 : window.innerWidth,
      h: typeof window === "undefined" ? 0 : window.innerHeight,
    },
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
  };
}

export function forcedMissingFromSearch(search: string): string[] {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const raw = q.get("forceMissing");
  if (!raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export function missingApiMessages(report: CapabilityReport): string[] {
  const msgs: string[] = [];
  if (!report.audioContext) msgs.push("Web Audio is unavailable. This browser cannot produce piano sound.");
  if (!report.pointer) msgs.push("Pointer Events are unavailable. Touch routing will use the compatibility path if present.");
  if (!report.indexedDB) msgs.push("IndexedDB is unavailable. Local takes and preferences cannot persist.");
  if (!report.serviceWorker) msgs.push("Service workers are unavailable. Offline install cannot complete.");
  return msgs;
}
