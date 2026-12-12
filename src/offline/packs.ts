export type InstallState = "missing" | "downloading" | "installed" | "corrupt";

export async function stagePack(urls: string[], cacheName: string): Promise<InstallState> {
  const cache = await caches.open(cacheName);
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) return "corrupt";
    await cache.put(url, res.clone());
  }
  return "installed";
}
