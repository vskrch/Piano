import { sha256Hex } from "../engine/decode";
import type { KvStore } from "./store";

export type InstallPhase = "missing" | "staging" | "verifying" | "committed" | "corrupt";

export interface PackPointer {
  packId: string;
  version: string;
  cacheName: string;
  digest: string;
}

export interface InstallJournal {
  packId: string;
  version: string;
  phase: InstallPhase;
  files: string[];
  done: string[];
}

export interface AssetFetcher {
  get(url: string, signal?: AbortSignal): Promise<ArrayBuffer>;
}

export async function verifyAsset(buf: ArrayBuffer, sha256: string, bytes: number): Promise<void> {
  if (buf.byteLength !== bytes) throw new Error(`length mismatch ${buf.byteLength} != ${bytes}`);
  const digest = await sha256Hex(buf);
  if (digest !== sha256) throw new Error("hash mismatch");
}

export async function stagePack(opts: {
  store: KvStore;
  packId: string;
  version: string;
  files: { url: string; sha256: string; bytes: number }[];
  fetcher: AssetFetcher;
  interruptAfter?: number;
  signal?: AbortSignal;
}): Promise<InstallJournal> {
  const prev = await opts.store.get<InstallJournal>("install", `${opts.packId}@${opts.version}`);
  const journal: InstallJournal = prev ?? {
    packId: opts.packId,
    version: opts.version,
    phase: "staging",
    files: opts.files.map((f) => f.url),
    done: [],
  };
  await opts.store.put("install", `${opts.packId}@${opts.version}`, journal);
  let processed = 0;
  for (const file of opts.files) {
    if (journal.done.includes(file.url)) {
      const staged = await opts.store.get<ArrayBuffer>("staging", file.url);
      let reusable = false;
      if (staged instanceof ArrayBuffer) {
        try {
          await verifyAsset(staged, file.sha256, file.bytes);
          reusable = true;
        } catch {
          // A truncated or stale staged copy must be evicted so the resume refetches it.
          await opts.store.delete("staging", file.url).catch(() => undefined);
        }
      }
      if (reusable) continue;
      journal.done = journal.done.filter((u) => u !== file.url);
    }
    if (opts.signal?.aborted) throw new Error("aborted");
    const buf = await opts.fetcher.get(file.url, opts.signal);
    await verifyAsset(buf, file.sha256, file.bytes);
    await opts.store.put("staging", file.url, buf);
    journal.done.push(file.url);
    journal.phase = "verifying";
    await opts.store.put("install", `${opts.packId}@${opts.version}`, journal);
    processed += 1;
    if (opts.interruptAfter != null && processed >= opts.interruptAfter) {
      throw new Error("interrupted");
    }
  }
  journal.phase = "committed";
  const pointer: PackPointer = {
    packId: opts.packId,
    version: opts.version,
    cacheName: `pack-${opts.packId}-${opts.version}`,
    digest: opts.files.map((f) => f.sha256).join(","),
  };
  await opts.store.put("install", `${opts.packId}@${opts.version}`, journal);
  await opts.store.put("pointers", "active", pointer);
  return journal;
}

export async function activePointer(store: KvStore): Promise<PackPointer | null> {
  return store.get<PackPointer>("pointers", "active");
}
