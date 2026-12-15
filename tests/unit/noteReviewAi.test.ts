// @vitest-environment jsdom
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteReview } from "../../src/ui/NoteReview";
import { AI_SETTINGS_KEY } from "../../src/ui/aiSettings";
import type { PracticeProgram, PracticeStep } from "../../src/learn/lessons";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function step(index: number, midi: number, reviewReason?: string): PracticeStep {
  return {
    index, actIndex: 0, notes: [midi], label: "n", startMs: index * 500, durationMs: 500, velocity: 80,
    cues: [{ midi, note: "x", hand: "RH", finger: 1 }],
    ...(reviewReason ? { reviewReason } : {}),
  };
}

const program: PracticeProgram = {
  id: "song-melody", title: "SECRET", subtitle: "", source: "audio", level: "Custom", bpm: 120, keySignature: "C Major",
  suggestedStartMidi: 60, handTip: "", acts: [],
  steps: [step(0, 60), step(1, 62, "Lead and note detectors disagree"), step(2, 64)],
};

const GOOD = (choice: string, extra = "") => JSON.stringify({ choices: [{ message: { content: `{"choice":"${choice}",${extra}"confidence":0.6,"reason":"Fits the run"}` } }] });
const settled = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

let host: HTMLElement;
let root: Root;
const onApply = vi.fn();
const onPreview = vi.fn();

let original: HTMLAudioElement;

function mount(flagged = program.steps[1]!) {
  act(() => {
    root.render(createElement(NoteReview, { program, step: flagged, audio: { current: original }, onPreview, onApply }));
  });
}
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent === name);
const click = (el: Element | undefined) => act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

// Node's own localStorage global shadows jsdom's, so give the card an in-memory one.
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: key => void map.delete(key),
  } as Storage;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  original = document.createElement("audio");
  original.play = vi.fn(async () => undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  onApply.mockClear();
  onPreview.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const configure = () => localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify({ baseUrl: "https://ai.example/v1", model: "m", apiKey: "k" }));

describe("NoteReview Ask AI", () => {
  it("shows only the settings disclosure when no AI helper is set up", () => {
    mount();
    expect(button("Ask AI")).toBeUndefined();
    expect(host.querySelector("details.ai-settings summary")?.textContent).toBe("AI helper settings");
  });

  it("is not offered on an unflagged step", () => {
    configure();
    mount(program.steps[0]!);
    expect(button("Ask AI")).toBeUndefined();
  });

  it("is not enabled by the piano preview, only by the original recording playing", () => {
    configure();
    mount();
    click(button("Hear piano"));
    expect(onPreview).toHaveBeenCalledWith([62]);
    expect(button("Ask AI")?.disabled).toBe(true);
    act(() => void original.dispatchEvent(new Event("play")));
    expect(button("Ask AI")?.disabled).toBe(false);
  });

  it("is enabled by Hear original here once playback starts", async () => {
    configure();
    mount();
    click(button("Hear original here"));
    await settled();
    expect(original.play).toHaveBeenCalled();
    expect(button("Ask AI")?.disabled).toBe(false);
  });

  it("stays disabled until the original has been heard, then suggests without applying", async () => {
    configure();
    const fetchFn = vi.fn(async () => new Response(GOOD("alt", '"midi":64,')));
    vi.stubGlobal("fetch", fetchFn);
    mount();
    expect(button("Ask AI")?.disabled).toBe(true);
    act(() => void original.dispatchEvent(new Event("play")));
    click(button("Ask AI"));
    await settled();
    expect(host.querySelector(".ai-result")?.textContent).toBe("AI suggests E4 · 60% sure — Fits the run");
    expect((host.querySelector(".note-review select") as HTMLSelectElement).value).toBe("62");
    expect(onApply).not.toHaveBeenCalled();
    const sent = JSON.stringify(fetchFn.mock.calls[0]);
    expect(sent).not.toContain("SECRET");
    click(button("Use E4"));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0]![0].steps[1].notes).toEqual([64]);
    expect(onApply.mock.calls[0]![0].steps[1].reviewReason).toBeUndefined();
  });

  it.each([
    ["keep", "", "AI thinks this note is right — Fits the run"],
    ["ornament", "", "AI thinks this is an ornament, so keep the main note — Fits the run"],
    ["cannot-tell", "", "AI can't tell — Fits the run"],
  ])("reports %s without offering a replacement", async (choice, extra, text) => {
    configure();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(GOOD(choice, extra))));
    mount();
    act(() => void original.dispatchEvent(new Event("play")));
    click(button("Ask AI"));
    await settled();
    expect(host.querySelector(".ai-result")?.textContent).toBe(text);
    expect(button("Use E4")).toBeUndefined();
  });

  it("shows a readable error and keeps the card usable", async () => {
    configure();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    mount();
    act(() => void original.dispatchEvent(new Event("play")));
    click(button("Ask AI"));
    await settled();
    expect(host.querySelector(".ai-result [role=alert]")?.textContent).toBe("The key was rejected.");
    expect(button("Ask AI")?.disabled).toBe(false);
  });
});
