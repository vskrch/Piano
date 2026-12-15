import { describe, expect, it } from "vitest";
import { DEFAULT_TUNING, LISTEN_KEY, loadTuning, saveTuning } from "../../src/listen/settings";
import type { StorageLike } from "../../src/listen/settings";

function memory(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(initial === undefined ? [] : [[LISTEN_KEY, initial]]);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("listen settings", () => {
  it("stores the tuning under piano61.listen.v1 and reads it back", () => {
    const s = memory();
    expect(LISTEN_KEY).toBe("piano61.listen.v1");
    expect(saveTuning({ transpose: -5, cents: 12.5 }, s)).toBe(true);
    expect(s.data.has("piano61.listen.v1")).toBe(true);
    expect(loadTuning(s)).toEqual({ transpose: -5, cents: 12.5 });
  });

  it("falls back to no tuning when nothing is stored", () => {
    expect(loadTuning(memory())).toEqual(DEFAULT_TUNING);
  });

  it("tolerates bad JSON and wrong shapes", () => {
    for (const bad of ["{nope", "null", "42", '"x"', "[]", '{"transpose":"a","cents":null}']) {
      expect(loadTuning(memory(bad))).toEqual({ transpose: 0, cents: 0 });
    }
  });

  it("clamps out-of-range stored values", () => {
    expect(loadTuning(memory('{"transpose":40,"cents":-90}'))).toEqual({ transpose: 12, cents: -50 });
    expect(loadTuning(memory('{"transpose":2.6,"cents":3}'))).toEqual({ transpose: 3, cents: 3 });
  });

  it("works without storage and when storage throws", () => {
    expect(loadTuning(null)).toEqual(DEFAULT_TUNING);
    expect(saveTuning({ transpose: 1, cents: 1 }, null)).toBe(false);
    const hostile: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(loadTuning(hostile)).toEqual(DEFAULT_TUNING);
    expect(saveTuning({ transpose: 1, cents: 1 }, hostile)).toBe(false);
  });

  it("uses localStorage when it exists and survives a localStorage that throws on access", () => {
    const g = globalThis as { localStorage?: unknown };
    const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    try {
      delete g.localStorage;
      expect(loadTuning()).toEqual(DEFAULT_TUNING);
      expect(saveTuning({ transpose: 1, cents: 1 })).toBe(false);

      const s = memory();
      Object.defineProperty(globalThis, "localStorage", { value: s, configurable: true });
      expect(saveTuning({ transpose: 4, cents: -3 })).toBe(true);
      expect(loadTuning()).toEqual({ transpose: 4, cents: -3 });

      Object.defineProperty(globalThis, "localStorage", {
        get() {
          throw new Error("SecurityError");
        },
        configurable: true,
      });
      expect(loadTuning()).toEqual(DEFAULT_TUNING);
    } finally {
      if (saved) Object.defineProperty(globalThis, "localStorage", saved);
      else delete g.localStorage;
    }
  });
});
