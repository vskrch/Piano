import { describe, expect, it, vi, type Mock } from "vitest";
import { NoteDetector, type HeardEvent, type Tuning } from "../../src/listen/detector";
import type { Verdict } from "../../src/listen/judge";
import { MicError, type AudioContextLike, type MicHandle, type MicLoss, type Scheduler } from "../../src/listen/mic";
import { coachInputsFor, createListenSession, listenRoute, timingHits, type ListenDeps, type ListenState, type RouteContext } from "../../src/ui/listenSession";

/** A real detector whose analysis is replaced by a script of heard events. */
class ScriptedDetector extends NoteDetector {
  readonly script: Array<HeardEvent | null> = [];
  readonly marks: Array<{ notes: number[]; time: number }> = [];
  readonly tunings: Tuning[] = [];
  levelNow = -120;
  failNext = false;
  constructor(readonly startTuning: Tuning | undefined) {
    super({ sampleRate: 48_000, fftSize: 2048, ...(startTuning ? { tuning: startTuning } : {}) });
  }
  override get level(): number {
    return this.levelNow;
  }
  override update(): HeardEvent | null {
    if (this.failNext) throw new Error("analysis broke");
    return this.script.shift() ?? null;
  }
  override markAppSound(notes: number[], time: number): void {
    this.marks.push({ notes: [...notes], time });
  }
  override setTuning(t: Tuning): void {
    this.tunings.push({ ...t });
  }
}

const heard = (notes: number[], salience = 0.9, levelDb = -30): HeardEvent => ({
  onsetTime: 1,
  analysisTime: 1.1,
  notes,
  salience: new Map(notes.map((n) => [n, salience])),
  levelDb,
});

function harness(overrides: Partial<ListenDeps> = {}) {
  let next: (() => void) | null = null;
  let frameId = 0;
  const schedule: Scheduler = {
    raf: (cb) => {
      next = cb;
      return ++frameId;
    },
    cancel: () => {
      next = null;
    },
  };
  const losses: Array<(reason: MicLoss) => void> = [];
  const handle: MicHandle & { stop: Mock<() => void> } = {
    sampleRate: 48_000,
    fftSize: 2048,
    read: () => undefined,
    time: () => 7.5,
    stop: vi.fn<() => void>(),
    onEnded: (cb) => {
      losses.push(cb);
    },
  };
  const ctxListeners = new Set<() => void>();
  const audio = {
    state: "running",
    addEventListener: (_type: "statechange", listener: () => void) => {
      ctxListeners.add(listener);
    },
    removeEventListener: (_type: "statechange", listener: () => void) => {
      ctxListeners.delete(listener);
    },
    resume: vi.fn(async () => undefined),
  };
  const detectors: ScriptedDetector[] = [];
  const states: ListenState[] = [];
  const verdicts: Verdict[] = [];
  const heardEvents: HeardEvent[] = [];
  const levels: number[] = [];
  let expected: { expected: number[]; matched: number[]; anyOctave?: boolean } | null = { expected: [60], matched: [] };
  const deps: ListenDeps = {
    ctx: Object.assign(audio, {} as AudioContextLike),
    open: vi.fn(async () => handle),
    makeDetector: (opts) => {
      const d = new ScriptedDetector(opts.tuning);
      detectors.push(d);
      return d;
    },
    schedule,
    getExpected: () => expected,
    onVerdict: (v) => verdicts.push(v),
    onHeard: (e) => heardEvents.push(e),
    onLevel: (db) => levels.push(db),
    onState: (s) => states.push(s),
    ...overrides,
  };
  const session = createListenSession(deps);
  return {
    session,
    handle,
    detectors,
    states,
    verdicts,
    heardEvents,
    levels,
    deps,
    audio,
    ctxListeners,
    /** The browser reports the mic track ended or muted. */
    lose: (reason: MicLoss) => {
      for (const cb of losses) cb(reason);
    },
    /** The AudioContext changes state (an iOS interruption, or its end). */
    audioState: (state: string) => {
      audio.state = state;
      for (const l of ctxListeners) l();
    },
    setExpected: (e: typeof expected) => {
      expected = e;
    },
    /** Runs one animation frame of the listen loop with the next scripted event. */
    frame: (event: HeardEvent | null = null) => {
      detectors.at(-1)?.script.push(event);
      const cb = next;
      next = null;
      cb?.();
    },
    get looping() {
      return next !== null;
    },
  };
}

describe("listen session", () => {
  it("asks for the microphone, then listens", async () => {
    const h = harness();
    const started = h.session.start();
    expect(h.states).toEqual(["asking"]);
    await started;
    expect(h.states).toEqual(["asking", "on"]);
    expect(h.looping).toBe(true);
  });

  it("opens the microphone once when started twice", async () => {
    const h = harness();
    await Promise.all([h.session.start(), h.session.start()]);
    expect(h.deps.open).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new MicError("denied", "blocked"), "denied"],
    [new MicError("unsupported", "none"), "unsupported"],
    [new Error("boom"), "error"],
  ] as const)("reports %s as %s", async (error, state) => {
    const h = harness({ open: async () => Promise.reject(error) });
    await h.session.start();
    expect(h.states).toEqual(["asking", state]);
  });

  it("stops idempotently and releases the microphone", async () => {
    const h = harness();
    await h.session.start();
    h.session.stop();
    h.session.stop();
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.looping).toBe(false);
    expect(h.states).toEqual(["asking", "on", "off"]);
  });

  it("releases a microphone that opens after the learner already stopped", async () => {
    let grant: (h: MicHandle) => void = () => undefined;
    const h = harness({ open: () => new Promise<MicHandle>((resolve) => (grant = resolve)) });
    const started = h.session.start();
    h.session.stop();
    grant(h.handle);
    await started;
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.states).toEqual(["asking", "off"]);
    expect(h.detectors).toHaveLength(0);
  });

  it("ignores a late failure after the learner stopped", async () => {
    let fail: (e: unknown) => void = () => undefined;
    const h = harness({ open: () => new Promise<MicHandle>((_, reject) => (fail = reject)) });
    const started = h.session.start();
    h.session.stop();
    fail(new MicError("denied", "late"));
    await started;
    expect(h.states).toEqual(["asking", "off"]);
  });

  it("marks the app's own notes only while listening", async () => {
    const h = harness();
    h.session.mark([60], 1);
    await h.session.start();
    h.session.mark([62], 2);
    h.session.mark([64]);
    h.session.mark([]);
    const detector = h.detectors[0]!;
    h.session.stop();
    h.session.mark([65], 3);
    expect(detector.marks).toEqual([
      { notes: [62], time: 2 },
      { notes: [64], time: 7.5 },
      { notes: [], time: 7.5 },
    ]);
  });

  it("marks every pitch the speakers sound for a key, once each", async () => {
    const h = harness({ sounding: (note) => [note + 2, note - 10, note + 2] });
    await h.session.start();
    h.session.mark([60, 64], 2);
    h.session.mark([], 3);
    expect(h.detectors[0]!.marks).toEqual([
      { notes: [62, 50, 66, 54], time: 2 },
      { notes: [], time: 3 },
    ]);
  });

  it("judges a heard note against the expected step", async () => {
    const h = harness();
    await h.session.start();
    h.frame(heard([60]));
    expect(h.heardEvents.map((e) => e.notes)).toEqual([[60]]);
    expect(h.verdicts).toEqual([{ kind: "pass", matched: [60], wrongNote: null, heard: [60] }]);
    expect(h.levels.length).toBe(1);
  });

  it("judges a note an octave off as right only when the step says octaves do not matter", async () => {
    const h = harness();
    await h.session.start();
    h.frame(heard([48]));
    h.setExpected({ expected: [60], matched: [], anyOctave: true });
    h.frame(heard([48]));
    h.frame(heard([49]));
    expect(h.verdicts.map((v) => [v.kind, v.matched, v.wrongNote])).toEqual([
      ["wrong", [], 48],
      ["pass", [60], null],
      ["wrong", [], 49],
    ]);
    expect(h.heardEvents.map((e) => e.notes)).toEqual([[48], [48], [49]]);
  });

  it("reports what it heard but judges nothing when no step is waiting", async () => {
    const h = harness();
    h.setExpected(null);
    await h.session.start();
    h.frame(heard([62]));
    expect(h.heardEvents).toHaveLength(1);
    expect(h.verdicts).toHaveLength(0);
  });

  it("hands the next heard event to a capture instead of judging it", async () => {
    const h = harness();
    await h.session.start();
    const captured: HeardEvent[] = [];
    h.session.captureNext((e) => captured.push(e));
    h.frame(heard([62]));
    h.frame(heard([60]));
    expect(captured.map((e) => e.notes)).toEqual([[62]]);
    expect(h.verdicts.map((v) => v.kind)).toEqual(["pass"]);
  });

  it("judges again once a pending capture is cancelled", async () => {
    const h = harness();
    await h.session.start();
    const captured: HeardEvent[] = [];
    h.session.captureNext((e) => captured.push(e));
    h.session.captureNext(null);
    h.frame(heard([60]));
    expect(captured).toHaveLength(0);
    expect(h.verdicts.map((v) => v.kind)).toEqual(["pass"]);
  });

  it("drops a pending capture when stopped", async () => {
    const h = harness();
    await h.session.start();
    const captured: HeardEvent[] = [];
    h.session.captureNext((e) => captured.push(e));
    h.session.stop();
    await h.session.start();
    h.frame(heard([60]));
    expect(captured).toHaveLength(0);
    expect(h.verdicts).toHaveLength(1);
  });

  it("applies tuning to the running detector and to the next start", async () => {
    const h = harness({ tuning: { transpose: 2, cents: 0 } });
    await h.session.start();
    expect(h.detectors[0]!.startTuning).toEqual({ transpose: 2, cents: 0 });
    h.session.setTuning({ transpose: -1, cents: 12 });
    expect(h.detectors[0]!.tunings).toEqual([{ transpose: -1, cents: 12 }]);
    h.session.stop();
    await h.session.start();
    expect(h.detectors[1]!.startTuning).toEqual({ transpose: -1, cents: 12 });
  });

  it("starts with standard tuning when none is given", async () => {
    const h = harness();
    await h.session.start();
    expect(h.detectors[0]!.startTuning).toEqual({ transpose: 0, cents: 0 });
  });
});

const verdict = (kind: Verdict["kind"], matched: number[], wrongNote: number | null = null): Verdict => ({
  kind,
  matched,
  wrongNote,
  heard: [...matched, ...(wrongNote === null ? [] : [wrongNote])],
});

describe("listen session interruptions", () => {
  it("stops and says so when the microphone ends", async () => {
    const h = harness();
    await h.session.start();
    const detector = h.detectors[0]!;
    h.lose("ended");
    h.session.mark([60], 1);
    expect(h.states).toEqual(["asking", "on", "ended"]);
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.looping).toBe(false);
    expect(detector.marks).toHaveLength(0);
  });

  it("ignores a loss reported after the learner stopped", async () => {
    const h = harness();
    await h.session.start();
    h.session.stop();
    h.lose("ended");
    h.lose("muted");
    expect(h.states).toEqual(["asking", "on", "off"]);
  });

  it("pauses while the microphone is muted and resumes when sound comes back", async () => {
    const h = harness();
    await h.session.start();
    h.lose("muted");
    h.frame();
    expect(h.states.at(-1)).toBe("muted");
    h.detectors[0]!.levelNow = -60;
    h.frame();
    expect(h.states).toEqual(["asking", "on", "muted", "on"]);
  });

  it("resumes when the system gives the microphone back", async () => {
    const h = harness();
    await h.session.start();
    h.lose("muted");
    h.lose("unmuted");
    h.lose("unmuted");
    expect(h.states).toEqual(["asking", "on", "muted", "on"]);
  });

  it("resumes from muted on the next heard note and judges it", async () => {
    const h = harness();
    await h.session.start();
    h.lose("muted");
    h.frame(heard([60]));
    expect(h.states).toEqual(["asking", "on", "muted", "on"]);
    expect(h.verdicts.map((v) => v.kind)).toEqual(["pass"]);
  });

  it("stops and says so when listening breaks, never failing silently", async () => {
    const h = harness();
    await h.session.start();
    h.detectors[0]!.failNext = true;
    h.frame();
    expect(h.states).toEqual(["asking", "on", "failed"]);
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.looping).toBe(false);
  });

  it("pauses while the audio is interrupted and resumes when it runs again", async () => {
    const h = harness();
    await h.session.start();
    h.audioState("interrupted");
    expect(h.states.at(-1)).toBe("suspended");
    h.session.resume();
    expect(h.audio.resume).toHaveBeenCalledTimes(1);
    h.audioState("running");
    expect(h.states).toEqual(["asking", "on", "suspended", "on"]);
    h.session.stop();
    expect(h.ctxListeners.size).toBe(0);
  });

  it("starts paused when the audio is not running yet", async () => {
    const h = harness();
    h.audio.state = "suspended";
    await h.session.start();
    expect(h.states).toEqual(["asking", "suspended"]);
  });

  it("works with a context that reports no state", async () => {
    const h = harness({ ctx: {} as AudioContextLike });
    await h.session.start();
    h.session.resume();
    h.session.stop();
    expect(h.states).toEqual(["asking", "on", "off"]);
  });
});

describe("coach inputs from a verdict", () => {
  it("feeds every newly matched note of a pass in step order", () => {
    expect(coachInputsFor(verdict("pass", [67, 60, 64]), [60, 64, 67], [])).toEqual({ notes: [60, 64, 67], message: "✓ Right!" });
  });

  it("feeds only the notes a partial chord newly matched", () => {
    expect(coachInputsFor(verdict("partial", [64, 60]), [60, 64, 67], [60])).toEqual({ notes: [64], message: "✓ Right! Keep going." });
  });

  it("feeds the wrong note so the coach counts the miss", () => {
    expect(coachInputsFor(verdict("wrong", [], 62), [64], [])).toEqual({ notes: [62], message: "✗ That was D4 — try E4" });
    expect(coachInputsFor(verdict("wrong", [], 62), [60, 64, 67], [60]).message).toBe("✗ That was D4 — try E4 + G4");
  });

  it("asks for a firmer strike when the sound was unclear", () => {
    const unclear = { notes: [], message: "Didn't catch that. Play it again a little firmer." };
    expect(coachInputsFor(verdict("unclear", []), [60], [])).toEqual(unclear);
    expect(coachInputsFor(verdict("wrong", []), [60], [])).toEqual(unclear);
  });
});

describe("routing what the microphone heard", () => {
  const at = (over: Partial<RouteContext>): RouteContext => ({ studio: "learn", mode: "wait", review: false, session: null, appAudioPlaying: false, ...over });

  it("sends Wait for me strikes to the coach in Learn Steps and Song Lab", () => {
    expect(listenRoute(at({}))).toBe("wait");
    expect(listenRoute(at({ studio: "songlab" }))).toBe("wait");
  });

  it("sends strikes to the timing judge while Play in time runs", () => {
    expect(listenRoute(at({ mode: "timing", session: { timing: true } }))).toBe("timing");
    expect(listenRoute(at({ studio: "songlab", mode: "timing", session: { timing: true } }))).toBe("timing");
  });

  it("only shows what it heard in Listen, before a play-along starts, in review and in free play", () => {
    expect(listenRoute(at({ mode: "listen" }))).toBe("readout");
    expect(listenRoute(at({ mode: "listen", session: { timing: false } }))).toBe("readout");
    expect(listenRoute(at({ mode: "wait", session: { timing: false } }))).toBe("readout");
    expect(listenRoute(at({ mode: "timing" }))).toBe("readout");
    expect(listenRoute(at({ studio: "songlab", review: true }))).toBe("readout");
    expect(listenRoute(at({ studio: "play" }))).toBe("readout");
  });

  it("never judges while the app plays a recording aloud, such as Song Lab's Original", () => {
    expect(listenRoute(at({ studio: "songlab", appAudioPlaying: true }))).toBe("readout");
    expect(listenRoute(at({ studio: "songlab", mode: "timing", session: { timing: true }, appAudioPlaying: true }))).toBe("readout");
  });

  it("leaves unsure notes out of the timing judge", () => {
    expect(timingHits({ ...heard([60, 76]), unsure: [76] }, 0.25)).toEqual([{ midi: 60, t: 0.75 }]);
  });

  it("times every heard note at the strike's onset on the session clock", () => {
    expect(timingHits(heard([60, 64]), 0.25)).toEqual([
      { midi: 60, t: 0.75 },
      { midi: 64, t: 0.75 },
    ]);
  });
});
