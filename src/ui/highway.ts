import { requiredNotes, type HandChoice } from "../learn/coach";
import type { Hand, PracticeProgram } from "../learn/lessons";
import type { KeyboardLayout } from "./geometry";

export interface HighwayBar {
  x: number;
  w: number;
  y: number;
  h: number;
  midi: number;
  hand: Hand;
  finger: number;
  /** Played by the app for the hand the learner is not practising. */
  auto: boolean;
  /** Part of the step the learner should play now. */
  current: boolean;
}

export interface HighwayView {
  height: number;
  /** "follow": the current step sits on the keys and waits; "clock": notes fall with playback time. */
  mode: "follow" | "clock";
  stepIndex: number;
  /** Seconds since the passage started (clock mode). */
  nowSec: number;
  pxPerSec: number;
  speed: number;
}

/** Falling-note bars for the visible keys: each note's bar lands on its key when it should be played. */
export function highwayBars(
  program: PracticeProgram,
  layout: KeyboardLayout,
  scope: { start: number; end: number },
  hand: HandChoice,
  view: HighwayView,
  /** Optional reusable layout map for the animation loop. */
  keyXInput?: ReadonlyMap<number, { x: number; w: number }>,
): HighwayBar[] {
  const bars: HighwayBar[] = [];
  if (scope.end <= scope.start) return bars;
  const keyX = keyXInput ?? new Map(layout.keys.map((k) => [k.midi, k.rect]));
  const first = view.mode === "follow" ? Math.max(scope.start, view.stepIndex) : scope.start;
  const origin = program.steps[view.mode === "follow" ? Math.min(first, scope.end - 1) : scope.start]!.startMs;
  const speed = Math.max(0.1, view.speed);
  for (let i = first; i < scope.end; i++) {
    const step = program.steps[i]!;
    const onSec = (step.startMs - origin) / 1000 / speed;
    const bottom = view.height - (onSec - (view.mode === "clock" ? view.nowSec : 0)) * view.pxPerSec;
    if (bottom < 0) break;
    const length = Math.max(6, (step.durationMs / 1000 / speed) * view.pxPerSec - 2);
    if (bottom - length > view.height) continue;
    const mine = hand === "both" ? null : new Set(requiredNotes(step, hand));
    for (const cue of step.cues) {
      const rect = keyX.get(cue.midi);
      if (!rect) continue;
      const inset = Math.min(3, rect.w * 0.12);
      bars.push({
        x: rect.x + inset, w: Math.max(2, rect.w - inset * 2), y: bottom - length, h: length, midi: cue.midi,
        hand: cue.hand, finger: cue.finger, auto: mine ? !mine.has(cue.midi) : false, current: view.mode === "follow" && i === view.stepIndex,
      });
    }
  }
  return bars;
}
