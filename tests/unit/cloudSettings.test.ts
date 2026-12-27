import { describe, expect, it } from "vitest";
import { CLOUD_SETTINGS_KEY, cloudConfig, loadCloudSettings, saveCloudSettings } from "../../src/ui/cloudSettings";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
  return { storage: storage as Storage, map };
}

const valid = { endpoint: "https://transcribe.example/api", token: " key ", enabled: true, consent: true };

describe("cloud settings", () => {
  it("defaults to off without storage or saved settings", () => {
    expect(loadCloudSettings(undefined)).toEqual({ endpoint: "", token: "", enabled: false, consent: false });
    expect(loadCloudSettings(fakeStorage().storage)).toEqual({ endpoint: "", token: "", enabled: false, consent: false });
  });

  it("round-trips through storage", () => {
    const { storage, map } = fakeStorage();
    saveCloudSettings(valid, storage);
    expect(loadCloudSettings(storage)).toEqual(valid);
    expect(map.get(CLOUD_SETTINGS_KEY)).toBeTruthy();
  });

  it("falls back to off on malformed or unreadable storage", () => {
    expect(loadCloudSettings(fakeStorage({ [CLOUD_SETTINGS_KEY]: "{" }).storage).enabled).toBe(false);
    expect(loadCloudSettings(fakeStorage({ [CLOUD_SETTINGS_KEY]: "42" }).storage).enabled).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    expect(loadCloudSettings(broken).enabled).toBe(false);
    const readOnly = {
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    expect(() => saveCloudSettings(valid, readOnly)).not.toThrow();
  });

  it("only enables the cloud when turned on, consented and pointed at an allowed endpoint", () => {
    expect(cloudConfig(valid)).toEqual({ endpoint: "https://transcribe.example/api", token: "key" });
    expect(cloudConfig({ ...valid, enabled: false })).toBeNull();
    expect(cloudConfig({ ...valid, consent: false })).toBeNull();
    expect(cloudConfig({ ...valid, endpoint: "http://remote.example" })).toBeNull();
    expect(cloudConfig({ ...valid, token: "  " })).toEqual({ endpoint: "https://transcribe.example/api" });
  });
});
