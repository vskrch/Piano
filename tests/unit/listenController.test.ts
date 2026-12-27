import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PracticeCoach, type CoachSnapshot } from "../../src/learn/coach";
import { BEGINNER_LESSONS } from "../../src/learn/lessons";
import type { Judgement, PracticeMode } from "../../src/learn/session";
import { NoteDetector, type HeardEvent } from "../../src/listen/detector";
import type { MicHandle, MicLoss, Scheduler } from "../../src/listen/mic";
import { createListenController, type ListenApp, type ListenView } from "../../src/ui/listenController";
import { attachVideo } from "../../src/ui/videoAudio";

/** A real detector whose analysis is replaced by a script of heard events. */
class ScriptedDetector extends NoteDetector {
  readonly script: Array<HeardEvent | null> = [];
  readonly marks: number[][] = [];
  constructor() {
    super({ sampleRate: 48_000, fftSize: 2048 });
  }
  override update(): HeardEvent | null {
    return this.script.shift() ?? null;
  }
  override markAppSound(notes: number[]): void {
    this.marks.push([...notes]);
  }
}

const heard = (notes: number[], salience = 0.9): HeardEvent => ({
  onsetTime: 3,
  analysisTime: 3.1,
  notes,
  salience: new Map(notes.map((n) => [n, salience])),
  levelDb: -30,
});

const ctx = {} as AudioContext;
let win: EventTarget;
let doc: EventTarget & { visibilityState: string };

beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function harness(over: Partial<ListenApp> = {}) {
  const coach = new PracticeCoach(BEGINNER_LESSONS[0]!);
  let next: (() => void) | null = null;
  const schedule: Scheduler = {
    raf: (cb) => {
      next = cb;
      return 1;
    },
    cancel: () => {
      next = null;
    },
  };
  const losses: Array<(r: MicLoss) => void> = [];
  const handle: MicHandle = {
    sampleRate: 48_000,
    fftSize: 2048,
    read: () => undefined,
    time: () => 2,
    stop: vi.fn(),
    onEnded: (cb) => {
      losses.push(cb);
    },
  };
  const detectors: ScriptedDetector[] = [];
  let snap: CoachSnapshot = coach.snapshot();
  const app: ListenApp = {
    listenRef: { current: null },
    coachRef: { current: coach },
    practiceRef: { current: { review: false, mode: "wait" } },
    sessionRef: { current: null },
    studioModeRef: { current: "learn" },
    originalAudio: { current: null },
    locked: false,
    startAudio: vi.fn(),
    hearNotes: vi.fn(),
    playCoachNote: (midi) => {
      snap = coach.onNotePlayed(midi).snapshot;
      return snap;
    },
    showCoach: vi.fn((_was: boolean, s: CoachSnapshot) => {
      snap = s;
    }),
    setCoachSnap: vi.fn((s: CoachSnapshot) => {
      snap = s;
    }),
    soundingNotes: (midi) => [midi],
    judged: vi.fn<(j: Judgement) => void>(),
    rerender: vi.fn(),
    sessionDeps: {
      open: async () => handle,
      makeDetector: () => {
        const d = new ScriptedDetector();
        detectors.push(d);
        return d;
      },
      schedule,
    },
    ...over,
  };
  const ctl = createListenController(() => app);
  const view = (v: Partial<ListenView> = {}) => ctl.view({ coachSnap: snap, practiceMode: "wait", running: false, review: false, ...v });
  return {
    app,
    ctl,
    coach,
    handle,
    detectors,
    view,
    get snap() {
      return snap;
    },
    /** One listen-loop frame that hears `event`. */
    frame: (event: HeardEvent | null = null) => {
      detectors.at(-1)?.script.push(event);
      const cb = next;
      next = null;
      cb?.();
    },
    lose: (r: MicLoss) => {
      for (const cb of losses) cb(r);
    },
  };
}

/** Lets the session's microphone promise settle. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
};

describe("Play on my piano controller", () => {
  it("is off with no panel until toggled", () => {
    const h = harness();
    expect(h.view()).toMatchObject({ on: false, panel: null });
    expect(h.view().keyClass(60)).toBe("");
  });

  it("turns on, listens, and turns off again releasing the microphone", async () => {
    const h = harness({ locked: true });
    h.ctl.toggle(ctx);
    expect(h.view().panel?.state).toBe("asking");
    expect(h.app.startAudio).toHaveBeenCalledTimes(1);
    await settle();
    expect(h.view()).toMatchObject({ on: true, panel: { on: true, state: "on" } });
    expect(h.app.listenRef.current).not.toBeNull();
    h.ctl.toggle(ctx);
    expect(h.view()).toMatchObject({ on: false, panel: null });
    expect(h.app.listenRef.current).toBeNull();
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
  });

  it("says the browser can't listen when there is no audio context", () => {
    const h = harness();
    h.ctl.toggle(null);
    expect(h.view().panel?.state).toBe("unsupported");
  });

  it("feeds a heard right note to the coach and cheers until the coach moves on", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    const before = h.snap.stepIndex;
    h.frame(heard([60]));
    expect(h.snap.stepIndex).toBe(before + 1);
    const panel = h.view().panel!;
    expect(panel.heard).toEqual([60]);
    expect(panel.verdict).toBe("✓ Right!");
    expect(h.view({ practiceMode: "timing" }).panel?.verdict).toBeNull();
    expect(h.view({ coachSnap: h.coach.snapshot() }).panel?.verdict).toBeNull();
  });

  it("flashes the heard keys blue for a moment and marks the wrong key red", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([62]));
    expect(h.view().panel?.verdict).toBe("✗ That was D4 — try C4");
    vi.advanceTimersByTime(0);
    expect(h.view().keyClass(62)).toBe(" wrong heard");
    vi.advanceTimersByTime(450);
    expect(h.view().keyClass(62)).toBe(" wrong");
    expect(h.view().keyClass(60)).toBe("");
  });

  it("asks again when the sound was unclear without moving the coach", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    h.frame({ ...heard([]), levelDb: -90 });
    expect(h.app.setCoachSnap).toHaveBeenCalledTimes(1);
    expect(h.view().panel?.verdict).toBe("Didn't catch that. Play it again a little firmer.");
  });

  it("scores heard notes in a running play-along by their onset", async () => {
    const onPlayed = vi.fn((): Judgement => "perfect");
    const h = harness({ sessionRef: { current: { origin: 1, judge: { onPlayed } } } });
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([60]));
    expect(onPlayed).toHaveBeenCalledWith(60, 2);
    expect(h.app.judged).toHaveBeenCalledWith("perfect");
  });

  it("scores a play-along note with the any-octave preference only when it is on", async () => {
    const onPlayed = vi.fn((): Judgement => "perfect");
    const practiceRef = { current: { review: false, mode: "timing" as PracticeMode, anyOctave: true } };
    const h = harness({ practiceRef, sessionRef: { current: { origin: 1, judge: { onPlayed } } } });
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([48]));
    expect(onPlayed).toHaveBeenLastCalledWith(48, 2, true);
    practiceRef.current = { review: false, mode: "timing", anyOctave: false };
    h.frame(heard([48]));
    expect(onPlayed).toHaveBeenLastCalledWith(48, 2);
  });

  it("lets a Wait-mode note an octave off count only when the any-octave preference is on", async () => {
    const practiceRef = { current: { review: false, mode: "wait" as PracticeMode, anyOctave: false } };
    const h = harness({ practiceRef });
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([48]));
    expect(h.snap.stepIndex).toBe(0);
    practiceRef.current = { review: false, mode: "wait", anyOctave: true };
    h.frame(heard([48]));
    expect(h.snap.stepIndex).toBe(1);
    expect(h.view().panel?.verdict).toBe("✓ Right!");
  });

  it("judges nothing while Song Lab's Original plays", async () => {
    const h = harness({ originalAudio: { current: { paused: false } as HTMLAudioElement } });
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([60]));
    expect(h.view().panel?.verdict).toBeNull();
    expect(h.view().panel?.heard).toEqual([60]);
  });

  it("sends a strike to the readout only while the Watch here video sounds", async () => {
    const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() } });
    const detach = attachVideo(frame as unknown as HTMLIFrameElement);
    const say = (playerState: number) =>
      win.dispatchEvent(
        Object.assign(new Event("message"), {
          data: JSON.stringify({ event: "infoDelivery", info: { playerState } }),
          origin: "https://www.youtube-nocookie.com",
          source: frame.contentWindow,
        }),
      );
    try {
      const h = harness();
      h.ctl.toggle(ctx);
      await settle();
      say(1);
      h.frame(heard([h.snap.targetNotes[0]!]));
      expect(h.view().panel?.heard).toEqual([h.snap.targetNotes[0]]);
      expect(h.snap.matchedNotes).toEqual([]);
      expect(h.view().panel?.verdict).toBeNull();

      say(2);
      h.frame(heard([h.snap.targetNotes[0]!]));
      expect(h.view().panel?.verdict).not.toBeNull();
    } finally {
      detach();
    }
  });

  it("keeps the panel to say why when the microphone ends, until stopped", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    h.lose("ended");
    expect(h.view()).toMatchObject({ on: false, panel: { on: false, state: "ended" } });
    expect(h.app.listenRef.current).toBeNull();
    h.ctl.stop();
    expect(h.view().panel).toBeNull();
    const renders = vi.mocked(h.app.rerender).mock.calls.length;
    h.ctl.stop();
    expect(h.app.rerender).toHaveBeenCalledTimes(renders);
  });

  it("reports an error when the listener cannot start", async () => {
    const h = harness();
    h.app.sessionDeps = { ...h.app.sessionDeps, makeDetector: () => {
      throw new Error("no detector");
    } };
    h.ctl.toggle(ctx);
    await settle();
    expect(h.view().panel?.state).toBe("error");
  });

  it("does not open a second microphone while a session is still attached", async () => {
    const h = harness();
    const existing = { stop: vi.fn() } as unknown as NonNullable<ListenApp["listenRef"]["current"]>;
    h.app.listenRef.current = existing;
    h.ctl.toggle(ctx);
    await settle();
    expect(h.detectors).toHaveLength(0);
    expect(h.app.listenRef.current).toBe(existing);
  });

  it("stops when the page is hidden or left, and ignores screen taps", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    win.dispatchEvent(new Event("pointerdown"));
    expect(h.detectors[0]!.marks).toEqual([[]]);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(h.view().on).toBe(true);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(h.view().on).toBe(false);

    h.ctl.toggle(ctx);
    await settle();
    win.dispatchEvent(new Event("pagehide"));
    expect(h.view().on).toBe(false);
    win.dispatchEvent(new Event("pointerdown"));
    expect(h.detectors[1]!.marks).toEqual([]);
  });

  it("plays, shows, skips and rechecks from the panel", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    const panel = h.view().panel!;
    panel.onHear();
    expect(h.app.hearNotes).toHaveBeenLastCalledWith([60], true, 60);
    panel.onShow();
    expect(h.app.hearNotes).toHaveBeenLastCalledWith([60], false, 60, 0.4);
    vi.advanceTimersByTime(60);
    expect(h.view().keyClass(60)).toBe(" heard");
    panel.onSkip();
    expect(h.app.showCoach).toHaveBeenCalledWith(false, expect.objectContaining({ programId: h.coach.program.id }));
    panel.onRecheck();
    expect(h.app.setCoachSnap).toHaveBeenCalled();
    panel.onResume();
  });

  it("marks the pitches the app sounds, so a transposed app note is not heard back as a wrong key", async () => {
    const h = harness({ soundingNotes: (midi) => [midi + 2] });
    h.ctl.toggle(ctx);
    await settle();
    h.app.listenRef.current!.mark([60], 5);
    h.app.listenRef.current!.mark([], 6);
    expect(h.detectors[0]!.marks).toEqual([[62], []]);
  });

  it("skips a step the learner missed three times, and the coach moves on", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    const before = h.coach.snapshot().stepIndex;
    expect(h.coach.snapshot().canSkip).toBe(false);
    for (let i = 0; i < 3; i++) h.frame(heard([62]));
    expect(h.coach.snapshot().canSkip).toBe(true);
    h.view().panel!.onSkip();
    expect(h.coach.snapshot().stepIndex).toBe(before + 1);
    expect(h.coach.snapshot().canSkip).toBe(false);
    expect(h.app.showCoach).toHaveBeenLastCalledWith(false, expect.objectContaining({ stepIndex: before + 1 }));
  });

  it("starts a recheck of the tricky steps once the run is finished", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    h.frame(heard([62]));
    for (let i = 0; i < 200 && !h.coach.completed; i++) h.frame(heard(h.coach.snapshot().targetNotes));
    expect(h.coach.completed).toBe(true);
    expect(h.coach.trickySteps()).toEqual([0]);
    h.view().panel!.onRecheck();
    expect(h.app.setCoachSnap).toHaveBeenLastCalledWith(expect.objectContaining({ completed: false, recheck: { position: 0, total: 1, fixed: 0, done: false } }));
    expect(h.coach.snapshot().recheck).toEqual({ position: 0, total: 1, fixed: 0, done: false });
  });

  it("checks the keyboard's tuning from one strike and uses it", async () => {
    const h = harness();
    h.ctl.toggle(ctx);
    await settle();
    const found: Array<{ transpose: number }> = [];
    h.view().panel!.onCheckKeyboard((t) => found.push(t));
    h.frame(heard([62]));
    expect(found).toEqual([expect.objectContaining({ transpose: 2, heard: 62 })]);
    expect(h.view().panel?.verdict).toBeNull();

    h.view().panel!.onCheckKeyboard((t) => found.push(t));
    h.view().panel!.onCancelCheck();
    h.frame(heard([60]));
    expect(found).toHaveLength(1);

    h.view().panel!.onUseTuning({ transpose: 2, cents: 0 });
    expect(h.view().panel?.tuning).toEqual({ transpose: 2, cents: 0 });
  });
});
