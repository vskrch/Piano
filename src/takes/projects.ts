import type { TakeEvent } from "./journal";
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

export async function listTakes(store: KvStore): Promise<TakeRecord[]> {
  const rows = await store.list<TakeRecord>("takes");
  return rows.sort((a, b) => b.created - a.created);
}

export async function deleteTake(store: KvStore, id: string, confirmed: boolean): Promise<void> {
  if (!confirmed) throw new Error("delete requires confirmation");
  await store.delete("takes", id);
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
    if (!take.id || !Array.isArray(take.events)) throw new Error("malformed take");
  }
  const existing = await listTakes(store);
  const ids = new Set(existing.map((t) => t.id));
  let imported = 0;
  for (const take of takes) {
    const id = ids.has(take.id) ? `${take.id}-import-${Date.now()}` : take.id;
    await saveTake(store, { ...take, id });
    imported += 1;
  }
  return imported;
}
