// @vitest-environment jsdom
import { createElement, createRef, useState, act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FirstRun from "../../src/ui/FirstRun";
import { SongLabPanel } from "../../src/ui/SongLabPanel";
import type { PracticeProgram, PracticeStep } from "../../src/learn/lessons";
import type { CoachSnapshot } from "../../src/learn/coach";
import type { TranscriptionResult } from "../../src/learn/transcribe";
import { click, flushReact, installUiStubs, mountApp, setInput } from "./helpers/uiHarness";

installUiStubs();

async function mount(element: ReactElement): Promise<{ host: HTMLElement; root: Root; unmount: () => void }> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
  });
  return { host, root, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

const button = (host: ParentNode, name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name) ?? null;

describe("first-run tour covers every main screen", () => {
  it("walks through Play, Learn Steps, Song Lab and Settings and explains their controls", async () => {
    const onClose = vi.fn();
    const { host, unmount } = await mount(createElement(FirstRun, { onClose, onBegin: vi.fn(), onHear: vi.fn(), audioAvailable: true }));
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) {
      seen.push(host.textContent ?? "");
      const next = [...host.querySelectorAll("button")].find((b) => /^(Next|Show me the basics|Next:)/i.test(b.textContent?.trim() ?? ""));
      if (!next) break;
      await click(next);
    }
    const all = seen.join("\n");
    for (const heading of ["Play screen", "Learn Steps", "Song Lab", "Settings"]) expect(all).toContain(heading);
    for (const control of [
      "Start", "Panic", "Volume", "Help", "Sustain", "Metro", "Record", "Perform", "Fullscreen",
      "1 Listen", "2 Wait for me", "3 Play in time", "Play on my piano", "Sticky notes", "Stand view", "Loop A–B",
      "Upload MP3 / Audio", "Studio separation", "Cloud transcription", "YouTube", "Add video reference", "Transcribe from link",
      "Try Sample Song", "Est. BPM", "Coach", "Arrangement", "Review notes", "Export practice MIDI",
      "Sound & Touch", "Room & Effects", "Keyboard & Labels", "Metronome & Export", "MIDI, Storage & Diagnostics",
      "Hide settings", "Reset prefs",
    ]) {
      expect(all, `missing tour explanation for ${control}`).toContain(control);
    }
    await act(async () => { host.querySelector('button[aria-label="Close tour"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(onClose).toHaveBeenCalled();
    unmount();
  });

  it("previews Middle C and the five-finger scale through onHear", async () => {
    const onHear = vi.fn();
    const { host, unmount } = await mount(createElement(FirstRun, { onClose: vi.fn(), onBegin: vi.fn(), onHear, audioAvailable: true }));
    await click(button(host, "Show me the basics"));
    await click(button(host, "Hear Middle C"));
    expect(onHear).toHaveBeenLastCalledWith([60]);
    await click(button(host, "Next"));
    await click(button(host, "Hear the five-finger scale"));
    expect(onHear).toHaveBeenLastCalledWith([60, 62, 64, 65, 67]);
    unmount();
  });

  it("closes on Skip and Escape", async () => {
    const onClose = vi.fn();
    const { host, unmount } = await mount(createElement(FirstRun, { onClose, onBegin: vi.fn(), onHear: vi.fn(), audioAvailable: true }));
    await click(button(host, "Skip to free play"));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    const onClose2 = vi.fn();
    const second = await mount(createElement(FirstRun, { onClose: onClose2, onBegin: vi.fn(), onHear: vi.fn(), audioAvailable: true }));
    await click(button(second.host, "Show me the basics"));
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(onClose2).toHaveBeenCalledTimes(1);
    second.unmount();
  });

  it("opens for a new session, persists dismissal, and Help replays it", async () => {
    localStorage.clear();
    sessionStorage.clear();
    const first = await mountApp();
    await flushReact();
    expect(first.host.querySelector('[role="dialog"]')).not.toBeNull();
    await click(button(first.host, "Skip to free play"));
    await flushReact();
    expect(first.host.querySelector('[role="dialog"]')).toBeNull();
    expect(sessionStorage.getItem("piano61.welcome.v1")).toBe("done");
    await click(button(first.host, "Help"));
    await flushReact();
    expect(first.host.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(first.host.querySelector('[role="dialog"]')).toBeNull();
    first.unmount();
    const second = await mountApp();
    await flushReact();
    expect(second.host.querySelector('[role="dialog"]')).toBeNull();
    second.unmount();
  });

  it("reopens in a new browser session even if localStorage says done", async () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("piano61.welcome.v1", "done");
    const first = await mountApp();
    await flushReact();
    expect(first.host.querySelector('[role="dialog"]')).not.toBeNull();
    await click(button(first.host, "Skip to free play"));
    await flushReact();
    expect(first.host.querySelector('[role="dialog"]')).toBeNull();
    expect(sessionStorage.getItem("piano61.welcome.v1")).toBe("done");
    first.unmount();
    const reloaded = await mountApp();
    await flushReact();
    expect(reloaded.host.querySelector('[role="dialog"]')).toBeNull();
    reloaded.unmount();
    sessionStorage.clear();
    const nextSession = await mountApp();
    await flushReact();
    expect(nextSession.host.querySelector('[role="dialog"]')).not.toBeNull();
    nextSession.unmount();
  });
});

describe("stale errors are cleared", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("clears the top-level error banner on Perform and on tab switch", async () => {
    sessionStorage.setItem("piano61.welcome.v1", "done");
    const app = await mountApp();
    await flushReact();
    await click(button(app.host, "Settings"));
    await click(button(app.host, "Export WAV"));
    await flushReact();
    expect(app.host.textContent).toContain("Start the piano before exporting.");
    await click(button(app.host, "Hide settings"));
    await click(button(app.host, "Perform"));
    expect(app.host.textContent).not.toContain("Start the piano before exporting.");
    await click(button(app.host, "Exit perform"));
    await click(button(app.host, "Settings"));
    await click(button(app.host, "Export WAV"));
    await flushReact();
    expect(app.host.textContent).toContain("Start the piano before exporting.");
    await click(button(app.host, "Hide settings"));
    const learnTab = [...app.host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Learn Steps");
    await click(learnTab ?? null);
    expect(app.host.textContent).not.toContain("Start the piano before exporting.");
    app.unmount();
  });
});

const step: PracticeStep = {
  index: 0, actIndex: 0, notes: [60], label: "C4", startMs: 0, durationMs: 500, velocity: 80,
  cues: [{ midi: 60, note: "C4", hand: "RH", finger: 1 }],
};
const program: PracticeProgram = {
  id: "song-melody", title: "Test Song", subtitle: "", source: "audio", level: "Custom", bpm: 100, keySignature: "C Major",
  suggestedStartMidi: 60, handTip: "", steps: [step],
  acts: [{ index: 0, title: "Act 1", summary: "", startMs: 0, endMs: 500, stepStart: 0, stepEnd: 1, chords: [], difficulty: "Easy" }],
};
const coach = { programId: "song-melody", activeActIndex: null, stepIndex: 0, matchedNotes: [], targetNotes: [], autoNotes: [], feedback: "", feedbackKind: "neutral", accuracy: 100, completed: true, stepInAct: 0, totalInScope: 1 } as unknown as CoachSnapshot;
const result = {
  program: { title: "Test Song" },
  summary: { saPitchClass: null, bpm: 100, noteCount: 1, dominantChords: [], pitchHistogram: [{ midi: 60, count: 1 }], keyConfidence: null, keyAlternative: null, separation: "standard", pitchModel: "tiny", tuningCents: 0 },
} as unknown as TranscriptionResult;

const controls = {
  mode: "wait", hand: "both", speed: 1, loop: false, running: false, result: null, advice: null, listenLabel: "Listen",
  onMode: vi.fn(), onHand: vi.fn(), onSpeed: vi.fn(), onToggleLoop: vi.fn(), onRestart: vi.fn(), onListen: vi.fn(),
  onStartTiming: vi.fn(), loopA: null, range: null, onLoopAB: vi.fn(),
};

function labProps(overrides: Record<string, unknown> = {}) {
  return {
    review: false, setReview: vi.fn(), originalFile: null, originalAudio: createRef<HTMLAudioElement>(), onOriginalPlay: vi.fn(),
    onOriginalStop: vi.fn(), onOriginalSeek: vi.fn(), onPreview: vi.fn(), onRevise: vi.fn(),
    result: null, program: null, arrangement: "melody", originalAvailable: false, analyzing: false, analyzeMessage: null, analyzeProgress: null,
    analyzeError: null, coach: null, currentStep: null, judgement: null, playStep: null, controls,
    onArrangement: vi.fn(), onUploadFile: vi.fn(), onTranscribeLink: vi.fn(), onClearAnalyzeError: vi.fn(), onCancelAnalysis: vi.fn(),
    onRunSample: vi.fn(), onSelectAct: vi.fn(), onJumpStep: vi.fn(), onStepBy: vi.fn(), onExportMidi: vi.fn(),
    ...overrides,
  } as Parameters<typeof SongLabPanel>[0];
}

function BadLinkThenResult({ initialError }: { initialError: string | null }) {
  const [analyzeError, setAnalyzeError] = useState(initialError);
  const [done, setDone] = useState(false);
  return createElement("div", null,
    createElement("button", { type: "button", onClick: () => setDone(true) }, "simulate success"),
    createElement(SongLabPanel, labProps({
      analyzeError,
      onClearAnalyzeError: () => setAnalyzeError(null),
      result: done ? result : null,
      program: done ? program : null,
      coach: done ? coach : null,
      currentStep: done ? step : null,
      ...(done ? { originalFile: new File(["x"], "a.mp3", { type: "audio/mpeg" }) } : {}),
    })),
  );
}

describe("Song Lab clears stale alerts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("clears a false YouTube link alert when a new source succeeds", async () => {
    const { host, unmount } = await mount(createElement(BadLinkThenResult, { initialError: null }));
    const input = host.querySelector('input[aria-label="YouTube URL"]') as HTMLInputElement;
    setInput(input, "https://example.com/not-youtube");
    const form = host.querySelector("form")!;
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(host.textContent).toContain("Enter a valid YouTube link.");
    await click(button(host, "simulate success"));
    await flushReact();
    expect(host.textContent).not.toContain("Enter a valid YouTube link.");
    expect(host.textContent).toContain("Test Song");
    unmount();
  });

  it("clears a previous decode error when a YouTube reference is entered", async () => {
    const { host, unmount } = await mount(createElement(BadLinkThenResult, { initialError: "This file could not be decoded." }));
    expect(host.textContent).toContain("This file could not be decoded.");
    const input = host.querySelector('input[aria-label="YouTube URL"]') as HTMLInputElement;
    setInput(input, "https://example.com/not-youtube");
    const form = host.querySelector("form")!;
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(host.textContent).not.toContain("This file could not be decoded.");
    expect(host.textContent).toContain("Enter a valid YouTube link.");
    unmount();
  });
});
