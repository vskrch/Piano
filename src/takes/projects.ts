import { TakeJournal, type JournalChunk, type TakeEvent } from "./journal";
import type { KvStore } from "../offline/store";

export interface TakeRecord {
  id: string;
  name: string;
  created: number;
  packId: string;
  packVersion: string;
  bpm: number;
  events: TakeEvent[];
}

export interface ProjectFile {
  schema: 1;
  takes: TakeRecord[];
}

export async function saveTake(store: KvStore, take: TakeRecord): Promise<void> {
  await store.put("takes", take.id, take);
}

/** Removes the crash-recovery chunks that belong to a take already saved in full. */
export async function clearTakeChunks(store: KvStore, takeId: string): Promise<void> {
  const chunks = await store.list<JournalChunk>("chunks");
  await Promise.all(
    chunks
      .filter((chunk) => chunk?.takeId === takeId)
      .map((chunk) => store.delete("chunks", `${chunk.takeId}:${chunk.index}`)),
  );
}

/**
 * Recovers committed chunks left by a crash mid-take. A take whose full record already exists is
 * not duplicated; its leftover chunks are simply removed.
 */
export async function recoverTakes(store: KvStore): Promise<number> {
  const chunks = await store.list<JournalChunk>("chunks");
  if (!chunks.length) return 0;
  const groups = new Map<string, JournalChunk[]>();
  for (const chunk of chunks) {
    if (!chunk || typeof chunk.takeId !== "string" || !Number.isFinite(chunk.index) || !Array.isArray(chunk.events)) continue;
    const list = groups.get(chunk.takeId) ?? [];
    list.push(chunk);
    groups.set(chunk.takeId, list);
  }
  if (!groups.size) return 0;
  const existing = new Set((await listTakes(store)).map((take) => take.id));
  let recovered = 0;
  for (const [takeId, group] of groups) {
    const events = new TakeJournal().recover(group);
    if (events.length && !existing.has(takeId)) {
      await saveTake(store, {
        id: takeId,
        name: "Recovered take",
        created: Date.now(),
        packId: "unknown",
        packVersion: "?",
        bpm: 120,
        events,
      });
      recovered += 1;
    }
    await Promise.all(group.map((chunk) => store.delete("chunks", `${chunk.takeId}:${chunk.index}`)));
  }
  return recovered;
}

export async function listTakes(store: KvStore): Promise<TakeRecord[]> {
  const rows = await store.list<TakeRecord>("takes");
  return rows.sort((a, b) => b.created - a.created);
}

export async function deleteTake(store: KvStore, id: string, confirmed: boolean): Promise<void> {
  if (!confirmed) throw new Error("delete requires confirmation");
  await store.delete("takes", id);
  // A crash between saving and clearing chunks can leave a full copy behind; without this a
  // deleted take reappears as "Recovered take" on the next launch.
  await clearTakeChunks(store, id);
}

export function exportProject(takes: TakeRecord[]): string {
  const file: ProjectFile = { schema: 1, takes };
  return JSON.stringify(file);
}

export async function importProject(store: KvStore, raw: string): Promise<number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("malformed project");
  }
  if (!parsed || typeof parsed !== "object" || (parsed as ProjectFile).schema !== 1 || !Array.isArray((parsed as ProjectFile).takes)) {
    throw new Error("malformed project");
  }
  const takes = (parsed as ProjectFile).takes;
  for (const take of takes) {
    if (typeof take.id !== "string" || !take.id || !Array.isArray(take.events)) throw new Error("malformed take");
  }
  const existing = await listTakes(store);
  const ids = new Set(existing.map((t) => t.id));
  let imported = 0;
  let suffix = 0;
  for (const take of takes) {
    let id = take.id;
    if (ids.has(id)) {
      const base = `${id}-import-${Date.now()}`;
      id = base;
      while (ids.has(id)) id = `${base}-${++suffix}`;
    }
    ids.add(id);
    await saveTake(store, { ...take, id });
    imported += 1;
  }
  return imported;
}
