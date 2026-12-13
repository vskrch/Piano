export type InstallState = "missing" | "downloading" | "installed" | "corrupt";

/** Must match CONTENT in public/sw.js, which caches /packs/ and /models/ responses. */
export const CONTENT_CACHE = "piano61-content-v1";

export async function stagePack(urls: string[], cacheName: string): Promise<InstallState> {
  const cache = await caches.open(cacheName);
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) return "corrupt";
    await cache.put(url, res.clone());
  }
  return "installed";
}

/**
 * Deletes cached sample files of a pack that its current manifest no longer lists, so a pack update does not
 * leave the previous version's audio occupying storage. Returns how many entries were removed.
 */
export async function pruneStalePackSamples(
  storage: CacheStorage | undefined,
  packUrl: string,
  liveAssets: Iterable<string>,
): Promise<number> {
  if (!storage) return 0;
  const cache = await storage.open(CONTENT_CACHE);
  const keep = new Set(liveAssets);
  const prefix = `${packUrl.replace(/\/$/, "")}/samples/`;
  let removed = 0;
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(prefix)) continue;
    if (keep.has(path.slice(prefix.length))) continue;
    if (await cache.delete(request)) removed += 1;
  }
  return removed;
}

/** Whether an optional pack (such as the local full-length development pack) is actually served. */
export async function packAvailable(packUrl: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetcher(`${packUrl.replace(/\/$/, "")}/manifest.json`, { method: "HEAD", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}
