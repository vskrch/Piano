export interface StorageEstimate {
  usage: number | null;
  quota: number | null;
}

export async function estimateStorage(): Promise<StorageEstimate> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return { usage: null, quota: null };
  try {
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? null, quota: e.quota ?? null };
  } catch {
    return { usage: null, quota: null };
  }
}

export function quotaDecision(opts: {
  estimate: StorageEstimate;
  needed: number;
  pinnedBytes: number;
}): "ok" | "repair" | "deny" {
  if (opts.estimate.quota == null || opts.estimate.usage == null) return "ok";
  const free = opts.estimate.quota - opts.estimate.usage;
  if (opts.needed <= free) return "ok";
  // Space held by pinned packs can be released only if it covers the shortfall.
  if (opts.pinnedBytes > 0 && opts.needed <= free + opts.pinnedBytes) return "repair";
  return "deny";
}

export function cannotEvictTakes(): true {
  return true;
}
