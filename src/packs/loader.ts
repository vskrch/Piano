import { decodeWav, sha256Hex, type WavPcm } from "../engine/decode";
import { activeRangeAssets, validateManifest, type PackManifest } from "./manifest";

export interface LoadedPack {
  manifest: PackManifest;
  samples: Map<string, WavPcm>;
  bytesResident: number;
}

export class PackLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackLoadError";
  }
}

export async function loadPack(
  baseUrl: string,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<LoadedPack> {
  const manInit: RequestInit = { cache: "no-cache" };
  if (signal) manInit.signal = signal;
  const manRes = await fetch(`${baseUrl}/manifest.json`, manInit);
  if (!manRes.ok) throw new PackLoadError(`manifest http ${manRes.status}`);
  const manifest = validateManifest(await manRes.json());
  const samples = new Map<string, WavPcm>();
  let bytesResident = 0;
  const names = activeRangeAssets(manifest);
  const concurrency = 8;
  let idx = 0;
  async function fetchAssetWithRetry(url: string): Promise<ArrayBuffer> {
    const assetInit: RequestInit = {};
    if (signal) assetInit.signal = signal;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw new PackLoadError("aborted");
      try {
        const res = await fetch(url, assetInit);
        if (!res.ok) throw new PackLoadError(`asset http ${res.status}`);
        return await res.arrayBuffer();
      } catch (e) {
        lastErr = e;
        if (signal?.aborted) throw new PackLoadError("aborted");
      }
    }
    throw lastErr instanceof Error ? lastErr : new PackLoadError(String(lastErr));
  }

  async function worker(): Promise<void> {
    while (idx < names.length) {
      const name = names[idx++]!;
      const meta = manifest.assets[name]!;
      const buf = await fetchAssetWithRetry(`${baseUrl}/samples/${name}`);
      if (signal?.aborted) throw new PackLoadError("aborted");
      if (buf.byteLength !== meta.bytes) throw new PackLoadError(`length mismatch ${name}`);
      const digest = await sha256Hex(buf);
      if (digest !== meta.sha256) throw new PackLoadError(`hash mismatch ${name}`);
      const pcm = decodeWav(buf);
      if (pcm.sampleRate !== meta.sample_rate || pcm.frames !== meta.frames || pcm.channels.length !== meta.channels) {
        throw new PackLoadError(`wav meta mismatch ${name}`);
      }
      samples.set(name, pcm);
      bytesResident += pcm.frames * pcm.channels.length * 4;
      onProgress?.(samples.size, names.length);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { manifest, samples, bytesResident };
}
