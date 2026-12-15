import { describe, expect, it } from "vitest";
import { AI_SETTINGS_KEY, aiConfigured, clearAiSettings, loadAiSettings, saveAiSettings } from "../../src/ui/aiSettings";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
  return { storage: storage as Storage, map };
}

const throwing = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("full");
  },
  removeItem: () => {
    throw new Error("denied");
  },
} as unknown as Storage;

const valid = { baseUrl: "https://api.openai.com/v1", model: "gpt-x", apiKey: "sk-test" };
const empty = { baseUrl: "", model: "", apiKey: "" };

describe("AI settings", () => {
  it("is empty without storage or saved settings", () => {
    expect(loadAiSettings(undefined)).toEqual(empty);
    expect(loadAiSettings(fakeStorage().storage)).toEqual(empty);
  });

  it("round-trips through storage under piano61.ai.v1", () => {
    const { storage, map } = fakeStorage();
    saveAiSettings(valid, storage);
    expect(AI_SETTINGS_KEY).toBe("piano61.ai.v1");
    expect(map.get("piano61.ai.v1")).toBeTruthy();
    expect(loadAiSettings(storage)).toEqual(valid);
  });

  it("clears what was saved", () => {
    const { storage, map } = fakeStorage();
    saveAiSettings(valid, storage);
    clearAiSettings(storage);
    expect(map.size).toBe(0);
    expect(loadAiSettings(storage)).toEqual(empty);
  });

  it("falls back to empty on bad JSON, wrong shapes and unreadable storage", () => {
    expect(loadAiSettings(fakeStorage({ [AI_SETTINGS_KEY]: "{" }).storage)).toEqual(empty);
    expect(loadAiSettings(fakeStorage({ [AI_SETTINGS_KEY]: "42" }).storage)).toEqual(empty);
    expect(loadAiSettings(fakeStorage({ [AI_SETTINGS_KEY]: "null" }).storage)).toEqual(empty);
    expect(loadAiSettings(fakeStorage({ [AI_SETTINGS_KEY]: '{"baseUrl":1,"model":true}' }).storage)).toEqual(empty);
    expect(loadAiSettings(throwing)).toEqual(empty);
  });

  it("keeps working when storage is missing or refuses writes", () => {
    expect(() => saveAiSettings(valid, undefined)).not.toThrow();
    expect(() => saveAiSettings(valid, throwing)).not.toThrow();
    expect(() => clearAiSettings(undefined)).not.toThrow();
    expect(() => clearAiSettings(throwing)).not.toThrow();
  });

  it("offers Ask AI only with a usable address and a model; the key is optional", () => {
    expect(aiConfigured(valid)).toBe(true);
    expect(aiConfigured({ ...valid, apiKey: "" })).toBe(true);
    expect(aiConfigured({ baseUrl: "http://localhost:11434/v1", model: "llama3.2", apiKey: "" })).toBe(true);
    expect(aiConfigured({ ...valid, model: "  " })).toBe(false);
    expect(aiConfigured({ ...valid, baseUrl: "http://example.com/v1" })).toBe(false);
    expect(aiConfigured(empty)).toBe(false);
  });
});
