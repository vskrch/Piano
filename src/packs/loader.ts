import { decodeWav, sha256Hex, type WavPcm } from "../engine/decode";
import { validateManifest, type PackManifest } from "./manifest";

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
  const names = Object.keys(manifest.assets);
  const concurrency = 4;
  let idx = 0;
  async function worker(): Promise<void> {
    while (idx < names.length) {
      const name = names[idx++]!;
      const meta = manifest.assets[name]!;
      const assetInit: RequestInit = {};
      if (signal) assetInit.signal = signal;
      const res = await fetch(`${baseUrl}/samples/${name}`, assetInit);
      if (!res.ok) throw new PackLoadError(`asset http ${name} ${res.status}`);
      const buf = await res.arrayBuffer();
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
