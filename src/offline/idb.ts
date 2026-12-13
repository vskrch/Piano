const DB = "piano61";
const VERSION = 2;

export interface Prefs {
  master: number;
  transpose: number;
  a4Hz: number;
  view: string;
}

export interface IdbStore {
  get<T>(store: string, key: string): Promise<T | null>;
  put(store: string, key: string, value: unknown): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  list<T>(store: string): Promise<T[]>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const names = ["prefs", "takes", "journal", "pointers", "install", "staging", "favorites", "chunks"];
      for (const name of names) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Keep one connection for the session, but never hold up a schema upgrade from another tab.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export const idbStore: IdbStore = {
  async get<T>(store: string, key: string): Promise<T | null> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },
  async put(store: string, key: string, value: unknown): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async delete(store: string, key: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async list<T>(store: string): Promise<T[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  },
};

export async function savePrefs(prefs: Prefs): Promise<void> {
  await idbStore.put("prefs", "current", prefs);
}

export async function loadPrefs(): Promise<Prefs | null> {
  try {
    return await idbStore.get<Prefs>("prefs", "current");
  } catch {
    return null;
  }
}

export async function persistJournalChunk(chunk: { takeId: string; index: number }): Promise<void> {
  await idbStore.put("chunks", `${chunk.takeId}:${chunk.index}`, chunk);
}
