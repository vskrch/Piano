import type { CoachSnapshot, PracticeCoach } from "../learn/coach";
import type { Judgement, PracticeMode } from "../learn/session";
import type { HeardEvent, Tuning } from "../listen/detector";
import type { ListenControls } from "./ListenPanel";
import {
  coachInputsFor,
  createListenSession,
  listenRoute,
  loadTuning,
  saveTuning,
  timingHits,
  tuningFromStrike,
  type ListenDeps,
  type ListenSession,
  type ListenState,
} from "./listenSession";
import { isVideoSounding } from "./videoAudio";

interface Box<T> {
  current: T;
}

/**
 * What "Play on my piano" needs from the app. The app rebuilds it every render, so the controller always
 * calls the current functions; this keeps the listen wiring out of the main bundle.
 */
export interface ListenApp {
  /** The live session; every app note is marked through it so the mic ignores the app's own sound. */
  listenRef: Box<ListenSession | null>;
  coachRef: Box<PracticeCoach>;
  /** `anyOctave` (default off) is read per heard event: octaves then do not matter in Wait and Play-in-time. */
  practiceRef: Box<{ review: boolean; mode: PracticeMode; anyOctave?: boolean }>;
  sessionRef: Box<{ origin: number; judge: { onPlayed(midi: number, t: number, anyOctave?: boolean): Judgement } | null } | null>;
  studioModeRef: Box<"play" | "learn" | "songlab">;
  originalAudio: Box<HTMLAudioElement | null>;
  locked: boolean;
  startAudio: () => unknown;
  hearNotes: (midis: number[], together?: boolean, velocity?: number, gap?: number) => void;
  playCoachNote: (midi: number) => CoachSnapshot;
  /** The pitches the app sounds for a key under Settings Transpose and part octaves. */
  soundingNotes: (midi: number) => number[];
  showCoach: (wasCompleted: boolean, snap: CoachSnapshot) => void;
  setCoachSnap: (snap: CoachSnapshot) => void;
  judged: (j: Judgement) => void;
  rerender: () => void;
  /** Test seam: replaces the microphone, detector or frame scheduler. */
  sessionDeps?: Partial<ListenDeps>;
}

export interface ListenView {
  coachSnap: CoachSnapshot;
  practiceMode: PracticeMode;
  running: boolean;
  review: boolean;
}

export interface ListenController {
  /** Runs in the toggle's click; `ctx` was unlocked in that gesture (null when Web Audio is missing). */
  toggle(ctx: AudioContext | null): void;
  /** Turns listening off and clears its panel; a no-op when already off. */
  stop(): void;
  view(v: ListenView): { on: boolean; panel: ListenControls | null; keyClass: (midi: number) => string };
}

export function createListenController(app: () => ListenApp): ListenController {
  let on = false;
  let wanted = false;
  let state: ListenState = "off";
  let heard: number[] | null = null;
  let flash = new Set<number>();
  // A verdict belongs to the coach snapshot it produced; any later coach change hides it.
  let verdict: { text: string; snap: CoachSnapshot } | null = null;
  let tuning: Tuning = { transpose: 0, cents: 0 };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const meterRef: Box<HTMLSpanElement | null> = { current: null };
  const render = () => app().rerender();

  const clearFlashes = () => {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    flash = new Set();
  };

  /** Lights `notes` blue for a moment, after `delayMs`: what the mic heard, or the order Show me plays. */
  const flashLater = (notes: number[], delayMs = 0) => {
    const later = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };
    later(() => {
      const lit = new Set(notes);
      flash = lit;
      render();
      later(() => {
        if (flash !== lit) return;
        flash = new Set();
        render();
      }, 450);
    }, delayMs);
  };

  // Leaving the page or hiding it turns listening off; the learner turns it back on.
  const hide = () => stop();
  const vis = () => {
    if (document.visibilityState === "hidden") stop();
  };
  // A tap on the glass can sound like a note to the mic: an empty mark makes the detector skip that onset.
  const tap = () => app().listenRef.current?.mark([]);
  const setOn = (next: boolean) => {
    if (next === on) return;
    on = next;
    const method = next ? "addEventListener" : "removeEventListener";
    window[method]("pagehide", hide);
    document[method]("visibilitychange", vis);
    window[method]("pointerdown", tap, true);
  };

  function stop(): void {
    if (!wanted && !on && state === "off") return;
    wanted = false;
    const { listenRef } = app();
    listenRef.current?.stop();
    listenRef.current = null;
    clearFlashes();
    setOn(false);
    state = "off";
    heard = null;
    verdict = null;
    render();
  }

  /** Where a heard strike goes right now: the coach, the play-along judge, or only the readout. */
  const routeNow = () => {
    const a = app();
    const session = a.sessionRef.current;
    const original = a.originalAudio.current;
    return listenRoute({
      studio: a.studioModeRef.current,
      mode: a.practiceRef.current.mode,
      review: a.practiceRef.current.review,
      session: session ? { timing: session.judge != null } : null,
      appAudioPlaying: (original != null && !original.paused) || isVideoSounding(),
    });
  };

  const onHeard = (event: HeardEvent) => {
    heard = event.notes;
    render();
    flashLater(event.notes);
    const session = app().sessionRef.current;
    if (!session?.judge || routeNow() !== "timing") return;
    let last: Judgement | null = null;
    const anyOctave = app().practiceRef.current.anyOctave === true;
    for (const hit of timingHits(event, session.origin)) {
      last = anyOctave ? session.judge.onPlayed(hit.midi, hit.t, true) : session.judge.onPlayed(hit.midi, hit.t);
    }
    if (last) app().judged(last);
  };

  const start = (ctx: AudioContext | null) => {
    wanted = true;
    setOn(true);
    if (!ctx) {
      state = "unsupported";
      render();
      return;
    }
    state = "asking";
    render();
    const a = app();
    if (a.locked) void a.startAudio();
    if (a.listenRef.current) return;
    tuning = loadTuning();
    const session = createListenSession({
      ctx,
      tuning,
      sounding: (note) => app().soundingNotes(note),
      getExpected: () => {
        if (routeNow() !== "wait") return null;
        const snap = app().coachRef.current.snapshot();
        const anyOctave = app().practiceRef.current.anyOctave === true;
        return snap.targetNotes.length ? { expected: snap.targetNotes, matched: snap.matchedNotes, anyOctave } : null;
      },
      onVerdict: (v) => {
        const now = app();
        const snap = now.coachRef.current.snapshot();
        const { notes, message } = coachInputsFor(v, snap.targetNotes, snap.matchedNotes);
        let shown: CoachSnapshot | null = null;
        for (const midi of notes) shown = now.playCoachNote(midi);
        if (!shown) {
          shown = now.coachRef.current.snapshot();
          now.setCoachSnap(shown);
        }
        verdict = { text: message, snap: shown };
        render();
      },
      onHeard,
      onLevel: (db) => meterRef.current?.style.setProperty("--level", String(Math.max(0, Math.min(1, (db + 80) / 60)))),
      onState: (next) => {
        state = next;
        if (next === "ended" || next === "failed") {
          // The session already released the mic; the toggle goes off and the panel says why.
          wanted = false;
          app().listenRef.current = null;
          clearFlashes();
          setOn(false);
        }
        render();
      },
      ...a.sessionDeps,
    });
    a.listenRef.current = session;
    session.start().catch(() => {
      state = "error";
      render();
    });
  };

  return {
    toggle: (ctx) => (on ? stop() : start(ctx)),
    stop,
    view(v) {
      const c = v.coachSnap;
      const panel: ListenControls | null =
        on || state === "ended" || state === "failed"
          ? {
              on,
              state,
              judging: v.practiceMode !== "listen" && !v.review,
              waitStep: v.practiceMode === "wait" && !v.running && !v.review,
              heard,
              verdict: verdict?.snap === c && v.practiceMode === "wait" ? verdict.text : null,
              coach: c,
              tuning,
              meterRef,
              onResume: () => app().listenRef.current?.resume(),
              onHear: () => app().hearNotes(c.targetNotes, true, 60),
              onShow: () => {
                // hearNotes starts each note 60 ms ahead, 0.4 s apart; each key lights as its note plays.
                app().hearNotes(c.targetNotes, false, 60, 0.4);
                c.targetNotes.forEach((midi, i) => flashLater([midi], 60 + i * 400));
              },
              onSkip: () => {
                const coach = app().coachRef.current;
                const wasCompleted = coach.completed;
                app().showCoach(wasCompleted, coach.skipStep());
              },
              onRecheck: () => app().setCoachSnap(app().coachRef.current.startRecheck()),
              onCheckKeyboard: (done) => app().listenRef.current?.captureNext((event) => done(tuningFromStrike(event, 60))),
              onCancelCheck: () => app().listenRef.current?.captureNext(null),
              onUseTuning: (t) => {
                app().listenRef.current?.setTuning(t);
                tuning = t;
                render();
                saveTuning(t);
              },
            }
          : null;
      return {
        on,
        panel,
        // Red for the latest wrong note and blue for what the mic just heard, only while listening.
        keyClass: (midi) => (on ? `${c.lastWrong === midi ? " wrong" : ""}${flash.has(midi) ? " heard" : ""}` : ""),
      };
    },
  };
}
