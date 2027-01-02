import type { JournalChunk } from "../takes/journal";

export type ChunkScheduler = (run: () => void) => number;

/** Collects journal chunks during a frame so a fast take does not write to IndexedDB on every note. */
export function createChunkQueue(
  persist: (chunk: JournalChunk) => Promise<void>,
  schedule: ChunkScheduler = (run) => requestAnimationFrame(run),
) {
  let pending: JournalChunk[] = [];
  let queued = false;
  return {
    push(chunk: JournalChunk): void {
      pending.push(chunk);
      if (queued) return;
      queued = true;
      schedule(() => {
        queued = false;
        const batch = pending;
        pending = [];
        for (const item of batch) void persist(item).catch(() => undefined);
      });
    },
  };
}
