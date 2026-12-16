import { afterEach, describe, expect, it, vi } from "vitest";
import { STUDIO_SETTINGS_KEY, loadStudioSettings, saveStudioSettings } from "../../src/learn/studioSettings";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
  return { storage: storage as Storage, map };
}

describe("studio settings", () => {
  it("uses its own versioned key", () => {
    expect(STUDIO_SETTINGS_KEY).toBe("piano61.studio.v1");
  });

  it("defaults to off without storage or a saved value", () => {
    expect(loadStudioSettings(undefined)).toEqual({ enabled: false });
    expect(loadStudioSettings(fakeStorage().storage)).toEqual({ enabled: false });
  });

  it("round-trips the choice", () => {
    const { storage, map } = fakeStorage();
    saveStudioSettings({ enabled: true }, storage);
    expect(map.get(STUDIO_SETTINGS_KEY)).toBe('{"enabled":true}');
    expect(loadStudioSettings(storage)).toEqual({ enabled: true });
    saveStudioSettings({ enabled: false }, storage);
    expect(loadStudioSettings(storage)).toEqual({ enabled: false });
  });

  it("treats malformed values as off", () => {
    for (const raw of ["not json", "null", "7", '"yes"', "{}", '{"enabled":"true"}', '{"enabled":1}']) {
      expect(loadStudioSettings(fakeStorage({ [STUDIO_SETTINGS_KEY]: raw }).storage)).toEqual({ enabled: false });
    }
  });

  it("stays off when storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    expect(loadStudioSettings(broken)).toEqual({ enabled: false });
    expect(() => saveStudioSettings({ enabled: true }, broken)).not.toThrow();
    expect(() => saveStudioSettings({ enabled: true }, undefined)).not.toThrow();
  });
});

describe("studio settings without an explicit storage", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  /** A fresh module, so the session choice of an earlier test does not leak in. */
  const fresh = async () => {
    vi.resetModules();
    return import("../../src/learn/studioSettings");
  };
  afterEach(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("reads off and does not throw when the browser blocks localStorage itself", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    const { loadStudioSettings, saveStudioSettings } = await fresh();
    expect(loadStudioSettings()).toEqual({ enabled: false });
    expect(() => saveStudioSettings({ enabled: true })).not.toThrow();
  });

  it("keeps the choice for the session when storage refuses to save it", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => null, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } },
    });
    const { loadStudioSettings, saveStudioSettings } = await fresh();
    expect(loadStudioSettings()).toEqual({ enabled: false });
    saveStudioSettings({ enabled: true });
    expect(loadStudioSettings()).toEqual({ enabled: true });
    saveStudioSettings({ enabled: false });
    expect(loadStudioSettings()).toEqual({ enabled: false });
  });

  it("keeps the choice for the session when localStorage is blocked", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    const { loadStudioSettings, saveStudioSettings } = await fresh();
    saveStudioSettings({ enabled: true });
    expect(loadStudioSettings()).toEqual({ enabled: true });
  });
});
