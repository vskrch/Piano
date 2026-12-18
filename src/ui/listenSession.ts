import { NoteDetector, type DetectorOptions, type HeardEvent, type Tuning } from "../listen/detector";
import { foldHeard, judge, type Verdict } from "../listen/judge";
import { MicError, openMic, startListenLoop, type AudioContextLike, type MicHandle, type MicState, type Scheduler } from "../listen/mic";
import type { PracticeMode } from "../learn/session";
import { noteName } from "../music/pitch";

// The app loads this module on the first "Play on my piano" toggle, so it also carries the calibration helpers.
export { tuningFromStrike } from "../listen/calibrate";
export { loadTuning, saveTuning } from "../listen/settings";

export const UNCLEAR_MESSAGE = "Didn't catch that. Play it again a little firmer.";

export interface ExpectedStep {
  expected: number[];
  matched: number[];
  /** Octaves do not matter: a heard note counts as the expected note of the same pitch class. */
  anyOctave?: boolean;
}

/**
 * What the panel shows. Beyond the mic's own states: "muted" (the system took the input, e.g. a call),
 * "suspended" (the audio clock stopped; a tap resumes it), and "ended" / "failed", which stop listening.
 */
export type ListenState = MicState | "muted" | "suspended" | "ended" | "failed";

/** The parts of an AudioContext that report and undo an interruption; optional so tests and old browsers can omit them. */
export interface InterruptibleContext {
  readonly state?: string;
  addEventListener?(type: "statechange", listener: () => void): void;
  removeEventListener?(type: "statechange", listener: () => void): void;
  resume?(): Promise<void>;
}

/** A muted input delivers digital silence; anything above this level (dBFS) means sound is back. */
const SILENCE_DB = -100;

export interface ListenDeps {
  ctx: AudioContextLike & InterruptibleContext;
  open?: (ctx: AudioContextLike) => Promise<MicHandle>;
  makeDetector?: (opts: DetectorOptions) => NoteDetector;
  schedule?: Scheduler;
  tuning?: Tuning;
  /** The pitches the app's speakers sound for a key (after Transpose and part octaves); default: the key itself. */
  sounding?: (note: number) => number[];
  /** The step to judge against; null means only report what was heard. */
  getExpected: () => ExpectedStep | null;
  onVerdict?: (v: Verdict, e: HeardEvent) => void;
  onHeard?: (e: HeardEvent) => void;
  /** Called every frame with the detector level in dBFS. */
  onLevel?: (db: number) => void;
  onState?: (s: ListenState) => void;
}

export interface ListenSession {
  start(): Promise<void>;
  /** Idempotent; releases the microphone. */
  stop(): void;
  /** Resumes an interrupted audio clock; call it from a tap. */
  resume(): void;
  /**
   * Tells the detector the app itself sounds the keys `notes` at `when` (audio-clock seconds; default now). They are
   * mapped to the pitches heard, which is what the detector compares: it matches the room, not a calibrated keyboard.
   */
  mark(notes: number[], when?: number): void;
  setTuning(t: Tuning): void;
  /** The next heard event goes to `cb` instead of being judged; null cancels a pending capture. */
  captureNext(cb: ((e: HeardEvent) => void) | null): void;
}

export function createListenSession(deps: ListenDeps): ListenSession {
  const { ctx } = deps;
  const open = deps.open ?? ((c: AudioContextLike) => openMic(c));
  const makeDetector = deps.makeDetector ?? ((opts: DetectorOptions) => new NoteDetector(opts));
  let state: ListenState = "off";
  let tuning: Tuning = deps.tuning ? { ...deps.tuning } : { transpose: 0, cents: 0 };
  let handle: MicHandle | null = null;
  let detector: NoteDetector | null = null;
  let stopLoop: (() => void) | null = null;
  let capture: ((e: HeardEvent) => void) | null = null;
  // Bumped on every release so a microphone that opens, or reports a loss, after listening stopped is ignored.
  let attempt = 0;

  const setState = (next: ListenState): void => {
    if (next === state) return;
    state = next;
    deps.onState?.(next);
  };

  /** Back to "on" once a mute or an interruption is over. */
  const recovered = (): void => {
    if (state === "muted") setState("on");
  };

  const clockStopped = (): boolean => ctx.state !== undefined && ctx.state !== "running";

  const onClock = (): void => {
    if (clockStopped()) setState("suspended");
    else if (state === "suspended") setState("on");
  };

  const release = (next: ListenState): void => {
    attempt += 1;
    stopLoop?.();
    handle?.stop();
    ctx.removeEventListener?.("statechange", onClock);
    stopLoop = null;
    handle = null;
    detector = null;
    capture = null;
    setState(next);
  };

  const onEvent = (event: HeardEvent): void => {
    recovered();
    deps.onHeard?.(event);
    if (capture) {
      const cb = capture;
      capture = null;
      cb(event);
      return;
    }
    const step = deps.getExpected();
    if (step) deps.onVerdict?.(judge(step.anyOctave ? foldHeard(event, step.expected, step.matched) : event, step.expected, step.matched), event);
  };

  const onLevel = (db: number): void => {
    if (db > SILENCE_DB) recovered();
    deps.onLevel?.(db);
  };

  return {
    async start() {
      if (state === "asking" || handle) return;
      const id = ++attempt;
      setState("asking");
      let mic: MicHandle;
      try {
        mic = await open(ctx);
      } catch (error) {
        if (id === attempt) setState(error instanceof MicError ? error.state : "error");
        return;
      }
      if (id !== attempt) {
        mic.stop();
        return;
      }
      handle = mic;
      const d = makeDetector({ sampleRate: mic.sampleRate, fftSize: mic.fftSize, tuning });
      detector = d;
      stopLoop = startListenLoop(mic, d, onEvent, onLevel, deps.schedule, () => release("failed"));
      mic.onEnded?.((reason) => {
        if (id !== attempt) return;
        if (reason === "ended") release("ended");
        else if (reason === "muted") setState("muted");
        else recovered();
      });
      ctx.addEventListener?.("statechange", onClock);
      setState(clockStopped() ? "suspended" : "on");
    },
    stop() {
      release("off");
    },
    resume() {
      void ctx.resume?.();
    },
    mark(notes, when) {
      if (!detector || !handle) return;
      const pitches = deps.sounding ? [...new Set(notes.flatMap(deps.sounding))] : notes;
      detector.markAppSound(pitches, when ?? handle.time());
    },
    setTuning(t) {
      tuning = { transpose: t.transpose, cents: t.cents };
      detector?.setTuning(tuning);
    },
    captureNext(cb) {
      capture = cb;
    },
  };
}

/**
 * The notes to feed the coach, one by one as if tapped, and the feedback line, for a verdict on the step
 * `expected` with `matched` already held.
 */
export function coachInputsFor(verdict: Verdict, expected: number[], matched: number[]): { notes: number[]; message: string } {
  if (verdict.kind === "pass" || verdict.kind === "partial") {
    const notes = expected.filter((n) => verdict.matched.includes(n) && !matched.includes(n));
    return { notes, message: verdict.kind === "pass" ? "✓ Right!" : "✓ Right! Keep going." };
  }
  if (verdict.kind === "wrong" && verdict.wrongNote !== null) {
    const pending = expected.filter((n) => !matched.includes(n)).map((n) => noteName(n));
    return { notes: [verdict.wrongNote], message: `✗ That was ${noteName(verdict.wrongNote)} — try ${pending.join(" + ")}` };
  }
  return { notes: [], message: UNCLEAR_MESSAGE };
}

/** Where a heard event goes: the Wait-for-me coach, the Play-in-time judge, or only the "Heard" readout. */
export type ListenRoute = "wait" | "timing" | "readout";

export interface RouteContext {
  studio: "play" | "learn" | "songlab";
  mode: PracticeMode;
  review: boolean;
  /** The running Listen or Play-in-time session, if any; `timing` when it scores the learner. */
  session: { timing: boolean } | null;
  /** The app is playing a recording aloud (Song Lab's Original); the mic would hear it, not the learner. */
  appAudioPlaying: boolean;
}

export function listenRoute(c: RouteContext): ListenRoute {
  if (c.studio === "play" || c.review || c.appAudioPlaying) return "readout";
  if (c.session) return c.session.timing ? "timing" : "readout";
  return c.mode === "wait" ? "wait" : "readout";
}

/**
 * Heard notes for the timing judge, timed at the strike's onset on the session clock (both on the AudioContext clock).
 * Unsure notes (a voice, a whistle) are left out so they never count as extra notes.
 */
export function timingHits(event: HeardEvent, origin: number): Array<{ midi: number; t: number }> {
  return event.notes.filter((midi) => !event.unsure?.includes(midi)).map((midi) => ({ midi, t: event.onsetTime - origin }));
}
