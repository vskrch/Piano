import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AttackToken } from "../../contracts/engine";
import { PianoEngine } from "../engine/engine";
import { DEFAULT_EFFECTS, type ChorusId, type EffectSettings, type EqId, type ReverbId } from "../engine/dsp";
import { loadPack } from "../packs/loader";
import { DEFAULT_PRESET, INTERNAL_PRESETS, playablePreset, searchPresets } from "../packs/catalog";
import { hitTest, keyAt, layoutDualRow, layoutKeyboard, whiteKeysIn } from "./geometry";
import { PointerRouter } from "../input/pointers";
import { acceptsPointer, coalescedClientPoints, localFromClient } from "../input/surface";
import { isTypingTarget, keyToMidi } from "../input/keyboard";
import { clampFloat, clampInt } from "../input/sanitize";
import { manualVelocity, velocityFromPosition, type ResponseCurve } from "../input/velocity";
import { clampTo61, noteName, sargamName, tonicPitchClass, MIDI_MAX, MIDI_MIN } from "../music/pitch";
import { forcedMissingFromSearch, missingApiMessages, probeCapabilities } from "../diagnostics/capabilities";
import { TakeJournal, writeSmf, smfLossWarnings, type JournalChunk, type TakeEvent } from "../takes/journal";
import { ReplayEngine } from "../takes/replay";
import { ReplayClock } from "../takes/replayClock";
import { clearTakeChunks, deleteTake, exportProject, importProject, listTakes, recoverTakes, saveTake, type TakeRecord } from "../takes/projects";
import { exportTakeWav } from "../takes/render";
import { Transport } from "../clock/transport";
import { AudioScheduler } from "../clock/scheduler";
import { TapTempo, countInEnd, type MetronomeConfig } from "../clock/metronome";
import { loadPrefs, persistJournalChunk, savePrefs, idbStore } from "../offline/idb";
import { createChunkQueue } from "./persistQueue";
import { packAvailable, pruneStalePackSamples } from "../offline/packs";
import { requestMidi, MidiFifo } from "../input/midi";
import { estimateStorage } from "../offline/quota";
import { UpdateGate } from "../offline/update";
import type { FingerCue, PracticeProgram } from "../learn/lessons";
import type { CourseUnit } from "../learn/course";
import type { Arrangement } from "../learn/arrange";
import { PracticeCoach, type CoachSnapshot, type HandChoice } from "../learn/coach";
import {
  adviceFor,
  expectedNotes,
  LookaheadPlayer,
  parseProgress,
  passageSeconds,
  planNotes,
  recordResult,
  stepAtTime,
  TimingJudge,
  waitStars,
  type Judgement,
  type PlannedNote,
  type PracticeMode,
  type ProgressMap,
  type Scope,
  type TimingResult,
} from "../learn/session";
import type { TranscriptionResult } from "../learn/transcribe";
import type { AnalysisStep } from "../learn/songAnalysis";
import { NoteHighway } from "./NoteHighway";
import { downloadBlob } from "./download";
import { loadLook, loadOptionsOpen, saveLook, saveOptionsOpen, type LabelStyle, type SettingsTab, type ThemeChoice, type ViewMode } from "./options";
import { fitsWindow, foldForCoach, followStart, loadAnyOctave, saveAnyOctave, windowAt } from "./follow";
import type { ListenSession } from "./listenSession";
import type { ListenApp, ListenController } from "./listenController";

const LearnPanel = lazy(() => import("./LearnPanel"));
const SongLabPanel = lazy(() => import("./SongLabPanel"));
const StandView = lazy(() => import("./StandView"));
const StickyView = lazy(() => import("./StickyView"));
const FirstRun = lazy(() => import("./FirstRun"));
const SettingsPanel = lazy(() => import("./SettingsPanel"));
const STICKY_VERSIONS: Array<{ level: Arrangement; label: string }> = [
  { level: "melody", label: "Tune" },
  { level: "melody-bass", label: "Tune + bass" },
  { level: "full", label: "All notes" },
];
const LISTEN_LOAD_ERROR = "Couldn't load Play on my piano. Check the connection and tap again.";

type StudioMode = "play" | "learn" | "songlab";

const EMPTY_PROGRAM: PracticeProgram = {
  id: "none", title: "", subtitle: "", source: "lesson", level: "Beginner", bpm: 80, keySignature: "C Major",
  suggestedStartMidi: 48, handTip: "", acts: [], steps: [],
};

const PROGRESS_KEY = "piano61.progress";
const ANALYSIS_STEP_TEXT: Record<AnalysisStep, string> = {
  fetch: "Fetching the YouTube audio",
  load: "Loading the on-device AI. The first song downloads about 22 MB, then it works offline.",
  voice: "Separating the vocals",
  melody: "Following the sung melody",
  notes: "Finding notes, chords and bass",
  cloud: "Sending the song to the cloud service",
};
const LEGACY_DONE_KEY = "piano61.completedLessons";
const WELCOME_KEY = "piano61.welcome.v1";

function welcomeSeen(): boolean {
  try {
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem(WELCOME_KEY) === "done";
  } catch {
    return false;
  }
}

/** Stored lesson progress, including lessons finished before stars existed. */
function loadProgress(): ProgressMap {
  try {
    if (typeof localStorage === "undefined") return {};
    let progress = parseProgress(localStorage.getItem(PROGRESS_KEY));
    const legacy = JSON.parse(localStorage.getItem(LEGACY_DONE_KEY) ?? "[]") as unknown;
    if (Array.isArray(legacy)) {
      for (const id of legacy) if (typeof id === "string" && !progress[id]) progress = recordResult(progress, id, "wait", 1, 0.6, 0);
    }
    return progress;
  } catch {
    return {};
  }
}

function saveProgressMap(progress: ProgressMap): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    /* storage disabled: progress lasts for this visit */
  }
}

/** How far ahead (seconds) the keyboard window looks: the highway shows 2.5 s of falling notes. */
const LOOKAHEAD_SEC = 2.5;

const JUDGEMENT_TEXT: Record<Judgement, string> = {
  perfect: "Perfect!",
  good: "Good",
  early: "A little early",
  late: "A little late",
  wrong: "Wrong key — watch the falling notes",
};

function spanFor(view: ViewMode, width: number): { start: number; end: number; octaves: number } {
  if (view === "overview") return { start: MIDI_MIN, end: MIDI_MAX, octaves: 5 };
  const oct = view === "1" || width < 420 ? 1 : view === "3" && width > 980 ? 3 : 2;
  return { start: 48, end: 48 + oct * 12, octaves: oct };
}

function keyLabel(midi: number, style: LabelStyle, tonic: number): string {
  if (style === "off") return "";
  if (style === "sargam") return sargamName(midi, tonic);
  if (style === "flats") return noteName(midi, "flats");
  if (style === "solfege") return noteName(midi, "solfege");
  // Plain letters: the octave number only on C, to show where each group starts.
  if (style === "letters") return midi % 12 === 0 ? noteName(midi, "scientific") : noteName(midi, "sharps").replace(/-?\d+$/, "");
  return noteName(midi, style === "sharps" ? "sharps" : "scientific");
}

/**
 * Let an installed worker take control before the pack is fetched. Those sample responses are
 * then available to the offline content cache instead of silently bypassing it on the first run.
 */
async function waitForServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  await Promise.race([
    navigator.serviceWorker.ready.then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
  ]);
}

interface Session {
  kind: "listen" | "timing";
  origin: number;
  end: number;
  program: PracticeProgram;
  notes: PlannedNote[];
  /** Every note of the passage, both hands: what the keyboard window follows. */
  all: PlannedNote[];
  scope: Scope;
  speed: number;
  /** True only when the run covers the whole lesson from step 0 (not an act, range or recheck). */
  wholeRun: boolean;
  judge: TimingJudge | null;
  timer: number;
  /** Elapsed lesson time at the moment the window was hidden, or null while running. */
  pausedElapsed: number | null;
}

export function App() {
  const engineRef = useRef(new PianoEngine());
  const journalRef = useRef(new TakeJournal());
  const transportRef = useRef(new Transport());
  const schedulerRef = useRef(new AudioScheduler());
  const replayRef = useRef(new ReplayEngine());
  const replayClock = useRef(new ReplayClock());
  const replayFrom = useRef(-1);
  const midiHeld = useRef(new Map<string, number>());
  const midiFifo = useRef(new MidiFifo());
  const tapRef = useRef(new TapTempo());
  const keysRef = useRef<HTMLDivElement>(null);
  const originRef = useRef({ left: 0, top: 0 });
  const keyboardHeld = useRef(new Set<number>());
  const keyboardMidi = useRef(new Map<string, number>());
  const playbackHeld = useRef(new Set<number>());
  const sessionHeld = useRef(new Set<number>());
  const analysisRequest = useRef<AbortController | null>(null);
  const recordTimer = useRef<number | null>(null);
  const autoTimer = useRef<number | null>(null);
  const updateTimer = useRef<number | null>(null);
  const loadingPack = useRef(false);
  const heldPaint = useRef(0);
  const handlerTimes = useRef<number[]>([]);
  const chunkQueue = useRef<ReturnType<typeof createChunkQueue> | null>(null);
  chunkQueue.current ??= createChunkQueue((chunk) => persistJournalChunk(chunk));
  const sessionRequest = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const pauseRef = useRef<() => void>(() => undefined);
  const songTuningRef = useRef<number | undefined>(undefined);
  // The microphone listener while "Play on my piano" is on; every app note is marked so the mic ignores it.
  const listenRef = useRef<ListenSession | null>(null);
  const playerRef = useRef(new LookaheadPlayer({
    noteOn: (token, velocity, when) => {
      engineRef.current.noteOn(token, velocity, when, songTuningRef.current);
      listenRef.current?.mark([token.note], when);
    },
    noteOff: (token, when) => engineRef.current.noteOff(token, when),
    cancelNote: (token, when) => engineRef.current.cancelNote(token, when),
  }));

  // Learning state
  const coachRef = useRef<PracticeCoach>(new PracticeCoach(EMPTY_PROGRAM));
  const studioModeRef = useRef<StudioMode>("play");
  const practiceRef = useRef<{ review: boolean; mode: PracticeMode; hand: HandChoice; speed: number; anyOctave: boolean }>({ review: false, mode: "wait", hand: "both", speed: 1, anyOctave: false });
  // What the keyboard window and step follow read from timers: the view, and every planned note of the passage.
  const followRef = useRef({ view: "2" as ViewMode, octaves: 2 });
  const planCache = useRef<{ program: PracticeProgram; key: string; notes: PlannedNote[] } | null>(null);
  const lastStep = useRef<number | null>(null);
  const originalTimer = useRef<number | null>(null);
  // The control that opened the Stand view dialog, so focus returns there when it closes.
  const standReturnFocus = useRef<HTMLElement | null>(null);
  const standOpenRef = useRef(false);
  const spaceDown = useRef(false);

  const [studioMode, setStudioMode] = useState<StudioMode>("play");
  const [standOpen, setStandOpen] = useState(false);
  // The open sheet shows the tune as sticky notes instead of the detailed Stand view.
  const [sticky, setSticky] = useState(false);
  // While Sticky notes teaches a beginner, any octave counts; the saved choice stays as it was.
  const [teaching, setTeaching] = useState(false);
  const [course, setCourse] = useState<{ units: CourseUnit[]; lessons: PracticeProgram[] } | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<string>("step-1-middle-c");
  const [progress, setProgress] = useState<ProgressMap>(loadProgress);
  const [coachSnap, setCoachSnap] = useState<CoachSnapshot>(() => coachRef.current.snapshot());
  const [welcomeOpen, setWelcomeOpen] = useState(() => !welcomeSeen());
  const previewId = useRef(0);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("wait");
  const [hand, setHand] = useState<HandChoice>("both");
  const [practiceSpeed, setPracticeSpeed] = useState(1);
  const [anyOctave, setAnyOctave] = useState(loadAnyOctave);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [playStep, setPlayStep] = useState<number | null>(null);
  const [originalPlaying, setOriginalPlaying] = useState(false);
  const [running, setRunning] = useState<Session["kind"] | null>(null);
  const [sessionPaused, setSessionPaused] = useState(false);
  const [timingResult, setTimingResult] = useState<TimingResult | null>(null);
  const [judgement, setJudgement] = useState<string | null>(null);
  // "Play on my piano" loads its controller (and the microphone listener) on the first toggle only.
  const listenLoad = useRef<Promise<ListenController> | null>(null);
  // True from the first tap until the controller chunk settles; taps in between are ignored, never queued.
  const listenLoading = useRef(false);
  const listenApp = useRef<ListenApp | null>(null);
  const [listenCtl, setListenCtl] = useState<ListenController | null>(null);
  const [, setListenTick] = useState(0);

  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const originalAudio = useRef<HTMLAudioElement>(null);
  const [review, setReview] = useState(false);
  const [songResult, setSongResult] = useState<TranscriptionResult | null>(null);
  const [songPrograms, setSongPrograms] = useState<Record<Arrangement, PracticeProgram> | null>(null);
  const [originalAvailable, setOriginalAvailable] = useState(false);
  const [arrangement, setArrangement] = useState<Arrangement>("melody");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeMessage, setAnalyzeMessage] = useState<string | null>(null);
  const [analyzeProgress, setAnalyzeProgress] = useState<number | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [handlerP95, setHandlerP95] = useState<number | null>(null);
  const [status, setStatus] = useState("Locked");
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("Development sound • Salamander Grand");
  const [view, setView] = useState<ViewMode>("2");
  const [prefsReady, setPrefsReady] = useState(false);
  const [startMidi, setStartMidi] = useState(48);
  const [dualStart, setDualStart] = useState(60);
  const [held, setHeld] = useState<Set<number>>(new Set());
  const [master, setMaster] = useState(0.8);
  const [transpose, setTranspose] = useState(0);
  const [a4, setA4] = useState(440);
  const [sustain, setSustain] = useState(false);
  const [metro, setMetro] = useState(false);
  const [bpm, setBpm] = useState(120);
  const [meter, setMeter] = useState({ n: 4, d: 4 });
  const [subdiv, setSubdiv] = useState(1);
  const [metroLevel, setMetroLevel] = useState(0.2);
  const [countIn, setCountIn] = useState(0);
  const [split, setSplit] = useState(false);
  const [dual, setDual] = useState(false);
  const [splitPoint, setSplitPoint] = useState(54);
  const [velMode, setVelMode] = useState<"manual" | "position">("manual");
  const [touchCurve, setTouchCurve] = useState<ResponseCurve>("medium");
  const [manualVel, setManualVel] = useState(96);
  const [caps, setCaps] = useState(() =>
    typeof window === "undefined" ? null : probeCapabilities(forcedMissingFromSearch(window.location.search)),
  );
  const [size, setSize] = useState({ w: 800, h: 280 });
  const [viewportH, setViewportH] = useState(() => (typeof window === "undefined" ? 800 : window.innerHeight));
  const [recording, setRecording] = useState(false);
  const [recordPending, setRecordPending] = useState(false);
  const [beat, setBeat] = useState(0);
  const [midiState, setMidiState] = useState("MIDI off");
  const [activePreset, setActivePreset] = useState(DEFAULT_PRESET);
  const [stagedPreset, setStagedPreset] = useState<string | null>(null);
  const [missingPresets, setMissingPresets] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [fx, setFx] = useState<EffectSettings>({ ...DEFAULT_EFFECTS });
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [loadedTake, setLoadedTake] = useState<string | null>(null);
  const [recoveredTakes, setRecoveredTakes] = useState(0);
  const [playState, setPlayState] = useState("stopped");
  const [storageText, setStorageText] = useState("");
  const [updateText, setUpdateText] = useState("idle");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("sound");
  const [showAll, setShowAll] = useState(loadOptionsOpen);
  const showEverything = (open: boolean) => {
    setShowAll(open);
    saveOptionsOpen(open);
  };
  const [labels, setLabels] = useState<LabelStyle>(() => loadLook().labels);
  const [perfMode, setPerfMode] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(() => loadLook().theme);
  const [latch, setLatch] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [dualVol, setDualVol] = useState(0.7);
  const [splitVol, setSplitVol] = useState(0.8);
  const [mainVol, setMainVol] = useState(1);
  const [dualOct, setDualOct] = useState(0);
  const [splitOct, setSplitOct] = useState(0);
  const [mainOct, setMainOct] = useState(0);
  const [keyHeight, setKeyHeight] = useState(250);
  const [offlineCopy, setOfflineCopy] = useState("development-only");
  const [packBytes, setPackBytes] = useState(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const updateGate = useRef(new UpdateGate());
  const updateRequested = useRef(false);
  const recoveryRef = useRef<Promise<number> | null>(null);
  const metroLevelRef = useRef(0.2);
  metroLevelRef.current = metroLevel;

  standOpenRef.current = standOpen;

  useEffect(() => {
    if (!standOpen) return;
    return () => {
      const target = standReturnFocus.current;
      standReturnFocus.current = null;
      target?.focus?.();
    };
  }, [standOpen]);

  useEffect(() => {
    if (perfMode) setStandOpen(false);
  }, [perfMode]);

  useEffect(() => {
    studioModeRef.current = studioMode;
  }, [studioMode]);

  useEffect(() => {
    practiceRef.current = { review, mode: practiceMode, hand, speed: practiceSpeed, anyOctave: anyOctave || teaching };
  }, [review, practiceMode, hand, practiceSpeed, anyOctave, teaching]);

  const activeLesson = useMemo(
    () => course?.lessons.find((l) => l.id === activeLessonId) ?? course?.lessons[0] ?? null,
    [course, activeLessonId],
  );
  const songProgram = songPrograms?.[arrangement] ?? null;
  const activeProgram: PracticeProgram | null =
    studioMode === "learn" ? activeLesson : studioMode === "songlab" ? songProgram : null;
  songTuningRef.current = studioMode === "songlab" ? songResult?.summary.tuningCents : undefined;
  const tonic = (studioMode === "songlab" ? songResult?.summary.saPitchClass : undefined) ?? tonicPitchClass(activeProgram?.keySignature ?? "C");

  const span = spanFor(view, size.w);
  followRef.current = { view, octaves: span.octaves };
  const endMidi = view === "overview" ? MIDI_MAX : Math.min(MIDI_MAX, startMidi + span.octaves * 12);
  const layout = useMemo(() => {
    if (view === "dual") {
      return layoutDualRow({
        width: size.w,
        height: size.h,
        leftStart: startMidi,
        rightStart: dualStart,
        octaves: size.w < 420 ? 1 : 2,
      });
    }
    return layoutKeyboard({
      width: size.w,
      height: size.h,
      startMidi: view === "overview" ? MIDI_MIN : startMidi,
      endMidi,
    });
  }, [size, startMidi, endMidi, view, dualStart]);

  const presets = searchPresets(query, null, favorites);
  const audioMissing = caps ? !caps.audioContext : false;

  const metroCfg = (): MetronomeConfig => ({
    bpm,
    numerator: meter.n,
    denominator: meter.d,
    subdivision: subdiv,
    accent: meter.n > 0,
    level: metroLevel,
    countInBars: countIn,
  });

  const queuePersist = (chunk: JournalChunk) => {
    chunkQueue.current?.push(chunk);
  };

  const logEvent = (ev: Omit<TakeEvent, "serial">) => {
    const chunk = journalRef.current.append(ev);
    if (chunk) queuePersist(chunk);
  };

  const refreshSurface = () => {
    const el = keysRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    originRef.current = { left: r.left + el.clientLeft, top: r.top + el.clientTop };
    const w = el.clientWidth;
    const h = el.clientHeight;
    setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    const nextViewportH = window.innerHeight;
    setViewportH((prev) => (prev === nextViewportH ? prev : nextViewportH));
  };

  const scheduleHeld = () => {
    if (heldPaint.current) return;
    heldPaint.current = requestAnimationFrame(() => {
      heldPaint.current = 0;
      const next = new Set<number>(routerRef.current?.heldMidis() ?? []);
      for (const midi of midiHeld.current.values()) next.add(midi);
      for (const midi of keyboardHeld.current) next.add(midi);
      for (const midi of playbackHeld.current) next.add(midi);
      for (const midi of sessionHeld.current) next.add(midi);
      setHeld((prev) => {
        if (prev.size !== next.size) return next;
        for (const midi of next) if (!prev.has(midi)) return next;
        return prev;
      });
      if (handlerTimes.current.length) {
        const sorted = [...handlerTimes.current].sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        if (p95 != null) setHandlerP95(p95);
      }
    });
  };

  const updateProgress = (lessonId: string, mode: PracticeMode, stars: number, score: number) => {
    setProgress((prev) => {
      const next = recordResult(prev, lessonId, mode, stars, score);
      saveProgressMap(next);
      return next;
    });
  };

  // Keep the current target visible even when an input listener was registered earlier; recenter when playback ends.
  useEffect(() => {
    if (running || originalPlaying) return;
    if (!activeProgram || !coachSnap.targetNotes.length || view === "overview") return;
    const notes = [...coachSnap.targetNotes, ...coachSnap.autoNotes];
    const spanSemi = span.octaves * 12;
    if (!fitsWindow(notes, spanSemi)) {
      setView("overview");
      return;
    }
    setStartMidi((prev) => followStart(prev, notes, spanSemi));
  }, [activeProgram, coachSnap.targetNotes, coachSnap.autoNotes, view, span.octaves, running, originalPlaying]);

  /** Plays the other hand's notes of a step the learner just completed (Waiting mode, one hand). */
  const playAccompaniment = (index: number) => {
    const engine = engineRef.current;
    const ctx = engine.context;
    if (!ctx || engine.state !== "ready") return;
    const now = ctx.currentTime;
    const { hand, speed } = practiceRef.current;
    const notes = planNotes(coachRef.current.program, { start: index, end: index + 1 }, { hand, speed, include: "accompaniment" });
    for (const n of notes) {
      const token: AttackToken = { id: `acc-${n.id}-${now}`, origin: "playback", sourceId: "lesson", note: n.midi };
      engine.noteOn(token, n.velocity, now + n.on, songTuningRef.current);
      listenRef.current?.mark([n.midi], now + n.on);
      engine.noteOff(token, now + n.off);
    }
  };

  const notifyCoach = (midi: number) => {
    if (studioModeRef.current === "play") return;
    const session = sessionRef.current;
    if (session?.judge) {
      const ctx = engineRef.current.context;
      const t = (ctx ? ctx.currentTime : performance.now() / 1000) - session.origin;
      const judge = session.judge;
      queueMicrotask(() => setJudgement(JUDGEMENT_TEXT[judge.onPlayed(midi, t, practiceRef.current.anyOctave)]));
      return;
    }
    if (session || practiceRef.current.review || practiceRef.current.mode !== "wait") return;
    queueMicrotask(() => {
      const snap = practiceRef.current.anyOctave ? coachRef.current.snapshot() : null;
      playCoachNote(snap ? foldForCoach(midi, true, snap.targetNotes, snap.matchedNotes) : midi);
    });
  };

  /** Shows a coach transition; stars count only when a whole-lesson run (not an act, a range, a jump or a recheck) has just finished. */
  const showCoach = (wasCompleted: boolean, snap: CoachSnapshot) => {
    setCoachSnap(snap);
    if (!wasCompleted && snap.completed && snap.wholeRun && snap.activeActIndex === null && snap.range === null && snap.recheck === null) {
      updateProgress(snap.programId, "wait", waitStars(snap.accuracy), snap.accuracy / 100);
    }
  };

  /** One note played in Wait for me, from a screen key, a computer key, MIDI or the microphone. */
  const playCoachNote = (midi: number) => {
    const coach = coachRef.current;
    const step = coach.currentStep();
    const wasCompleted = coach.completed;
    const res = coach.onNotePlayed(midi);
    if (res.advanced && step && practiceRef.current.hand !== "both") playAccompaniment(step.index);
    showCoach(wasCompleted, res.snapshot);
    return res.snapshot;
  };

  // Steps that belong only to the other hand play on their own, then the lesson moves on.
  useEffect(() => {
    if (review || studioMode === "play" || practiceMode !== "wait" || hand === "both" || running) return;
    const coach = coachRef.current;
    const step = coach.currentStep();
    if (!step || !coach.isAutoStep() || status !== "Ready") return;
    playAccompaniment(step.index);
    autoTimer.current = window.setTimeout(() => {
      autoTimer.current = null;
      const wasCompleted = coachRef.current.completed;
      showCoach(wasCompleted, coachRef.current.advanceAuto());
    }, Math.max(150, step.durationMs / practiceSpeed));
    return () => {
      if (autoTimer.current != null) window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
    };
    // playAccompaniment reads refs only.
  }, [review, coachSnap.stepIndex, coachSnap.programId, hand, practiceMode, practiceSpeed, studioMode, running, status]);

  /** Sets the playing step only when it changes. */
  const setStep = (step: number | null) => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    setPlayStep(step);
  };

  /** Every note of the passage for both hands at this speed, planned once per passage and speed. */
  const planAll = (program: PracticeProgram, scope: Scope, speed: number): PlannedNote[] => {
    const key = `${scope.start}:${scope.end}:${speed}`;
    const c = planCache.current;
    if (c?.program === program && c.key === key) return c.notes;
    const notes = planNotes(program, scope, { hand: "both", include: "all", speed });
    planCache.current = { program, key, notes };
    return notes;
  };

  /** The playing step and the keyboard window follow the music; both are set only when they change. */
  const followMusic = (program: PracticeProgram, scope: Scope, speed: number, nowSec: number, notes: readonly PlannedNote[]) => {
    setStep(stepAtTime(program, scope, speed, nowSec));
    const { view: shown, octaves } = followRef.current;
    if (shown === "overview" || shown === "dual") return;
    setStartMidi((prev) => windowAt(prev, notes, nowSec, LOOKAHEAD_SEC, octaves * 12));
  };

  const finishSession = (stopped: boolean) => {
    sessionRequest.current++;
    engineRef.current.stopClicks("count");
    const session = sessionRef.current;
    if (!session) return;
    setStep(null);
    window.clearInterval(session.timer);
    const ctx = engineRef.current.context;
    if (stopped) playerRef.current.stop(ctx ? ctx.currentTime : 0);
    sessionRef.current = null;
    sessionHeld.current = new Set();
    setRunning(null);
    setSessionPaused(false);
    scheduleHeld();
    if (stopped) return;
    if (session.judge) {
      const result = session.judge.finish();
      setTimingResult(result);
      setJudgement(adviceFor(result, practiceRef.current.speed));
      if (session.wholeRun) updateProgress(session.program.id, "timing", result.stars, result.score);
    } else {
      updateProgress(session.program.id, "listen", 0, 0);
    }
  };

  const tickSession = () => {
    const session = sessionRef.current;
    const ctx = engineRef.current.context;
    if (!session || !ctx) return;
    const now = ctx.currentTime;
    playerRef.current.pump(now);
    const sounding = new Set<number>();
    for (const n of session.notes) if (session.origin + n.on <= now && now < session.origin + n.off) sounding.add(clampTo61(n.midi));
    sessionHeld.current = sounding;
    scheduleHeld();
    followMusic(session.program, session.scope, session.speed, now - session.origin, session.all);
    if (now > session.end) {
      finishSession(false);
      if (coachRef.current.loopAct) startSession(session.kind);
    }
  };

  /** Listen (the app plays the passage) or Play in time (count-in, the app plays the other hand, timing scored). */
  const startSession = (kind: Session["kind"]) => {
    setReview(false);
    stopOriginalClock();
    originalAudio.current?.pause();
    finishSession(true);
    setTimingResult(null);
    setJudgement(null);
    const request = sessionRequest.current;
    const program = coachRef.current.program;
    if (!program.steps.length || audioMissing) return;
    const go = () => {
      const engine = engineRef.current;
      const ctx = engine.context;
      if (request !== sessionRequest.current || !ctx || engine.state !== "ready" || coachRef.current.program !== program) return;
      const { hand: playing, speed } = practiceRef.current;
      const scope = coachRef.current.scopeBounds();
      const beatSec = 60 / (program.bpm * speed);
      const countIn = kind === "timing" ? 4 * beatSec : 0;
      const origin = ctx.currentTime + 0.15 + countIn;
      for (let i = 0; kind === "timing" && i < 4; i++) {
        const at = origin - countIn + i * beatSec;
        engine.click(i === 0, at, 0.35, "count");
        listenRef.current?.mark([], at);
      }
      const notes = planNotes(program, scope, { hand: playing, include: kind === "listen" ? "all" : "accompaniment", speed });
      playerRef.current.start(notes, origin);
      const judge = kind === "timing" ? new TimingJudge(expectedNotes(program, scope, playing, speed)) : null;
      sessionRef.current = {
        kind, origin, program, notes, judge, scope, speed,
        wholeRun: coachRef.current.snapshot().wholeRun,
        all: kind === "listen" ? notes : planAll(program, scope, speed),
        end: origin + passageSeconds(program, scope, speed) + 0.5,
        timer: window.setInterval(tickSession, 40),
        pausedElapsed: null,
      };
      setRunning(kind);
      setJudgement(kind === "timing" ? "Count in: 1 · 2 · 3 · 4 — then play each note as it reaches the keys." : null);
      tickSession();
    };
    if (engineRef.current.state !== "ready") void startAudio().then(go);
    else go();
  };

  const applyOriginalRate = () => {
    const audio = originalAudio.current as (HTMLAudioElement & { webkitPreservesPitch?: boolean }) | null;
    if (!audio) return;
    const { review: reviewing, speed } = practiceRef.current;
    audio.playbackRate = reviewing ? 1 : speed;
    audio.preservesPitch = true;
    if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = true;
  };
  useEffect(applyOriginalRate, [review, practiceSpeed, originalFile]);

  // While the original recording plays, it is the clock: steps and the keyboard window follow it.
  const originalNow = () => {
    const first = coachRef.current.program.steps[coachRef.current.scopeBounds().start];
    const audio = originalAudio.current;
    return audio && first ? (audio.currentTime - first.startMs / 1000) / practiceRef.current.speed : null;
  };
  const originalTick = () => {
    const audio = originalAudio.current;
    const { program } = coachRef.current;
    const scope = coachRef.current.scopeBounds();
    const now = originalNow();
    if (!audio || audio.paused || audio.ended || practiceRef.current.review) return stopOriginalClock();
    const first = program.steps[scope.start];
    if (first && audio.currentTime >= first.startMs / 1000 + passageSeconds(program, scope, 1)) {
      audio.pause();
      return stopOriginalClock();
    }
    const { speed } = practiceRef.current;
    if (now != null) followMusic(program, scope, speed, now, planAll(program, scope, speed));
  };
  const stopOriginalClock = () => {
    if (originalTimer.current == null) return;
    window.clearInterval(originalTimer.current);
    originalTimer.current = null;
    setOriginalPlaying(false);
    setStep(null);
  };
  const originalPlay = () => {
    finishSession(true);
    applyOriginalRate();
    if (practiceRef.current.review || originalTimer.current != null) return;
    originalTimer.current = window.setInterval(originalTick, 40);
    setOriginalPlaying(true);
    originalTick();
  };
  // Closing Review while the Original is still playing resumes the follow clock without a new play event.
  useEffect(() => {
    if (review) return;
    const audio = originalAudio.current;
    if (!audio || audio.paused || audio.ended || originalTimer.current != null) return;
    originalTimer.current = window.setInterval(originalTick, 40);
    setOriginalPlaying(true);
    originalTick();
  }, [review]);
  // Changing act or range while the Original plays seeks to the new scope's first step.
  const originalScopeKey = `${coachSnap.programId}:${coachSnap.activeActIndex ?? ""}:${coachSnap.range?.start ?? ""}:${coachSnap.range?.end ?? ""}`;
  useEffect(() => {
    if (originalTimer.current == null) return;
    const first = coachRef.current.program.steps[coachRef.current.scopeBounds().start];
    const audio = originalAudio.current;
    if (!first || !audio) return;
    audio.currentTime = first.startMs / 1000;
    originalTick();
  }, [originalScopeKey]);
  useEffect(() => () => {
    if (originalTimer.current != null) window.clearInterval(originalTimer.current);
  }, []);
  const originalClock = useMemo(() => (originalPlaying && !review ? originalNow : null), [originalPlaying, review]);

  const sessionClock = useMemo(
    () => (running ? () => {
      const session = sessionRef.current;
      const ctx = engineRef.current.context;
      return session && ctx ? ctx.currentTime - session.origin : null;
    } : null),
    [running],
  );

  const bindProgram = (program: PracticeProgram, actIndex: number | null = null) => {
    finishSession(true);
    setTimingResult(null);
    setJudgement(null);
    setLoopA(null);
    coachRef.current.setHand(practiceRef.current.hand);
    const snap = coachRef.current.setProgram(program, actIndex);
    setCoachSnap(snap);
    if (view !== "overview") {
      setStartMidi(Math.max(MIDI_MIN, Math.min(MIDI_MAX - 12, program.suggestedStartMidi)));
    }
  };

  // The course loads with the Learn tab and binds the chosen lesson.
  useEffect(() => {
    if (studioMode !== "learn") return;
    if (!course) {
      void import("../learn/course").then((m) => setCourse({ units: m.COURSE, lessons: m.COURSE_LESSONS }));
      return;
    }
    if (activeLesson && coachRef.current.program.id !== activeLesson.id) bindProgram(activeLesson, null);
  }, [studioMode, course, activeLesson]);

  const switchStudioMode = (nextMode: StudioMode) => {
    if (nextMode === studioMode) return;
    setStandOpen(false);
    setError(null);
    setAnalyzeError(null);
    if (nextMode !== "songlab") cancelAnalysis();
    if (nextMode === "learn" && status === "Locked" && !audioMissing) void startAudio();
    finishSession(true);
    stopOriginalClock();
    setReview(false);
    setStudioMode(nextMode);
    if (nextMode === "learn" && activeLesson) bindProgram(activeLesson, null);
    else if (nextMode === "songlab" && songProgram) bindProgram(songProgram, null);
  };

  const cancelAnalysis = () => {
    analysisRequest.current?.abort();
    analysisRequest.current = null;
    setAnalyzing(false);
    setAnalyzeMessage(null);
    setAnalyzeProgress(null);
  };

  // One landing path for every transcription source: file uploads, the sample and YouTube links all
  // arrange the same result into Easy/Medium/Full programs and bind the coach to the chosen one.
  // Returns false when a cancel beat the arrangement, so the caller skips the success banner.
  const applyAnalysis = async (result: TranscriptionResult, file: File | null, signal: AbortSignal): Promise<boolean> => {
    const { arrangeSong } = await import("../learn/arrange");
    if (signal.aborted) return false;
    const melody = arrangeSong(result.program, result.tones, "melody", result.lead);
    const programs: Record<Arrangement, PracticeProgram> = {
      melody,
      "melody-bass": arrangeSong(result.program, result.tones, "melody-bass", result.lead),
      full: arrangeSong(result.program, result.tones, "full", result.lead),
      original: arrangeSong(result.program, result.tones, "original", result.lead),
      expressive: result.expressiveLead?.length ? arrangeSong(result.program, result.tones, "expressive", result.expressiveLead) : melody,
    };
    const originalUseful = programs.original.steps.some((step, i) =>
      step.strikes?.[0]?.midi !== (programs.melody.steps[i]?.strikes?.[0]?.midi ?? programs.melody.steps[i]?.notes[0]));
    const nextArrangement = (arrangement === "expressive" && !result.expressiveLead?.length) || (arrangement === "original" && !originalUseful) ? "melody" : arrangement;
    setOriginalFile(file);
    setReview(false);
    setAnalyzeError(null);
    setSongResult(result);
    setOriginalAvailable(originalUseful);
    setSongPrograms(programs);
    setArrangement(nextArrangement);
    bindProgram(programs[nextArrangement], null);
    return true;
  };

  const runAnalysis = async (file: File | null, asSticky = false) => {
    if (analysisRequest.current) return;
    const request = new AbortController();
    analysisRequest.current = request;
    setAnalyzing(true);
    setAnalyzeError(null);
    setAnalyzeMessage(file ? "Finding notes in your recording…" : "Finding notes in the sample…");
    try {
      // Song analysis loads with the first song, like the arranger below, to keep it out of the main bundle.
      const [{ analyzeSong, analysisMethodText }, { cloudConfig, loadCloudSettings }] = await Promise.all([
        import("../learn/songAnalysis"),
        import("./cloudSettings"),
      ]);
      const { result, method, reason, cloudFailure } = await analyzeSong(file, request.signal, (progress, stage) => {
        if (request.signal.aborted) return;
        setAnalyzeMessage(ANALYSIS_STEP_TEXT[stage ?? "notes"]);
        setAnalyzeProgress(stage === "load" ? null : progress);
      }, { cloud: cloudConfig(loadCloudSettings()) });
      if (await applyAnalysis(result, file, request.signal) && asSticky) openSticky();
      if (!request.signal.aborted) setAnalyzeMessage(analysisMethodText(method, result.summary, reason, cloudFailure));
    } catch (error) {
      if (request.signal.aborted) return;
      setAnalyzeError(error instanceof Error ? error.message : "Could not analyze the recording.");
      setAnalyzeMessage(null);
    } finally {
      if (analysisRequest.current === request) {
        analysisRequest.current = null;
        setAnalyzing(false);
        setAnalyzeProgress(null);
      }
    }
  };

  // A pasted link is transcribed on-device through the local YouTube audio helper (dev/preview), or
  // by the configured cloud service when one is set up.
  const runYouTubeAnalysis = async (url: string) => {
    if (analysisRequest.current) return;
    const request = new AbortController();
    analysisRequest.current = request;
    setAnalyzing(true);
    setAnalyzeError(null);
    setAnalyzeMessage("Getting the YouTube audio…");
    try {
      const [{ extractYouTubeId }, { analyzeYouTube, analysisMethodText }, { cloudConfig, loadCloudSettings }] = await Promise.all([
        import("../learn/youtube"),
        import("../learn/songAnalysis"),
        import("./cloudSettings"),
      ]);
      const videoId = extractYouTubeId(url);
      if (!videoId) throw new Error("Enter a valid YouTube link.");
      const { result, method, reason, cloudFailure } = await analyzeYouTube(videoId, `YouTube video ${videoId}`, request.signal, (progress, stage) => {
        if (request.signal.aborted) return;
        setAnalyzeMessage(ANALYSIS_STEP_TEXT[stage ?? "notes"]);
        setAnalyzeProgress(stage === "load" ? null : progress);
      }, { cloud: cloudConfig(loadCloudSettings()) });
      if (await applyAnalysis(result, null, request.signal) && !request.signal.aborted) {
        setAnalyzeMessage(analysisMethodText(method, result.summary, reason, cloudFailure));
      }
    } catch (error) {
      if (request.signal.aborted) return;
      setAnalyzeError(error instanceof Error ? error.message : "Could not transcribe the YouTube video.");
      setAnalyzeMessage(null);
    } finally {
      if (analysisRequest.current === request) {
        analysisRequest.current = null;
        setAnalyzing(false);
        setAnalyzeProgress(null);
      }
    }
  };

  const exportPracticeMidi = () => {
    if (!songProgram) return;
    const events: TakeEvent[] = [];
    let serial = 0;
    for (const step of songProgram.steps) {
      for (const n of step.strikes ?? step.notes.map(midi => ({ ...step, midi }))) {
        const tokenId = `s${serial}`;
        events.push({ serial: ++serial, t: n.startMs, kind: "on", tokenId, note: n.midi, velocity: n.velocity });
        events.push({ serial: ++serial, t: n.startMs + n.durationMs, kind: "off", tokenId, note: n.midi });
      }
    }
    events.sort((a, b) => a.t - b.t || (a.kind === "off" ? -1 : 1));
    const smf = writeSmf(events, songProgram.bpm);
    const copy = new Uint8Array(smf.byteLength);
    copy.set(smf);
    const name = songProgram.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "song";
    downloadBlob(new Blob([copy], { type: "audio/midi" }), `${name}-${arrangement}.mid`);
  };

  useLayoutEffect(() => {
    refreshSurface();
  }, [studioMode, status, perfMode, settingsOpen, songProgram, activeLesson, analyzing]);

  useLayoutEffect(() => {
    const el = keysRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => refreshSurface());
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    window.addEventListener("resize", refreshSurface);
    window.addEventListener("scroll", refreshSurface, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", refreshSurface);
      window.removeEventListener("scroll", refreshSurface, true);
    };
  }, []);

  useEffect(() => {
    engineRef.current.onAudioStateChange = (ctxState) => {
      if (ctxState === "running") setStatus("Ready");
      else setStatus("Interrupted · tap any key");
    };
    return () => {
      finishSession(true);
      analysisRequest.current?.abort();
      if (recordTimer.current != null) window.clearTimeout(recordTimer.current);
      recordTimer.current = null;
      engineRef.current.onAudioStateChange = undefined;
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onControllerChange = () => {
      // Do not reload on the first install's clients.claim(); only when the player asked to update.
      if (!updateRequested.current) return;
      if (updateTimer.current != null) window.clearTimeout(updateTimer.current);
      updateTimer.current = null;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      if (updateTimer.current != null) window.clearTimeout(updateTimer.current);
      updateTimer.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setCaps(probeCapabilities(forcedMissingFromSearch(window.location.search)));
    void loadPrefs()
      .then((p) => {
        if (!alive || !p) return;
        setMaster(p.master);
        setTranspose(p.transpose);
        setA4(p.a4Hz);
        if (p.view === "overview" || p.view === "1" || p.view === "2" || p.view === "3" || p.view === "dual") setView(p.view);
      })
      .finally(() => {
        // Do not let the default mount state race the stored preferences write.
        if (alive) setPrefsReady(true);
      });
    // Recover committed chunks from a take interrupted by a crash before listing the takes.
    recoveryRef.current ??= recoverTakes(idbStore);
    void recoveryRef.current
      .then(async (recovered) => {
        if (!alive) return;
        if (recovered) setRecoveredTakes(recovered);
        setTakes(await listTakes(idbStore));
      })
      .catch(() => {
        recoveryRef.current = null;
        if (alive) void listTakes(idbStore).then(setTakes).catch(() => undefined);
      });
    void estimateStorage().then((e) => {
      setStorageText(e.usage != null && e.quota != null ? `${Math.round(e.usage / 1e6)} / ${Math.round(e.quota / 1e6)} MB` : "storage unknown");
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!prefsReady) return;
    void savePrefs({ master, transpose, a4Hz: a4, view });
  }, [prefsReady, master, transpose, a4, view]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => saveLook({ theme, labels }), [theme, labels]);

  // Optional packs (the local full-length grand) are offered only when they are actually served.
  useEffect(() => {
    if (!settingsOpen) return;
    for (const preset of INTERNAL_PRESETS) {
      if (!preset.optional || !preset.packUrl) continue;
      void packAvailable(preset.packUrl).then((ok) => {
        setMissingPresets((prev) => {
          const next = new Set(prev);
          if (ok) next.delete(preset.id);
          else next.add(preset.id);
          return next;
        });
      });
    }
  }, [settingsOpen]);

  const routerRef = useRef<PointerRouter | null>(null);
  const layoutRef = useRef(layout);
  const velModeRef = useRef(velMode);
  const manualVelRef = useRef(manualVel);
  const touchCurveRef = useRef(touchCurve);
  layoutRef.current = layout;
  velModeRef.current = velMode;
  manualVelRef.current = manualVel;
  touchCurveRef.current = touchCurve;
  // One router for the component's life. Rebuilding it on every layout change (octave shift,
  // scroll, rotation) panicked all held pointers and cut chords mid-gesture.
  useLayoutEffect(() => {
    const silent = new Set<string>();
    const router = new PointerRouter(
      {
        down: (tokenId, midi, velocity) => {
          if (engineRef.current.state !== "ready") {
            silent.add(tokenId);
            return;
          }
          const token: AttackToken = { id: tokenId, origin: "pointer", sourceId: tokenId, note: midi };
          engineRef.current.noteOn(token, velocity, undefined, songTuningRef.current);
          listenRef.current?.mark([midi]);
          logEvent({ t: performance.now(), kind: "on", tokenId, note: midi, velocity });
          notifyCoach(midi);
        },
        up: (tokenId) => {
          if (silent.delete(tokenId)) return;
          engineRef.current.noteOff({ id: tokenId, origin: "pointer", sourceId: tokenId, note: 0 });
          logEvent({ t: performance.now(), kind: "off", tokenId });
        },
      },
      (x, y) => hitTest(layoutRef.current, x, y),
      (x, y) => {
        const currentLayout = layoutRef.current;
        if (velModeRef.current === "manual" || touchCurveRef.current === "off") return manualVelocity(manualVelRef.current);
        const key = keyAt(currentLayout, x, y);
        if (!key) return velocityFromPosition(y, Math.max(1, currentLayout.height), touchCurveRef.current);
        return velocityFromPosition(y - key.rect.y, Math.max(1, key.rect.h), touchCurveRef.current);
      },
    );
    routerRef.current = router;
    return () => {
      router.panic();
      routerRef.current = null;
      scheduleHeld();
    };
  }, []);

  const applyPack = async (id: string) => {
    const preset = playablePreset(id);
    if (!preset?.packUrl) {
      setError(INTERNAL_PRESETS.find((p) => p.id === id)?.reason ?? "Unavailable preset cannot play.");
      return;
    }
    if (loadingPack.current || (id === activePreset && engineRef.current.state === "ready")) return;
    if (!engineRef.current.context) {
      setActivePreset(id);
      setLabel(preset.display);
      return;
    }
    loadingPack.current = true;
    setStagedPreset(id);
    setError(null);
    try {
      const pack = await loadPack(
        preset.packUrl,
        undefined,
        (done, total) => setProgressPct(0.5 * (done / Math.max(1, total))),
        { deferRelease: true },
      );
      let bytes = 0;
      for (const asset of Object.values(pack.manifest.assets)) bytes += asset.bytes;
      setPackBytes(bytes);
      const assetNames = Object.keys(pack.manifest.assets);
      if (engineRef.current.context) {
        const onPrep = (done: number, total: number) => setProgressPct(0.5 + 0.5 * (done / Math.max(1, total)));
        if (engineRef.current.state === "ready") await engineRef.current.switchPack(pack);
        else await engineRef.current.prepare(pack, onPrep);
      }
      setActivePreset(id);
      setStagedPreset(null);
      setLabel(pack.manifest.label);
      setOfflineCopy(pack.manifest.development_only ? "development-only" : pack.manifest.pack_id);
      setStatus(engineRef.current.state === "ready" ? "Ready" : status);
      setProgressPct(engineRef.current.state === "ready" ? 1 : progressPct);
      setLatencyMs(engineRef.current.outputLatencyMs());
      void pruneStalePackSamples(typeof caches === "undefined" ? undefined : caches, preset.packUrl, assetNames).catch(() => 0);
    } catch (e) {
      setStagedPreset(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      loadingPack.current = false;
    }
  };

  const preparing = useRef<Promise<void> | null>(null);
  const startAudio = () => {
    if (!preparing.current) preparing.current = prepareAudio().finally(() => { preparing.current = null; });
    return preparing.current;
  };

  const prepareAudio = async () => {
    if (loadingPack.current) return;
    setError(null);
    if (audioMissing) {
      setStatus("Unavailable");
      setError("Web Audio is unavailable. This browser cannot produce piano sound.");
      return;
    }
    const engine = engineRef.current;
    try {
      // Unlock synchronously from the gesture, then let the worker claim the page before I/O.
      engine.unlockFromGesture();
      if (engine.state !== "ready") {
        setStatus("Preparing");
        await waitForServiceWorker();
        setProgressPct(0);
        await applyPack(activePreset);
      }
      engine.setSettings({
        master,
        transpose,
        a4Hz: a4,
        dualEnabled: dual,
        splitEnabled: split,
        splitPoint,
        partGain: { main: mainVol, dual: dualVol, split: splitVol },
        partOctave: { main: mainOct, dual: dualOct, split: splitOct },
      });
      engine.setEffects(fx);
      setStatus(engine.state === "ready" ? "Ready" : engine.state);
    } catch (e) {
      setStatus("Unavailable");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Stops sound and held gestures without deciding the lesson's fate. */
  const silenceLive = (notice?: string) => {
    originalAudio.current?.pause();
    if (recordTimer.current != null) {
      window.clearTimeout(recordTimer.current);
      recordTimer.current = null;
      setRecordPending(false);
    }
    if (autoTimer.current != null) {
      window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
    }
    engineRef.current.panic();
    routerRef.current?.panic();
    midiFifo.current.clear();
    midiHeld.current.clear();
    replayRef.current.stop();
    keyboardHeld.current.clear();
    keyboardMidi.current.clear();
    playbackHeld.current.clear();
    setPlayState("stopped");
    setMetro(false);
    setHeld(new Set());
    setSustain(false);
    if (notice) setJudgement(notice);
  };

  const panic = (notice?: string) => {
    finishSession(true);
    silenceLive(notice);
  };

  const pauseForBackground = () => {
    const session = sessionRef.current;
    if (session?.pausedElapsed != null) return;
    if (!session) {
      panic("Sound stopped. Restart the run when you are ready.");
      return;
    }
    const ctx = engineRef.current.context;
    if (!ctx) {
      panic("Sound stopped. Restart the run when you are ready.");
      return;
    }
    const now = ctx.currentTime;
    engineRef.current.stopClicks("count");
    session.pausedElapsed = Math.max(0, now - session.origin);
    window.clearInterval(session.timer);
    session.timer = 0;
    playerRef.current.stop(now);
    silenceLive("Practice paused. Press Resume when you are ready.");
    setSessionPaused(true);
  };

  const resumeSession = () => {
    const session = sessionRef.current;
    const ctx = engineRef.current.context;
    if (!session || session.pausedElapsed == null || !ctx) return;
    const elapsed = session.pausedElapsed;
    const oldOrigin = session.origin;
    session.origin = ctx.currentTime - elapsed;
    session.end += session.origin - oldOrigin;
    session.pausedElapsed = null;
    playerRef.current.start(session.notes.filter((note) => note.off > elapsed), session.origin);
    session.timer = window.setInterval(tickSession, 40);
    setSessionPaused(false);
    setJudgement(null);
    tickSession();
  };
  pauseRef.current = pauseForBackground;

  const grandReset = () => {
    engineRef.current.setSettings({
      transpose: 0,
      a4Hz: 440,
      dualEnabled: false,
      splitEnabled: false,
      partOctave: { main: 0, dual: 0, split: 0 },
    });
    setTranspose(0);
    setA4(440);
    setDual(false);
    setSplit(false);
    setMainOct(0);
    setDualOct(0);
    setSplitOct(0);
    void applyPack(DEFAULT_PRESET);
  };

  /** Plays a short guided preview from the welcome tour, unlocking audio on the gesture if needed. */
  const hearNotes = (midis: number[], together = false, velocity = 84, gap = 0.34) => {
    const play = () => {
      const engine = engineRef.current;
      const ctx = engine.context;
      if (!ctx || engine.state !== "ready") return;
      const base = ctx.currentTime + 0.06;
      midis.forEach((midi, index) => {
        const token: AttackToken = {
          id: `welcome-${(previewId.current += 1)}`,
          origin: "system",
          sourceId: "first-run",
          note: midi,
        };
        const at = base + (together ? 0 : index * gap);
        engine.noteOn(token, velocity, at, songTuningRef.current);
        listenRef.current?.mark([midi], at);
        engine.noteOff(token, at + 0.32);
      });
    };
    if (engineRef.current.state !== "ready") void startAudio().then(play).catch(() => undefined);
    else play();
  };

  const dismissWelcome = (begin: boolean) => {
    setWelcomeOpen(false);
    try {
      sessionStorage.setItem(WELCOME_KEY, "done");
    } catch {
      /* storage disabled: the tour stays dismissed for this visit */
    }
    if (begin) {
      // "Start Step 1" must land on Step 1 even when Help was opened from Learn mode,
      // where switchStudioMode would otherwise return early.
      setActiveLessonId("step-1-middle-c");
      switchStudioMode("learn");
    }
  };

  const resetPrefs = () => {
    if (!window.confirm("Reset preferences? Saved takes stay.")) return;
    setMaster(0.8);
    setTranspose(0);
    setA4(440);
    setView("2");
    setLabels("letters");
    setTheme("dark");
    setVelMode("manual");
    setTouchCurve("medium");
    setManualVel(96);
    engineRef.current.setSettings({ master: 0.8, transpose: 0, a4Hz: 440 });
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (welcomeOpen || isTypingTarget(ev.target)) return;
      if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.code === "Escape") {
        if (standOpenRef.current) {
          setStandOpen(false);
          return;
        }
        panic();
        return;
      }
      if (ev.code === "Space") {
        const target = ev.target as { closest?: (sel: string) => unknown } | null;
        if (typeof target?.closest === "function" && target.closest("button, a[href], input, select, textarea, summary, [role='button'], [role='radio'], [role='checkbox'], [contenteditable='true']")) return;
        ev.preventDefault();
        spaceDown.current = true;
        setSustain(true);
        engineRef.current.pedal("keyboard", true);
        logEvent({ t: performance.now(), kind: "pedal", value: 127 });
        return;
      }
      if (ev.code === "KeyZ") setStartMidi((s) => Math.max(MIDI_MIN, s - 12));
      if (ev.code === "KeyX") setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12));
      const octave = Math.round((startMidi - 48) / 12);
      const midi = keyToMidi(ev.code, Math.min(2, octave));
      if (midi == null || midi < MIDI_MIN || midi > MIDI_MAX) return;
      if (engineRef.current.state !== "ready") {
        void startAudio();
        return;
      }
      const token: AttackToken = { id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi };
      engineRef.current.noteOn(token, manualVel, undefined, songTuningRef.current);
      listenRef.current?.mark([midi]);
      logEvent({ t: performance.now(), kind: "on", tokenId: token.id, note: midi, velocity: manualVel });
      notifyCoach(midi);
      keyboardMidi.current.set(ev.code, midi);
      keyboardHeld.current.add(midi);
      scheduleHeld();
    };
    const onUp = (ev: KeyboardEvent) => {
      if (ev.code === "Space") {
        if (!spaceDown.current) return;
        spaceDown.current = false;
        setSustain(false);
        engineRef.current.pedal("keyboard", false);
        logEvent({ t: performance.now(), kind: "pedal", value: 0 });
      }
      const midi = keyboardMidi.current.get(ev.code);
      keyboardMidi.current.delete(ev.code);
      if (midi == null) return;
      engineRef.current.noteOff({ id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi });
      logEvent({ t: performance.now(), kind: "off", tokenId: `k-${ev.code}`, note: midi });
      keyboardHeld.current.delete(midi);
      scheduleHeld();
    };
    const onHide = () => pauseRef.current();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onHide);
    window.addEventListener("orientationchange", onHide);
    const vis = () => {
      if (document.visibilityState === "hidden") pauseRef.current();
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onHide);
      window.removeEventListener("orientationchange", onHide);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [manualVel, startMidi, welcomeOpen]);

  useEffect(() => {
    if (!metro || status !== "Ready") return;
    const ctx = engineRef.current.context;
    if (!ctx) return;
    const t = transportRef.current;
    t.bpm = bpm;
    t.numerator = meter.n;
    t.denominator = meter.d;
    const origin = ctx.currentTime + 0.05;
    t.start(origin);
    const gen = schedulerRef.current.bump();
    const id = window.setInterval(() => {
      const now = ctx.currentTime;
      const clicks = schedulerRef.current.replenish(metroCfg(), origin, now, gen);
      for (const c of clicks) {
        engineRef.current.click(c.accent, c.time, metroLevelRef.current);
        listenRef.current?.mark([], c.time);
      }
      const last = clicks[clicks.length - 1];
      if (last) setBeat(last.beat);
    }, 25);
    return () => {
      window.clearInterval(id);
      schedulerRef.current.bump();
      engineRef.current.stopClicks("metro");
      t.stop();
    };
  }, [metro, bpm, meter.n, meter.d, subdiv, status]);

  useEffect(() => {
    if (playState !== "playing") return;
    const events = journalRef.current.events;
    const ctx = engineRef.current.context;
    const now0 = ctx ? ctx.currentTime : performance.now() / 1000;
    if (replayFrom.current < 0) replayClock.current.start(now0);
    const id = window.setInterval(() => {
      const now = ctx ? ctx.currentTime : performance.now() / 1000;
      const t = replayClock.current.timeMs(now);
      const due = replayRef.current.advance(events, t, replayFrom.current);
      replayFrom.current = t;
      for (const ev of due) {
        if (ev.kind === "on" && ev.note != null) {
          engineRef.current.noteOn(
            { id: `play-${ev.tokenId ?? ev.serial}`, origin: "playback", sourceId: "playback", note: ev.note },
            ev.velocity ?? 96,
          );
          listenRef.current?.mark([ev.note]);
        } else if (ev.kind === "off") {
          engineRef.current.noteOff({
            id: `play-${ev.tokenId ?? ev.serial}`,
            origin: "playback",
            sourceId: "playback",
            note: ev.note ?? 0,
          });
        } else if (ev.kind === "pedal") {
          engineRef.current.pedal("playback", (ev.value ?? 0) >= 64);
        }
      }
      playbackHeld.current = new Set(replayRef.current.highlighted);
      scheduleHeld();
      if (replayRef.current.cursor >= events.length) {
        // A take can end while a note is sounding (the recording stopped mid-note). Release
        // those playback tokens before stopping so the piano cannot hang.
        for (const [id, midi] of replayRef.current.drainActive()) {
          engineRef.current.noteOff({ id: `play-${id}`, origin: "playback", sourceId: "playback", note: midi });
        }
        engineRef.current.pedal("playback", false);
        replayRef.current.stop();
        playbackHeld.current = new Set();
        scheduleHeld();
        setPlayState("stopped");
        replayFrom.current = -1;
      }
    }, 16);
    return () => window.clearInterval(id);
  }, [playState]);

  listenApp.current = {
    listenRef, coachRef, practiceRef, sessionRef, studioModeRef, originalAudio, startAudio, hearNotes, playCoachNote, showCoach, setCoachSnap,
    soundingNotes: (midi) => engineRef.current.soundingNotes(midi),
    locked: status === "Locked",
    judged: (j) => setJudgement(JUDGEMENT_TEXT[j]),
    rerender: () => setListenTick((n) => n + 1),
  };
  const listenView = listenCtl?.view({ coachSnap, practiceMode, running: running != null, review });
  // Runs in the click: iOS needs the gesture to unlock audio. The mic never starts without the toggle.
  const toggleListen = () => {
    if (listenLoading.current) return;
    const ctx = audioMissing || listenView?.on ? null : engineRef.current.unlockFromGesture();
    listenLoad.current ??= import("./listenController").then((m) => m.createListenController(() => listenApp.current!));
    listenLoading.current = true;
    listenLoad.current.then(
      (ctl) => {
        listenLoading.current = false;
        // A retry that worked clears the failure banner, and only that banner.
        setError((current) => (current === LISTEN_LOAD_ERROR ? null : current));
        setListenCtl(ctl);
        ctl.toggle(ctx);
      },
      () => {
        // Offline before the chunk was cached: say so; the next tap tries again.
        listenLoading.current = false;
        listenLoad.current = null;
        setError(LISTEN_LOAD_ERROR);
      },
    );
  };
  // Free play, and leaving the app, turn listening off.
  useEffect(() => {
    if (studioMode === "play") void listenLoad.current?.then((ctl) => ctl.stop(), () => undefined);
  }, [studioMode]);
  useEffect(() => () => void listenLoad.current?.then((ctl) => ctl.stop(), () => undefined), []);

  const msgs = caps ? missingApiMessages(caps) : [];

  const persistTake = async (events: TakeEvent[]) => {
    const pack = engineRef.current.pack?.manifest;
    const rec: TakeRecord = {
      id: journalRef.current.takeId || `take-${Date.now()}`,
      name: `Take ${new Date().toLocaleTimeString()}`,
      created: Date.now(),
      packId: pack?.pack_id ?? activePreset,
      packVersion: pack?.version ?? "?",
      bpm,
      events,
    };
    await saveTake(idbStore, rec);
    await clearTakeChunks(idbStore, rec.id).catch(() => undefined);
    setTakes(await listTakes(idbStore));
    setLoadedTake(rec.id);
  };

  const setSustainState = (down: boolean) => {
    setSustain(down);
    engineRef.current.pedal("panel", down);
    logEvent({ t: performance.now(), kind: "pedal", value: down ? 127 : 0 });
  };

  const toggleLatch = () => {
    // Turning latch off must release a pedal that is still held by the latch.
    if (latch && sustain) setSustainState(false);
    setLatch((value) => !value);
  };

  const rangeDrag = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const whites = whiteKeysIn(MIDI_MIN, MIDI_MAX);
    const idx = Math.round(x * Math.max(0, whites.length - span.octaves * 7));
    setStartMidi(whites[Math.max(0, Math.min(whites.length - 1, idx))] ?? MIDI_MIN);
  };

  // Keys to glow: only the notes the learner plays, and only while the music waits for them.
  const currentStep = activeProgram ? coachRef.current.currentStep() : null;
  const targetCueMap = useMemo(() => {
    const map = new Map<number, FingerCue>();
    if (!currentStep || practiceMode !== "wait" || running) return map;
    for (const c of currentStep.cues) if (coachSnap.targetNotes.includes(c.midi)) map.set(c.midi, c);
    return map;
  }, [currentStep, coachSnap.targetNotes, practiceMode, running]);
  const matchedSet = useMemo(() => new Set(coachSnap.matchedNotes), [coachSnap.matchedNotes]);

  const allWhites = useMemo(() => whiteKeysIn(MIDI_MIN, MIDI_MAX), []);
  const miniMapMetrics = useMemo(() => {
    const total = Math.max(1, allWhites.length);
    const visStart = view === "overview" ? MIDI_MIN : startMidi;
    const visEnd = view === "overview" ? MIDI_MAX : endMidi;
    const i0 = Math.max(0, allWhites.findIndex((m) => m >= visStart));
    let i1 = allWhites.findIndex((m) => m > visEnd);
    if (i1 < 0) i1 = total;
    return {
      leftPct: (i0 / total) * 100,
      widthPct: Math.max(8, ((i1 - i0) / total) * 100),
    };
  }, [allWhites, startMidi, endMidi, view]);

  // Chord names need the transcription module, which stays out of the startup bundle until a chord is held.
  const [chordName, setChordName] = useState<((notes: number[]) => string | undefined) | null>(null);
  useEffect(() => {
    if (held.size >= 3 && !chordName) void import("../learn/transcribe").then((m) => setChordName(() => m.recognizeChord), () => undefined);
  }, [held.size, chordName]);
  const liveReadout = useMemo(() => {
    if (held.size === 0) return "";
    const notes = [...held].sort((a, b) => a - b);
    const chord = notes.length >= 2 ? chordName?.(notes) : undefined;
    const names = notes.slice(0, 4).map((m) => noteName(m)).join(" ");
    return chord ? `${chord} · ${names}` : names;
  }, [held, chordName]);

  const openSticky = (opener?: HTMLElement | null) => {
    if (practiceRef.current.mode === "listen") practiceControls.onMode("wait");
    openStand(opener, true);
  };
  const openStand = (opener?: HTMLElement | null, asSticky = false) => {
    setSticky(asSticky);
    standReturnFocus.current = opener ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setStandOpen(true);
  };

  const practiceControls = {
    mode: practiceMode,
    hand,
    speed: practiceSpeed,
    loop: coachSnap.loopAct,
    running: running != null,
    result: timingResult,
    advice: timingResult ? judgement : null,
    listenLabel: studioMode === "learn" ? "Hear Demo" : "Play Keys",
    onOpenStand: (opener?: HTMLElement | null) => openStand(opener),
    onOpenSticky: openSticky,
    showAll,
    onShowAll: showEverything,
    onMode: (mode: PracticeMode) => {
      finishSession(true);
      setPracticeMode(mode);
      setTimingResult(null);
      setJudgement(null);
      if (mode === "wait") setCoachSnap(coachRef.current.reset());
    },
    onHand: (next: HandChoice) => {
      finishSession(true);
      setTimingResult(null);
      setHand(next);
      coachRef.current.setHand(next);
      setCoachSnap(coachRef.current.reset());
    },
    onSpeed: (speed: number) => {
      if (speed === practiceSpeed) return;
      practiceRef.current.speed = speed;
      setPracticeSpeed(speed);
      if (running) startSession(running);
    },
    onToggleLoop: () => setCoachSnap(coachRef.current.setLoopAct(!coachSnap.loopAct)),
    loopA,
    range: coachSnap.range,
    onLoopAB: () => {
      const coach = coachRef.current;
      const at = playStep ?? coachSnap.stepIndex;
      finishSession(true);
      setTimingResult(null);
      if (coachSnap.range) {
        coach.clearRange();
        setCoachSnap(coach.setLoopAct(false));
        setLoopA(null);
      } else if (at < 0 || at >= coach.program.steps.length) {
        return;
      } else if (loopA == null) {
        setLoopA(at);
      } else {
        coach.setRange(Math.min(loopA, at), Math.max(loopA, at) + 1);
        setCoachSnap(coach.setLoopAct(true));
        setLoopA(null);
      }
    },
    onRestart: () => {
      finishSession(true);
      setTimingResult(null);
      setCoachSnap(coachRef.current.reset());
    },
    onListen: () => (running ? finishSession(true) : startSession("listen")),
    onStartTiming: () => (running ? finishSession(true) : startSession("timing")),
    listen: {
      on: listenView?.on ?? false,
      onToggle: toggleListen,
      panel: listenView?.panel ?? null,
      anyOctave,
      onAnyOctave: (on: boolean) => {
        setAnyOctave(on);
        saveAnyOctave(on);
      },
    },
  };

  const pickArrangement = (level: Arrangement) => {
    setArrangement(level);
    const program = songPrograms?.[level];
    if (program) bindProgram(program, null);
  };
  const selectAct = (actIdx: number | null) => {
    finishSession(true);
    setLoopA(null);
    setCoachSnap(coachRef.current.selectAct(actIdx));
  };
  const stepBy = (delta: -1 | 1) => {
    finishSession(true);
    setCoachSnap(coachRef.current.stepBy(delta));
  };
  const jumpStep = (idx: number) => {
    finishSession(true);
    setCoachSnap(coachRef.current.jumpToStep(idx));
  };

  const highwayHeight = Math.round(
    size.w < 520 || viewportH < 700
      ? Math.min(64, Math.max(48, viewportH * 0.07))
      : Math.min(112, Math.max(64, viewportH * 0.08)),
  );
  const showHighway = !perfMode && studioMode !== "play" && activeProgram != null && activeProgram.steps.length > 0 && view !== "dual";
  const scope = coachRef.current.program === activeProgram ? coachRef.current.scopeBounds() : { start: 0, end: 0 };
  const showStand = standOpen && activeProgram != null && !perfMode && (studioMode === "learn" || studioMode === "songlab");

  /** What both full-screen practice sheets (Stand view and Sticky notes) show and do. */
  const sheetProps = (activeProgram: PracticeProgram) => ({
    program: activeProgram,
    coach: coachSnap,
    playStep,
    scope,
    mode: practiceMode,
    hand,
    speed: practiceSpeed,
    loop: coachSnap.loopAct,
    running: running != null,
    judgement,
    keyInfo: {
      signature: activeProgram.keySignature,
      ...(studioMode === "songlab" && songResult?.summary.keyConfidence != null ? { confidence: songResult.summary.keyConfidence } : {}),
      ...(studioMode === "songlab" && songResult?.summary.keyAlternative ? { alternative: songResult.summary.keyAlternative } : {}),
    },
    labelOf: (midi: number) => {
      if (labels !== "solfege" && labels !== "sargam") return null;
      return keyLabel(midi, labels, tonic) || null;
    },
    listen: {
      on: listenView?.on ?? false,
      heard: listenView?.panel?.heard ?? null,
      verdict: listenView?.panel?.verdict ?? null,
      state: listenView?.panel?.state ?? "off",
      onResume: listenView?.panel?.onResume,
      available: typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function",
    },
    anyOctave,
    recording: {
      available: studioMode === "songlab" && originalFile != null,
      playing: originalPlaying,
    },
    audioLocked: status === "Locked" || status === "Preparing",
    paused: sessionPaused,
    onMode: practiceControls.onMode,
    onSpeed: practiceControls.onSpeed,
    onPlay: () => (practiceMode === "timing" ? practiceControls.onStartTiming() : practiceControls.onListen()),
    onStop: () => finishSession(true),
    onStepBy: stepBy,
    onJumpStep: jumpStep,
    onToggleLoop: practiceControls.onToggleLoop,
    onRestart: practiceControls.onRestart,
    onToggleListen: toggleListen,
    onToggleAnyOctave: () => practiceControls.listen.onAnyOctave(!anyOctave),
    onToggleRecording: () => {
      const audio = originalAudio.current;
      if (!audio) return;
      if (audio.paused) void audio.play().catch(() => undefined);
      else audio.pause();
    },
    onStartAudio: () => void startAudio(),
    onResume: resumeSession,
    onClose: () => setStandOpen(false),
  });


  return (
    <div className={`app ${perfMode ? "performance" : ""} ${studioMode !== "play" ? "studying" : ""} ${settingsOpen ? "settings-open" : ""}`}>
      <header className="rail primary-rail">
        <span className="brand">Piano61</span>
        <button className="primary" onClick={() => void startAudio()} disabled={status === "Preparing" || audioMissing}>
          {status === "Ready" ? "Ready" : status === "Preparing" ? `Preparing ${Math.round(progressPct * 100)}%` : "Start"}
        </button>
        <div className="mode-tabs" role="tablist" aria-label="Studio mode">
          <button type="button" role="tab" aria-selected={studioMode === "play"} className={studioMode === "play" ? "tab active" : "tab"} onClick={() => switchStudioMode("play")}>
            Play
          </button>
          <button type="button" role="tab" aria-selected={studioMode === "learn"} className={studioMode === "learn" ? "tab active" : "tab"} onClick={() => switchStudioMode("learn")}>
            Learn Steps
          </button>
          <button type="button" role="tab" aria-selected={studioMode === "songlab"} className={studioMode === "songlab" ? "tab active" : "tab"} onClick={() => switchStudioMode("songlab")}>
            Song Lab
          </button>
        </div>
        <div className="status" aria-live="polite">
          {status} · {label}
          {stagedPreset ? ` · staging ${stagedPreset}` : ""}
          {status === "Preparing" ? ` · ${Math.round(progressPct * 100)}%` : ""}
        </div>
        <label className="compact-slider">
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={master}
            aria-label="Master volume"
            onChange={(e) => {
              const v = Number(e.target.value);
              setMaster(v);
              engineRef.current.setSettings({ master: v });
            }}
          />
        </label>
        <button type="button" className="help" title="Help" onClick={() => setWelcomeOpen(true)}>Help</button>
        <button type="button" className={settingsOpen ? "gear on" : "gear"} title="Settings" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}>
          {settingsOpen ? "Hide settings" : "Settings"}
        </button>
        <button className="panic" onClick={() => panic()} title="Stop all sound">
          Panic
        </button>
      </header>

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsPanel
            showAll={showAll}
            setShowAll={showEverything}
            a4={a4}
            activePreset={activePreset}
            bpm={bpm}
            countIn={countIn}
            dual={dual}
            dualOct={dualOct}
            dualStart={dualStart}
            dualVol={dualVol}
            favorites={favorites}
            fx={fx}
            keyHeight={keyHeight}
            labels={labels}
            latch={latch}
            loadedTake={loadedTake}
            mainOct={mainOct}
            mainVol={mainVol}
            manualVel={manualVel}
            meter={meter}
            metroLevel={metroLevel}
            midiState={midiState}
            query={query}
            settingsTab={settingsTab}
            split={split}
            splitOct={splitOct}
            splitPoint={splitPoint}
            splitVol={splitVol}
            subdiv={subdiv}
            takes={takes}
            theme={theme}
            touchCurve={touchCurve}
            transpose={transpose}
            updateText={updateText}
            velMode={velMode}
            view={view}
            setA4={setA4}
            setBpm={setBpm}
            setCountIn={setCountIn}
            setDual={setDual}
            setDualOct={setDualOct}
            setDualStart={setDualStart}
            setDualVol={setDualVol}
            setFavorites={setFavorites}
            setFx={setFx}
            setKeyHeight={setKeyHeight}
            setLabels={setLabels}
            setLoadedTake={setLoadedTake}
            setMainOct={setMainOct}
            setMainVol={setMainVol}
            setManualVel={setManualVel}
            setMeter={setMeter}
            setMetroLevel={setMetroLevel}
            setMidiState={setMidiState}
            setQuery={setQuery}
            setSettingsTab={setSettingsTab}
            setSplit={setSplit}
            setSplitOct={setSplitOct}
            setSplitPoint={setSplitPoint}
            setSplitVol={setSplitVol}
            setSubdiv={setSubdiv}
            setTakes={setTakes}
            setTheme={setTheme}
            setTouchCurve={setTouchCurve}
            setTranspose={setTranspose}
            setUpdateText={setUpdateText}
            setVelMode={setVelMode}
            setView={setView}
            applyPack={applyPack}
            grandReset={grandReset}
            handlerP95={handlerP95}
            latencyMs={latencyMs}
            missingPresets={missingPresets}
            offlineCopy={offlineCopy}
            packBytes={packBytes}
            presets={presets}
            recordPending={recordPending}
            recording={recording}
            resetPrefs={resetPrefs}
            scheduleHeld={scheduleHeld}
            stagedPreset={stagedPreset}
            startAudio={startAudio}
            storageText={storageText}
            toggleLatch={toggleLatch}
            notifyCoach={notifyCoach}
            logEvent={logEvent}
            setError={setError}
            onClose={() => setSettingsOpen(false)}
            soundLabel={`${status} · ${label}${stagedPreset ? ` · staging ${stagedPreset}` : ""}`}
            engineRef={engineRef}
            journalRef={journalRef}
            transportRef={transportRef}
            tapRef={tapRef}
            midiFifo={midiFifo}
            midiHeld={midiHeld}
            listenRef={listenRef}
            songTuningRef={songTuningRef}
            updateGate={updateGate}
            updateRequested={updateRequested}
            updateTimer={updateTimer}
          />
        </Suspense>
      ) : null}

      {!perfMode && studioMode === "play" ? (
        <div className="rail secondary">
          <button
            type="button"
            className={sustain ? "on" : ""}
            onPointerDown={(e) => {
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {
                /* ignore if pointer already ended */
              }
              if (latch) setSustainState(!sustain);
              else setSustainState(true);
            }}
            onPointerUp={() => {
              if (!latch) setSustainState(false);
            }}
            onPointerCancel={() => {
              if (!latch) setSustainState(false);
            }}
            onLostPointerCapture={() => {
              if (!latch) setSustainState(false);
            }}
          >
            {latch ? (sustain ? "Sustain latched" : "Sustain latch") : "Sustain"}
          </button>
          <button type="button" className={metro ? "on" : ""} aria-pressed={metro} disabled={audioMissing} onClick={() => {
            if (!metro && status !== "Ready") void startAudio();
            setMetro((m) => !m);
          }}>
            Metro {metro ? `${beat + 1} · ${bpm}` : ""}
          </button>
          <button
            type="button"
            disabled={playState !== "stopped"}
            className={recording || recordPending ? "on" : ""}
            onClick={() => {
              if (recordPending) {
                if (recordTimer.current != null) window.clearTimeout(recordTimer.current);
                recordTimer.current = null;
                setRecordPending(false);
                return;
              }
              if (!recording) {
                if (engineRef.current.state !== "ready") { void startAudio(); return; }
                const begin = () => {
                  recordTimer.current = null;
                  setRecordPending(false);
                  journalRef.current.start(`take-${Date.now()}`, performance.now());
                  setLoadedTake(null);
                  setRecording(true);
                };
                if (countIn > 0 && metro) {
                  const ctx = engineRef.current.context;
                  const wait = ctx ? Math.max(0, countInEnd(metroCfg(), ctx.currentTime) - ctx.currentTime) : 0;
                  setRecordPending(true);
                  recordTimer.current = window.setTimeout(begin, wait * 1000);
                } else begin();
              } else {
                // Close notes the player was still holding at Stop, so replay/export never
                // ends with a stuck tone, and lift a pedal that is still down.
                const open = new Map<string, number>();
                let pedalDown = false;
                for (const ev of journalRef.current.events) {
                  if (ev.kind === "on" && ev.tokenId && ev.note != null) open.set(ev.tokenId, ev.note);
                  else if (ev.kind === "off" && ev.tokenId) open.delete(ev.tokenId);
                  else if (ev.kind === "pedal") pedalDown = (ev.value ?? 0) >= 64;
                }
                const stopAt = performance.now();
                for (const [tokenId, note] of open) {
                  const chunk = journalRef.current.append({ t: stopAt, kind: "off", tokenId, note });
                  if (chunk) queuePersist(chunk);
                }
                if (pedalDown) {
                  const chunk = journalRef.current.append({ t: stopAt, kind: "pedal", value: 0 });
                  if (chunk) queuePersist(chunk);
                }
                const leftover = journalRef.current.flush();
                if (leftover) queuePersist(leftover);
                const ev = journalRef.current.stop();
                setRecording(false);
                void persistTake(ev).catch((e) => setError(e instanceof Error ? e.message : "Could not save the take."));
              }
            }}
          >
            {recordPending ? "Cancel count-in" : recording ? "Stop rec" : "Record"}
          </button>
          <button
            type="button"
            disabled={recording || recordPending}
            onClick={() => {
              if (engineRef.current.state !== "ready") { void startAudio(); return; }
              if (playState === "playing") {
                replayRef.current.pause();
                const ctx = engineRef.current.context;
                replayClock.current.pause(ctx ? ctx.currentTime : performance.now() / 1000);
                setPlayState("paused");
                return;
              }
              if (playState === "paused") {
                replayRef.current.resume();
                const ctx = engineRef.current.context;
                replayClock.current.resume(ctx ? ctx.currentTime : performance.now() / 1000);
                setPlayState("playing");
                return;
              }
              replayFrom.current = -1;
              replayRef.current.start(journalRef.current.events);
              setPlayState("playing");
            }}
          >
            {playState === "playing" ? "Pause" : playState === "paused" ? "Resume" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => {
              replayRef.current.stop();
              replayFrom.current = -1;
              setPlayState("stopped");
              panic();
            }}
          >
            Stop
          </button>
          <button type="button" onClick={() => { setError(null); setPerfMode(true); }}>Perform</button>
          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen();
              else void document.documentElement.requestFullscreen?.();
            }}
          >
            Fullscreen
          </button>
          {liveReadout ? (
            <span className="live-readout" aria-live="polite">
              {liveReadout}
            </span>
          ) : null}
        </div>
      ) : null}

      {perfMode ? (
        <div className="rail secondary">
          <button type="button" onClick={() => setPerfMode(false)}>Exit perform</button>
          <button type="button" className={sustain ? "on" : ""} onPointerDown={() => setSustainState(true)} onPointerUp={() => setSustainState(false)}>
            Sustain
          </button>
        </div>
      ) : null}

      {!perfMode && studioMode === "learn" ? (
        <Suspense fallback={<div className="studio-panel" />}>
          {course && activeLesson ? (
            <LearnPanel
              units={course.units}
              activeLesson={activeLesson}
              progress={progress}
              coach={coachSnap}
              currentStep={currentStep}
              judgement={judgement}
              playStep={playStep}
              controls={practiceControls}
              onSelectLesson={(id) => {
                setActiveLessonId(id);
                const chosen = course.lessons.find((l) => l.id === id) ?? course.lessons[0]!;
                bindProgram(chosen, null);
              }}
              onSelectAct={selectAct}
              onJumpStep={jumpStep}
              onStepBy={stepBy}
            />
          ) : null}
        </Suspense>
      ) : null}

      {!perfMode && studioMode === "songlab" ? (
        <Suspense fallback={<div className="studio-panel" />}>
          <SongLabPanel
            review={review}
            setReview={setReview}
            originalFile={originalFile}
            originalAudio={originalAudio}
            onOriginalPlay={originalPlay}
            onOriginalStop={stopOriginalClock}
            onOriginalSeek={() => originalTimer.current != null && originalTick()}
            onPreview={notes => {
              originalAudio.current?.pause();
              finishSession(true);
              hearNotes(notes, true);
            }}
            onRevise={(next, index) => {
              if (!songPrograms) return;
              originalAudio.current?.pause();
              setSongPrograms({ ...songPrograms, [arrangement]: next });
              const target = Math.min(index, next.steps.length - 1);
              bindProgram(next, coachSnap.activeActIndex === null ? null : next.steps[target]!.actIndex);
              jumpStep(target);
            }}
            result={songResult}
            program={songProgram}
            arrangement={arrangement}
            originalAvailable={originalAvailable}
            analyzing={analyzing}
            analyzeMessage={analyzeMessage}
            analyzeProgress={analyzeProgress}
            analyzeError={analyzeError}
            onClearAnalyzeError={() => setAnalyzeError(null)}
            coach={songResult ? coachSnap : null}
            currentStep={currentStep}
            judgement={judgement}
            playStep={playStep}
            controls={practiceControls}
            onArrangement={pickArrangement}
            onUploadFile={(file, asSticky) => void runAnalysis(file, asSticky)}
            onTranscribeLink={(url) => void runYouTubeAnalysis(url)}
            onCancelAnalysis={cancelAnalysis}
            onRunSample={() => void runAnalysis(null)}
            onSelectAct={selectAct}
            onJumpStep={jumpStep}
            onStepBy={stepBy}
            onExportMidi={exportPracticeMidi}
          />
        </Suspense>
      ) : null}

      {status === "Locked" || status === "Preparing" ? (
        <div className="banner start-banner">
          <span className="banner-copy">
            Press <strong>Start</strong> to hear the sampled piano.
            {status === "Preparing" ? ` Loading the grand piano (${Math.round(progressPct * 100)}%)...` : " Wait for Ready before playing. A key tap can also start loading."}
          </span>
          {status === "Locked" && !audioMissing ? (
            <button type="button" className="primary" onClick={() => void startAudio()}>Turn on sound</button>
          ) : null}
          {status === "Preparing" ? (
            <div
              className="banner-progress"
              role="progressbar"
              aria-label="Audio pack loading"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPct * 100)}
            >
              <div className="banner-progress-fill" style={{ width: `${Math.round(progressPct * 100)}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}
      {sessionPaused ? (
        <div className="banner" role="status">
          <span className="banner-copy">Practice paused when the window lost focus. Your run is still here.</span>
          <button type="button" className="primary" onClick={resumeSession}>Resume practice</button>
        </div>
      ) : null}
      {error ? <div className="banner">{error}</div> : null}
      {recoveredTakes ? (
        <div className="banner" role="status">
          Recovered {recoveredTakes} interrupted {recoveredTakes === 1 ? "take" : "takes"} from local chunks. Open Settings to play or back it up.
          <button type="button" onClick={() => setRecoveredTakes(0)}>Dismiss</button>
        </div>
      ) : null}
      {msgs.length ? (
        <div className="banner">
          {msgs.map((m) => (
            <div key={m}>{m}</div>
          ))}
        </div>
      ) : null}

      <div className="range">
        <button type="button" onClick={() => setStartMidi((s) => Math.max(MIDI_MIN, s - 12))}>
          Prev
        </button>
        <div
          className="minimap"
          role="slider"
          tabIndex={0}
          aria-label="Keyboard range"
          aria-valuemin={MIDI_MIN}
          aria-valuemax={MIDI_MAX - 12}
          aria-valuenow={view === "overview" ? MIDI_MIN : startMidi}
          aria-valuetext={`${noteName(view === "overview" ? MIDI_MIN : startMidi)} to ${noteName(endMidi)}`}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setStartMidi((s) => Math.max(MIDI_MIN, s - 12));
            else if (e.key === "ArrowRight") setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12));
          }}
          onPointerDown={(e) => {
            try {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            rangeDrag(e.clientX, e.currentTarget);
          }}
          onPointerMove={(e) => {
            if (e.buttons) rangeDrag(e.clientX, e.currentTarget);
          }}
        >
          <div className="minimap-keys" aria-hidden="true">
            {allWhites.map((m) => (
              <span
                key={m}
                className={`mini-key ${m === 60 ? "mid-c" : ""} ${held.has(m) ? "held" : ""} ${targetCueMap.has(m) ? "target" : ""}`}
              />
            ))}
          </div>
          <div
            className="minimap-lens"
            aria-hidden="true"
            style={{ left: `${miniMapMetrics.leftPct}%`, width: `${miniMapMetrics.widthPct}%` }}
          />
          <span className="minimap-label">
            {noteName(view === "overview" ? MIDI_MIN : startMidi)} – {noteName(endMidi)}
            {view === "dual" ? ` · dual ${noteName(dualStart)}` : ""}
          </span>
        </div>
        <button type="button" onClick={() => setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12))}>
          Next
        </button>
      </div>

      {showHighway && activeProgram ? (
        <NoteHighway
          program={activeProgram}
          layout={layout}
          scope={scope}
          hand={hand}
          stepIndex={coachSnap.stepIndex}
          speed={practiceSpeed}
          height={highwayHeight}
          clock={sessionClock ?? originalClock}
        />
      ) : null}

      {welcomeOpen ? (
        <Suspense fallback={null}>
          <FirstRun onClose={() => dismissWelcome(false)} onBegin={() => dismissWelcome(true)} onHear={hearNotes} audioAvailable={!audioMissing} />
        </Suspense>
      ) : null}

      <div
        className="keys"
        ref={keysRef}
        style={{
          minHeight: settingsOpen
            ? 60
            : studioMode === "play"
              ? keyHeight
              : Math.max(size.w < 520 ? 186 : 140, Math.round(viewportH * (size.w < 520 ? 0.22 : 0.17))),
        }}
        role="group"
        aria-label="Piano keys"
        onPointerDown={(e) => {
          if (!acceptsPointer(e.button, e.pointerType)) return;
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            /* capture can fail if the pointer already ended */
          }
          const t0 = performance.now();
          const p = localFromClient(e.clientX, e.clientY, originRef.current);
          routerRef.current?.down(e.pointerId, p.x, p.y);
          const dt = performance.now() - t0;
          handlerTimes.current.push(dt);
          if (handlerTimes.current.length > 128) handlerTimes.current.shift();
          scheduleHeld();
          if (engineRef.current.state !== "ready" && !audioMissing) void startAudio();
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          for (const sample of coalescedClientPoints(e.nativeEvent)) {
            const p = localFromClient(sample.clientX, sample.clientY, originRef.current);
            routerRef.current?.move(e.pointerId, p.x, p.y);
          }
          scheduleHeld();
        }}
        onPointerUp={(e) => {
          routerRef.current?.up(e.pointerId);
          scheduleHeld();
        }}
        onPointerCancel={(e) => {
          routerRef.current?.cancel(e.pointerId);
          scheduleHeld();
        }}
        onLostPointerCapture={(e) => {
          routerRef.current?.cancel(e.pointerId);
          scheduleHeld();
        }}
      >
        {layout.keys
          .filter((k) => !k.black)
          .map((k) => {
            const cue = targetCueMap.get(k.midi);
            const isMatched = matchedSet.has(k.midi);
            return (
              <button
                type="button"
                key={`${k.midi}-${k.rect.y}`}
                className={`key white ${k.midi === 60 ? "middle-c" : ""} ${held.has(k.midi) ? "held" : ""} ${cue ? (isMatched ? "matched" : "target") : ""} ${cue?.hand === "LH" ? "lh" : ""}${listenView?.keyClass(k.midi) ?? ""}`}
                style={{ left: k.rect.x, top: k.rect.y, width: k.rect.w, height: k.rect.h }}
                data-midi={k.midi}
                aria-label={noteName(k.midi)}
                aria-pressed={held.has(k.midi)}
                tabIndex={-1}
              >
                {cue ? <em className="finger-badge">{cue.hand} {cue.finger}</em> : null}
                {k.midi === 60 && !cue ? <i className="mid-c-dot" aria-hidden="true" /> : null}
                {labels !== "off" ? <span>{keyLabel(k.midi, labels, tonic)}</span> : null}
              </button>
            );
          })}
        {layout.keys
          .filter((k) => k.black)
          .map((k) => {
            const cue = targetCueMap.get(k.midi);
            const isMatched = matchedSet.has(k.midi);
            return (
              <button
                type="button"
                key={`${k.midi}-${k.rect.y}`}
                className={`key black ${held.has(k.midi) ? "held" : ""} ${cue ? (isMatched ? "matched" : "target") : ""} ${cue?.hand === "LH" ? "lh" : ""}${listenView?.keyClass(k.midi) ?? ""}`}
                style={{ left: k.rect.x, top: k.rect.y, width: k.rect.w, height: k.rect.h }}
                data-midi={k.midi}
                aria-label={noteName(k.midi)}
                aria-pressed={held.has(k.midi)}
                tabIndex={-1}
              >
                {cue ? <em className="finger-badge black-badge">{cue.finger}</em> : null}
                {labels !== "off" && labels !== "scientific" && labels !== "letters" ? <span>{keyLabel(k.midi, labels, tonic)}</span> : null}
              </button>
            );
          })}
      </div>

      {showStand && activeProgram ? (
        <Suspense fallback={null}>
          {sticky ? (
            <StickyView
              {...sheetProps(activeProgram)}
              startLetters={labels === "solfege" ? "solfa" : labels === "sargam" ? "sargam" : "caret"}
              versions={studioMode === "songlab" && songPrograms ? STICKY_VERSIONS.map((v) => ({ label: v.label, on: arrangement === v.level, onPick: () => pickArrangement(v.level) })) : []}
              soundLoading={status === "Preparing" ? Math.round(progressPct * 100) : null}
              canHear={!audioMissing}
              onHear={() => startSession("listen")}
              onTeaching={(on) => {
                setTeaching(on);
                if (!on) finishSession(true);
              }}
              onPart={selectAct}
              onLoopSteps={(range, loop = true) => {
                finishSession(true);
                setTimingResult(null);
                setLoopA(null);
                const coach = coachRef.current;
                coach.setRange(range.start, range.end);
                setCoachSnap(coach.setLoopAct(loop));
              }}
              onDetails={() => setSticky(false)}
            />
          ) : (
            <StandView {...sheetProps(activeProgram)} onSticky={() => openSticky(standReturnFocus.current)} />
          )}
        </Suspense>
      ) : null}
    </div>
  );
}
