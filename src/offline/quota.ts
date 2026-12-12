export interface StorageEstimate {
  usage: number | null;
  quota: number | null;
}

export async function estimateStorage(): Promise<StorageEstimate> {
  if (!navigator.storage?.estimate) return { usage: null, quota: null };
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? null, quota: e.quota ?? null };
}

export function quotaDecision(opts: {
  estimate: StorageEstimate;
  needed: number;
  pinnedBytes: number;
}): "ok" | "repair" | "deny" {
  if (opts.estimate.quota == null || opts.estimate.usage == null) return "ok";
  const free = opts.estimate.quota - opts.estimate.usage;
  if (opts.needed <= free) return "ok";
  if (opts.pinnedBytes > 0 && free + 0 >= 0) return "repair";
  return "deny";
}

export function cannotEvictTakes(): true {
  return true;
}
