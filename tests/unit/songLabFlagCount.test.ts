// @vitest-environment jsdom
import { createElement, act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SongLabPanel } from "../../src/ui/SongLabPanel";
import { REPEAT_CONFIRMED, REPEAT_CORRECTED } from "../../src/learn/flagResolve";
import type { PracticeProgram, PracticeStep } from "../../src/learn/lessons";
import type { CoachSnapshot } from "../../src/learn/coach";
import type { TranscriptionResult } from "../../src/learn/transcribe";

vi.mock("../../src/ui/PracticeControls", () => ({ PracticeControls: () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const step = (index: number, reviewReason?: string): PracticeStep => ({
  index, actIndex: 0, notes: [60 + index], label: "n", startMs: index * 500, durationMs: 500, velocity: 80,
  cues: [{ midi: 60 + index, note: "x", hand: "RH", finger: 1 }],
  ...(reviewReason ? { reviewReason } : {}),
});

function programOf(reasons: (string | undefined)[]): PracticeProgram {
  const steps = reasons.map((reason, i) => step(i, reason));
  return {
    id: "song-melody", title: "t", subtitle: "", source: "audio", level: "Custom", bpm: 100, keySignature: "C Major",
    suggestedStartMidi: 60, handTip: "", steps,
    acts: [{ index: 0, title: "Act 1", summary: "", startMs: 0, endMs: 5000, stepStart: 0, stepEnd: steps.length, chords: [], difficulty: "Easy" }],
  };
}

const coach = { programId: "song-melody", activeActIndex: null, stepIndex: 0, matchedNotes: [], targetNotes: [], autoNotes: [], feedback: "", feedbackKind: "neutral" } as unknown as CoachSnapshot;
const result = { program: { title: "t" }, summary: { saPitchClass: null, bpm: 100, noteCount: 3, dominantChords: [], pitchHistogram: [] } } as unknown as TranscriptionResult;

let host: HTMLElement;
let root: Root;

function render(program: PracticeProgram): string {
  const props = {
    review: false, setReview: vi.fn(), originalFile: null, originalAudio: createRef<HTMLAudioElement>(), onOriginalPlay: vi.fn(),
    onPreview: vi.fn(), onRevise: vi.fn(), result, program, arrangement: "melody", originalAvailable: false, analyzing: false,
    analyzeMessage: null, analyzeProgress: null, analyzeError: null, coach, currentStep: program.steps[0], judgement: null,
    controls: { mode: "play" }, onArrangement: vi.fn(), onUploadFile: vi.fn(), onCancelAnalysis: vi.fn(), onRunSample: vi.fn(),
    onSelectAct: vi.fn(), onJumpStep: vi.fn(), onExportMidi: vi.fn(),
  };
  act(() => {
    root.render(createElement(SongLabPanel, { ...props, originalFile: new File(["x"], "a.mp3", { type: "audio/mpeg" }) } as never));
  });
  return host.querySelector(".song-review [role=status]")?.textContent ?? "";
}

beforeEach(() => {
  // jsdom has no object URLs or media loading; the panel only needs them not to throw.
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:x" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  // ... nor matchMedia or element scrolling, which the step timeline uses to centre the current step.
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false }) });
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => undefined });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Song Lab flag count", () => {
  it("keeps the flagged count and adds the likely-right count only when there are any", () => {
    expect(render(programOf([undefined, "Weak pitch evidence", REPEAT_CORRECTED]))).toBe("Estimated notes · 2 flagged for review");
    expect(render(programOf([REPEAT_CONFIRMED, "Weak pitch evidence", REPEAT_CONFIRMED, undefined]))).toBe("Estimated notes · 3 flagged for review · 2 likely right");
    expect(render(programOf([undefined, undefined]))).toBe("Estimated notes · 0 flagged for review");
  });
});
