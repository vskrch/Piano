export interface KvStore {
  get<T>(store: string, key: string): Promise<T | null>;
  put(store: string, key: string, value: unknown): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  list<T>(store: string): Promise<T[]>;
}

export class MemoryStore implements KvStore {
  private data = new Map<string, Map<string, unknown>>();

  private bag(store: string): Map<string, unknown> {
    let m = this.data.get(store);
    if (!m) {
      m = new Map();
      this.data.set(store, m);
    }
    return m;
  }

  async get<T>(store: string, key: string): Promise<T | null> {
    return (this.bag(store).get(key) as T | undefined) ?? null;
  }

  async put(store: string, key: string, value: unknown): Promise<void> {
    this.bag(store).set(key, value);
  }

  async delete(store: string, key: string): Promise<void> {
    this.bag(store).delete(key);
  }

  async list<T>(store: string): Promise<T[]> {
    return [...this.bag(store).values()] as T[];
  }
}
