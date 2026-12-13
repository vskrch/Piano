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
import { isBlackKey, noteName, sargamName, tonicPitchClass, MIDI_MAX, MIDI_MIN } from "../music/pitch";
import { forcedMissingFromSearch, missingApiMessages, probeCapabilities } from "../diagnostics/capabilities";
import { TakeJournal, writeSmf, smfLossWarnings, type JournalChunk, type TakeEvent } from "../takes/journal";
import { ReplayEngine } from "../takes/replay";
import { ReplayClock } from "../takes/replayClock";
import { deleteTake, exportProject, importProject, listTakes, saveTake, type TakeRecord } from "../takes/projects";
import { exportTakeWav } from "../takes/render";
import { Transport } from "../clock/transport";
import { AudioScheduler } from "../clock/scheduler";
import { TapTempo, countInEnd, type MetronomeConfig } from "../clock/metronome";
import { loadPrefs, persistJournalChunk, savePrefs, idbStore } from "../offline/idb";
import { packAvailable, pruneStalePackSamples } from "../offline/packs";
import { requestMidi, MidiFifo } from "../input/midi";
import { estimateStorage } from "../offline/quota";
import { UpdateGate } from "../offline/update";
import type { FingerCue, PracticeProgram } from "../learn/lessons";
import type { CourseUnit } from "../learn/course";
import type { Arrangement } from "../learn/arrange";
import { accompanimentNotes, PracticeCoach, type CoachSnapshot, type HandChoice } from "../learn/coach";
import {
  adviceFor,
  expectedNotes,
  LookaheadPlayer,
  parseProgress,
  passageSeconds,
  planNotes,
  recordResult,
  TimingJudge,
  waitStars,
  type Judgement,
  type PlannedNote,
  type PracticeMode,
  type ProgressMap,
  type TimingResult,
} from "../learn/session";
import { recognizeChord, type TranscriptionResult } from "../learn/transcribe";
import { analyzeSong, SONG_LIMIT_SECONDS } from "../learn/songAnalysis";
import { NoteHighway } from "./NoteHighway";

const LearnPanel = lazy(() => import("./LearnPanel"));
const SongLabPanel = lazy(() => import("./SongLabPanel"));
const FirstRun = lazy(() => import("./FirstRun"));

type ViewMode = "overview" | "1" | "2" | "3" | "dual";
type LabelStyle = "off" | "scientific" | "flats" | "sharps" | "solfege" | "sargam";
type StudioMode = "play" | "learn" | "songlab";

const EMPTY_PROGRAM: PracticeProgram = {
  id: "none", title: "", subtitle: "", source: "lesson", level: "Beginner", bpm: 80, keySignature: "C Major",
  suggestedStartMidi: 48, handTip: "", acts: [], steps: [],
};

const PROGRESS_KEY = "piano61.progress";
const LEGACY_DONE_KEY = "piano61.completedLessons";
const WELCOME_KEY = "piano61.welcome.v1";

function welcomeSeen(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(WELCOME_KEY) === "done";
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
  return noteName(midi, style === "sharps" ? "sharps" : "scientific");
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Session {
  kind: "listen" | "timing";
  origin: number;
  end: number;
  program: PracticeProgram;
  notes: PlannedNote[];
  judge: TimingJudge | null;
  timer: number;
}

export function App() {
  const engineRef = useRef(new PianoEngine());
  const journalRef = useRef(new TakeJournal());
  const transportRef = useRef(new Transport());
  const schedulerRef = useRef(new AudioScheduler());
  const replayRef = useRef(new ReplayEngine());
  const replayClock = useRef(new ReplayClock());
  const replayFrom = useRef(-1);
  const midiFifo = useRef(new MidiFifo());
  const tapRef = useRef(new TapTempo());
  const keysRef = useRef<HTMLDivElement>(null);
  const originRef = useRef({ left: 0, top: 0 });
  const keyboardHeld = useRef(new Set<number>());
  const playbackHeld = useRef(new Set<number>());
  const sessionHeld = useRef(new Set<number>());
  const analysisRequest = useRef<AbortController | null>(null);
  const loadingPack = useRef(false);
  const heldPaint = useRef(0);
  const handlerTimes = useRef<number[]>([]);
  const pendingChunks = useRef<JournalChunk[]>([]);
  const persistQueued = useRef(false);
  const sessionRef = useRef<Session | null>(null);
  const playerRef = useRef(new LookaheadPlayer({
    noteOn: (token, velocity, when) => engineRef.current.noteOn(token, velocity, when),
    noteOff: (token, when) => engineRef.current.noteOff(token, when),
    cancelNote: (token, when) => engineRef.current.cancelNote(token, when),
  }));

  // Learning state
  const coachRef = useRef<PracticeCoach>(new PracticeCoach(EMPTY_PROGRAM));
  const studioModeRef = useRef<StudioMode>("play");
  const practiceRef = useRef<{ mode: PracticeMode; hand: HandChoice; speed: number }>({ mode: "wait", hand: "both", speed: 1 });

  const [studioMode, setStudioMode] = useState<StudioMode>("play");
  const [course, setCourse] = useState<{ units: CourseUnit[]; lessons: PracticeProgram[] } | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<string>("step-1-middle-c");
  const [progress, setProgress] = useState<ProgressMap>(loadProgress);
  const [coachSnap, setCoachSnap] = useState<CoachSnapshot>(() => coachRef.current.snapshot());
  const [welcomeOpen, setWelcomeOpen] = useState(() => !welcomeSeen());
  const previewId = useRef(0);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("wait");
  const [hand, setHand] = useState<HandChoice>("both");
  const [practiceSpeed, setPracticeSpeed] = useState(1);
  const [running, setRunning] = useState<Session["kind"] | null>(null);
  const [timingResult, setTimingResult] = useState<TimingResult | null>(null);
  const [judgement, setJudgement] = useState<string | null>(null);

  const [songResult, setSongResult] = useState<TranscriptionResult | null>(null);
  const [songPrograms, setSongPrograms] = useState<Record<Arrangement, PracticeProgram> | null>(null);
  const [arrangement, setArrangement] = useState<Arrangement>("melody");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeMessage, setAnalyzeMessage] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [handlerP95, setHandlerP95] = useState<number | null>(null);
  const [status, setStatus] = useState("Locked");
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("Development sound • Salamander Grand");
  const [view, setView] = useState<ViewMode>("2");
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
  const [velMode, setVelMode] = useState<"manual" | "position">("position");
  const [touchCurve, setTouchCurve] = useState<ResponseCurve>("medium");
  const [manualVel, setManualVel] = useState(96);
  const [caps, setCaps] = useState(() =>
    typeof window === "undefined" ? null : probeCapabilities(forcedMissingFromSearch(window.location.search)),
  );
  const [size, setSize] = useState({ w: 800, h: 280 });
  const [viewportH, setViewportH] = useState(() => (typeof window === "undefined" ? 800 : window.innerHeight));
  const [recording, setRecording] = useState(false);
  const [beat, setBeat] = useState(0);
  const [midiState, setMidiState] = useState("MIDI off");
  const [activePreset, setActivePreset] = useState(DEFAULT_PRESET);
  const [stagedPreset, setStagedPreset] = useState<string | null>(null);
  const [missingPresets, setMissingPresets] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [fx, setFx] = useState<EffectSettings>({ ...DEFAULT_EFFECTS });
  const [takes, setTakes] = useState<TakeRecord[]>([]);
  const [playState, setPlayState] = useState("stopped");
  const [storageText, setStorageText] = useState("");
  const [updateText, setUpdateText] = useState("idle");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [labels, setLabels] = useState<LabelStyle>("scientific");
  const [perfMode, setPerfMode] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light" | "system">("dark");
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

  useEffect(() => {
    studioModeRef.current = studioMode;
  }, [studioMode]);

  useEffect(() => {
    practiceRef.current = { mode: practiceMode, hand, speed: practiceSpeed };
  }, [practiceMode, hand, practiceSpeed]);

  const activeLesson = useMemo(
    () => course?.lessons.find((l) => l.id === activeLessonId) ?? course?.lessons[0] ?? null,
    [course, activeLessonId],
  );
  const songProgram = songPrograms?.[arrangement] ?? null;
  const activeProgram: PracticeProgram | null =
    studioMode === "learn" ? activeLesson : studioMode === "songlab" ? songProgram : null;
  const tonic = tonicPitchClass(activeProgram?.keySignature ?? "C");

  const span = spanFor(view, size.w);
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
    pendingChunks.current.push(chunk);
    if (persistQueued.current) return;
    persistQueued.current = true;
    requestAnimationFrame(() => {
      persistQueued.current = false;
      const batch = pendingChunks.current.splice(0, pendingChunks.current.length);
      for (const item of batch) void persistJournalChunk(item).catch(() => undefined);
    });
  };

  const logEvent = (ev: Omit<TakeEvent, "serial">) => {
    const chunk = journalRef.current.append(ev);
    if (chunk) queuePersist(chunk);
  };

  const refreshSurface = () => {
    const el = keysRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    originRef.current = { left: r.left, top: r.top };
    setSize({ w: el.clientWidth, h: el.clientHeight });
    setViewportH(window.innerHeight);
  };

  const scheduleHeld = () => {
    if (heldPaint.current) return;
    heldPaint.current = requestAnimationFrame(() => {
      heldPaint.current = 0;
      const next = new Set<number>(routerRef.current?.heldMidis() ?? []);
      for (const midi of keyboardHeld.current) next.add(midi);
      for (const midi of playbackHeld.current) next.add(midi);
      for (const midi of sessionHeld.current) next.add(midi);
      setHeld(next);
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

  // Keep the current target visible even when an input listener was registered earlier.
  useEffect(() => {
    if (!activeProgram || !coachSnap.targetNotes.length || view === "overview") return;
    const lowest = Math.min(...coachSnap.targetNotes, ...coachSnap.autoNotes);
    const minNote = isBlackKey(lowest) ? lowest - 1 : lowest;
    const maxNote = Math.max(...coachSnap.targetNotes, ...coachSnap.autoNotes);
    const spanSemi = span.octaves * 12;
    if (maxNote - minNote > spanSemi) {
      setView("overview");
      return;
    }
    setStartMidi((prev) => {
      if (minNote >= prev && maxNote <= prev + spanSemi) return prev;
      const centered = Math.round((minNote + maxNote - spanSemi) / 2);
      const start = Math.max(MIDI_MIN, maxNote - spanSemi, Math.min(MIDI_MAX - spanSemi, minNote, centered));
      if (!isBlackKey(start)) return start;
      return start - 1 >= maxNote - spanSemi ? start - 1 : start + 1;
    });
  }, [activeProgram, coachSnap.targetNotes, coachSnap.autoNotes, view, span.octaves]);

  /** Plays the other hand's notes of a step the learner just completed (Waiting mode, one hand). */
  const playAccompaniment = (notes: number[], velocity: number, seconds: number, tag: string) => {
    const engine = engineRef.current;
    const ctx = engine.context;
    if (!notes.length || !ctx || engine.state !== "ready") return;
    const now = ctx.currentTime;
    for (const midi of notes) {
      const token: AttackToken = { id: `acc-${tag}-${midi}`, origin: "playback", sourceId: "lesson", note: midi };
      engine.noteOn(token, velocity, now);
      engine.noteOff(token, now + Math.max(0.15, seconds));
    }
  };

  const notifyCoach = (midi: number) => {
    if (studioModeRef.current === "play") return;
    const session = sessionRef.current;
    if (session?.judge) {
      const ctx = engineRef.current.context;
      const t = (ctx ? ctx.currentTime : performance.now() / 1000) - session.origin;
      const judge = session.judge;
      queueMicrotask(() => setJudgement(JUDGEMENT_TEXT[judge.onPlayed(midi, t)]));
      return;
    }
    if (session || practiceRef.current.mode !== "wait") return;
    queueMicrotask(() => {
      const coach = coachRef.current;
      const step = coach.currentStep();
      const res = coach.onNotePlayed(midi);
      setCoachSnap(res.snapshot);
      const { hand: playing, speed } = practiceRef.current;
      if (res.advanced && step && playing !== "both") {
        playAccompaniment(accompanimentNotes(step, playing), step.velocity, step.durationMs / 1000 / speed, `${step.index}-${res.snapshot.stepIndex}`);
      }
      if (res.advanced && res.snapshot.completed && res.snapshot.activeActIndex === null) {
        updateProgress(res.snapshot.programId, "wait", waitStars(res.snapshot.accuracy), res.snapshot.accuracy / 100);
      }
    });
  };

  // Steps that belong only to the other hand play on their own, then the lesson moves on.
  useEffect(() => {
    if (studioMode === "play" || practiceMode !== "wait" || hand === "both" || running) return;
    const coach = coachRef.current;
    const step = coach.currentStep();
    if (!step || !coach.isAutoStep()) return;
    playAccompaniment(coachSnap.autoNotes, step.velocity, step.durationMs / 1000 / practiceSpeed, `auto-${step.index}`);
    const timer = window.setTimeout(() => setCoachSnap(coachRef.current.advanceAuto()), Math.max(150, step.durationMs / practiceSpeed));
    return () => window.clearTimeout(timer);
    // playAccompaniment reads refs only.
  }, [coachSnap.stepIndex, coachSnap.programId, coachSnap.autoNotes, hand, practiceMode, practiceSpeed, studioMode, running]);

  const finishSession = (stopped: boolean) => {
    const session = sessionRef.current;
    if (!session) return;
    window.clearInterval(session.timer);
    const ctx = engineRef.current.context;
    if (stopped) playerRef.current.stop(ctx ? ctx.currentTime : 0);
    sessionRef.current = null;
    sessionHeld.current = new Set();
    setRunning(null);
    scheduleHeld();
    if (stopped) return;
    if (session.judge) {
      const result = session.judge.finish();
      setTimingResult(result);
      setJudgement(adviceFor(result, practiceRef.current.speed));
      updateProgress(session.program.id, "timing", result.stars, result.score);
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
    for (const n of session.notes) if (session.origin + n.on <= now && now < session.origin + n.off) sounding.add(n.midi);
    sessionHeld.current = sounding;
    scheduleHeld();
    if (now > session.end) finishSession(false);
  };

  /** Listen (the app plays the passage) or Play in time (count-in, the app plays the other hand, timing scored). */
  const startSession = (kind: Session["kind"]) => {
    finishSession(true);
    setTimingResult(null);
    setJudgement(null);
    const program = coachRef.current.program;
    if (!program.steps.length || audioMissing) return;
    const go = () => {
      const engine = engineRef.current;
      const ctx = engine.context;
      if (!ctx || engine.state !== "ready" || coachRef.current.program !== program) return;
      const { hand: playing, speed } = practiceRef.current;
      const scope = coachRef.current.scopeBounds();
      const beatSec = 60 / (program.bpm * speed);
      const countIn = kind === "timing" ? 4 * beatSec : 0;
      const origin = ctx.currentTime + 0.15 + countIn;
      for (let i = 0; kind === "timing" && i < 4; i++) engine.click(i === 0, origin - countIn + i * beatSec, 0.35);
      const notes = planNotes(program, scope, { hand: playing, include: kind === "listen" ? "all" : "accompaniment", speed });
      playerRef.current.start(notes, origin);
      const judge = kind === "timing" ? new TimingJudge(expectedNotes(program, scope, playing, speed)) : null;
      sessionRef.current = {
        kind, origin, program, notes, judge,
        end: origin + passageSeconds(program, scope, speed) + 0.5,
        timer: window.setInterval(tickSession, 40),
      };
      setRunning(kind);
      setJudgement(kind === "timing" ? "Count in: 1 · 2 · 3 · 4 — then play each note as it reaches the keys." : null);
      tickSession();
    };
    if (engineRef.current.state !== "ready") void startAudio().then(go);
    else go();
  };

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
    if (nextMode !== "songlab") cancelAnalysis();
    finishSession(true);
    setStudioMode(nextMode);
    if (nextMode === "learn" && activeLesson) bindProgram(activeLesson, null);
    else if (nextMode === "songlab" && songProgram) bindProgram(songProgram, null);
  };

  const cancelAnalysis = () => {
    analysisRequest.current?.abort();
    analysisRequest.current = null;
    setAnalyzing(false);
    setAnalyzeMessage(null);
  };

  const runAnalysis = async (file: File | null) => {
    if (analysisRequest.current) return;
    const request = new AbortController();
    analysisRequest.current = request;
    setAnalyzing(true);
    setAnalyzeError(null);
    setAnalyzeMessage(file ? "Finding notes in your recording…" : "Finding notes in the sample…");
    try {
      const { result, clipped, method } = await analyzeSong(file, request.signal, (progress) => {
        if (!request.signal.aborted) setAnalyzeMessage(`AI note detection · ${progress}%`);
      });
      const { arrangeSong } = await import("../learn/arrange");
      if (request.signal.aborted) return;
      const programs: Record<Arrangement, PracticeProgram> = {
        melody: arrangeSong(result.program, result.tones, "melody"),
        "melody-bass": arrangeSong(result.program, result.tones, "melody-bass"),
        full: arrangeSong(result.program, result.tones, "full"),
      };
      setSongResult(result);
      setSongPrograms(programs);
      bindProgram(programs[arrangement], null);
      const methodText = method === "ai" ? "Transcribed with on-device AI."
        : method === "basic" ? "AI model unavailable. Used basic note detection." : "";
      const excerpt = clipped ? ` Practice map covers the first ${SONG_LIMIT_SECONDS} seconds.` : "";
      setAnalyzeMessage((methodText + excerpt).trim() || null);
    } catch (error) {
      if (request.signal.aborted) return;
      setAnalyzeError(error instanceof Error ? error.message : "Could not analyze the recording.");
      setAnalyzeMessage(null);
    } finally {
      if (analysisRequest.current === request) {
        analysisRequest.current = null;
        setAnalyzing(false);
      }
    }
  };

  const exportPracticeMidi = () => {
    if (!songProgram) return;
    const events: TakeEvent[] = [];
    let serial = 0;
    for (const step of songProgram.steps) {
      for (const midi of step.notes) {
        const tokenId = `s${step.index}-${midi}`;
        events.push({ serial: ++serial, t: step.startMs, kind: "on", tokenId, note: midi, velocity: step.velocity });
        events.push({ serial: ++serial, t: step.startMs + step.durationMs, kind: "off", tokenId, note: midi });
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
    const el = keysRef.current;
    if (!el) return;
    refreshSurface();
    const ro = new ResizeObserver(() => refreshSurface());
    ro.observe(el);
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
      engineRef.current.onAudioStateChange = undefined;
    };
  }, []);

  useEffect(() => {
    setCaps(probeCapabilities(forcedMissingFromSearch(window.location.search)));
    void loadPrefs().then((p) => {
      if (!p) return;
      setMaster(p.master);
      setTranspose(p.transpose);
      setA4(p.a4Hz);
      if (p.view === "overview" || p.view === "1" || p.view === "2" || p.view === "3" || p.view === "dual") setView(p.view);
    });
    void listTakes(idbStore).then(setTakes).catch(() => undefined);
    void estimateStorage().then((e) => {
      setStorageText(e.usage != null && e.quota != null ? `${Math.round(e.usage / 1e6)} / ${Math.round(e.quota / 1e6)} MB` : "storage unknown");
    });
  }, []);

  useEffect(() => {
    void savePrefs({ master, transpose, a4Hz: a4, view });
  }, [master, transpose, a4, view]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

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
  // Layout effect, not effect: the pointer router must exist before the first tap can be painted.
  useLayoutEffect(() => {
    const router = new PointerRouter(
      {
        down: (tokenId, midi, velocity) => {
          const token: AttackToken = { id: tokenId, origin: "pointer", sourceId: tokenId, note: midi };
          engineRef.current.noteOn(token, velocity);
          logEvent({ t: performance.now(), kind: "on", tokenId, note: midi, velocity });
          notifyCoach(midi);
        },
        up: (tokenId) => {
          engineRef.current.noteOff({ id: tokenId, origin: "pointer", sourceId: tokenId, note: 0 });
          logEvent({ t: performance.now(), kind: "off", tokenId });
        },
      },
      (x, y) => hitTest(layout, x, y),
      (x, y) => {
        if (velMode === "manual" || touchCurve === "off") return manualVelocity(manualVel);
        const key = keyAt(layout, x, y);
        if (!key) return velocityFromPosition(y, Math.max(1, layout.height), touchCurve);
        return velocityFromPosition(y - key.rect.y, Math.max(1, key.rect.h), touchCurve);
      },
    );
    routerRef.current = router;
    return () => {
      router.panic();
      routerRef.current = null;
      scheduleHeld();
    };
  }, [layout, velMode, manualVel, touchCurve, size.h, view]);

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
      const pack = await loadPack(preset.packUrl, undefined, (done, total) => setProgressPct(0.5 * (done / Math.max(1, total))));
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

  const startAudio = async () => {
    if (loadingPack.current) return;
    setError(null);
    if (audioMissing) {
      setStatus("Unavailable");
      setError("Web Audio is unavailable. This browser cannot produce piano sound.");
      return;
    }
    const engine = engineRef.current;
    try {
      engine.unlockFromGesture();
      if (engine.state !== "ready") {
        setStatus("Preparing");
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

  const panic = () => {
    finishSession(true);
    engineRef.current.panic();
    routerRef.current?.panic();
    midiFifo.current.clear();
    replayRef.current.stop();
    keyboardHeld.current.clear();
    playbackHeld.current.clear();
    setPlayState("stopped");
    setHeld(new Set());
    setSustain(false);
  };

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
  const hearNotes = (midis: number[]) => {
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
        const at = base + index * 0.34;
        engine.noteOn(token, 84, at);
        engine.noteOff(token, at + 0.32);
      });
    };
    if (engineRef.current.state !== "ready") void startAudio().then(play).catch(() => undefined);
    else play();
  };

  const dismissWelcome = (begin: boolean) => {
    setWelcomeOpen(false);
    try {
      localStorage.setItem(WELCOME_KEY, "done");
    } catch {
      /* storage disabled: the tour stays dismissed for this visit */
    }
    if (begin) switchStudioMode("learn");
  };

  const resetPrefs = () => {
    if (!window.confirm("Reset preferences? Saved takes stay.")) return;
    setMaster(0.8);
    setTranspose(0);
    setA4(440);
    setView("2");
    setLabels("scientific");
    setTheme("dark");
    setVelMode("position");
    setTouchCurve("medium");
    setManualVel(96);
    engineRef.current.setSettings({ master: 0.8, transpose: 0, a4Hz: 440 });
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (welcomeOpen || isTypingTarget(ev.target)) return;
      if (ev.repeat) return;
      if (ev.code === "Escape") {
        panic();
        return;
      }
      if (ev.code === "Space") {
        ev.preventDefault();
        setSustain(true);
        engineRef.current.pedal("keyboard", true);
        logEvent({ t: performance.now(), kind: "pedal", value: 127 });
        return;
      }
      if (ev.code === "KeyZ") setStartMidi((s) => Math.max(MIDI_MIN, s - 12));
      if (ev.code === "KeyX") setStartMidi((s) => Math.min(MIDI_MAX - 12, s + 12));
      const midi = keyToMidi(ev.code, 0);
      if (midi == null) return;
      const token: AttackToken = { id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi };
      engineRef.current.noteOn(token, manualVel);
      logEvent({ t: performance.now(), kind: "on", tokenId: token.id, note: midi, velocity: manualVel });
      notifyCoach(midi);
      keyboardHeld.current.add(midi);
      scheduleHeld();
    };
    const onUp = (ev: KeyboardEvent) => {
      if (ev.code === "Space") {
        setSustain(false);
        engineRef.current.pedal("keyboard", false);
        logEvent({ t: performance.now(), kind: "pedal", value: 0 });
      }
      const midi = keyToMidi(ev.code, 0);
      if (midi == null) return;
      engineRef.current.noteOff({ id: `k-${ev.code}`, origin: "keyboard", sourceId: ev.code, note: midi });
      logEvent({ t: performance.now(), kind: "off", tokenId: `k-${ev.code}`, note: midi });
      keyboardHeld.current.delete(midi);
      scheduleHeld();
    };
    const onHide = () => panic();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onHide);
    window.addEventListener("orientationchange", onHide);
    const vis = () => {
      if (document.visibilityState === "hidden") panic();
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onHide);
      window.removeEventListener("orientationchange", onHide);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [manualVel, welcomeOpen]);

  useEffect(() => {
    if (!metro) return;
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
      for (const c of clicks) engineRef.current.click(c.accent, c.time, metroLevel);
      const last = clicks[clicks.length - 1];
      if (last) setBeat(last.beat);
    }, 25);
    return () => {
      window.clearInterval(id);
      schedulerRef.current.bump();
      t.stop();
    };
  }, [metro, bpm, meter.n, meter.d, subdiv, metroLevel, countIn]);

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
        replayRef.current.stop();
        setPlayState("stopped");
        replayFrom.current = -1;
      }
    }, 16);
    return () => window.clearInterval(id);
  }, [playState]);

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
    setTakes(await listTakes(idbStore));
  };

  const setSustainState = (down: boolean) => {
    setSustain(down);
    engineRef.current.pedal("panel", down);
    logEvent({ t: performance.now(), kind: "pedal", value: down ? 127 : 0 });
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

  const liveReadout = useMemo(() => {
    if (held.size === 0) return "";
    const notes = [...held].sort((a, b) => a - b);
    const chord = notes.length >= 2 ? recognizeChord(notes) : undefined;
    const names = notes.slice(0, 4).map((m) => noteName(m)).join(" ");
    return chord ? `${chord} · ${names}` : names;
  }, [held]);

  const practiceControls = {
    mode: practiceMode,
    hand,
    speed: practiceSpeed,
    loop: coachSnap.loopAct,
    running: running != null,
    result: timingResult,
    advice: timingResult ? judgement : null,
    listenLabel: studioMode === "learn" ? "Hear Demo" : "Play Keys",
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
    onSpeed: (s: number) => setPracticeSpeed(s),
    onToggleLoop: () => setCoachSnap(coachRef.current.setLoopAct(!coachSnap.loopAct)),
    onRestart: () => {
      finishSession(true);
      setTimingResult(null);
      setCoachSnap(coachRef.current.reset());
    },
    onListen: () => (running ? finishSession(true) : startSession("listen")),
    onStartTiming: () => (running ? finishSession(true) : startSession("timing")),
  };

  const selectAct = (actIdx: number | null) => {
    finishSession(true);
    setCoachSnap(coachRef.current.selectAct(actIdx));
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

  const toggle = (on: boolean, text: string, onClick: () => void) => (
    <button type="button" aria-pressed={on} className={on ? "on" : ""} onClick={onClick}>{text}</button>
  );

  return (
    <div className={`app ${perfMode ? "performance" : ""} ${studioMode !== "play" ? "studying" : ""}`}>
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
        <button type="button" onClick={() => setWelcomeOpen(true)}>Help</button>
        <button type="button" className={settingsOpen ? "on" : ""} aria-expanded={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}>
          {settingsOpen ? "Hide settings" : "Settings"}
        </button>
        <button className="panic" onClick={panic} title="Stop all sound">
          Panic
        </button>
      </header>

      {settingsOpen ? (
        <div className="settings-drawer">
          <div className="settings-group">
            <span className="group-title">Sound & Touch</span>
            <label>
              Search
              <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Preset search" />
            </label>
            <select value={activePreset} disabled={stagedPreset !== null} onChange={(e) => void applyPack(e.target.value)} aria-label="Preset">
              {presets.map((p) => (
                <option key={p.id} value={p.id} disabled={!p.available || missingPresets.has(p.id)}>
                  {p.display}
                  {!p.available ? " (unavailable)" : missingPresets.has(p.id) ? " (not installed)" : ""}
                  {favorites.has(p.id) ? " ★" : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setFavorites((prev) => {
                  const n = new Set(prev);
                  if (n.has(activePreset)) n.delete(activePreset);
                  else n.add(activePreset);
                  return n;
                });
              }}
            >
              Fav
            </button>
            <button type="button" onClick={grandReset} disabled={stagedPreset !== null}>Grand piano reset</button>
            <select value={touchCurve} onChange={(e) => setTouchCurve(e.target.value as ResponseCurve)} aria-label="Touch response">
              <option value="soft">Touch: Soft</option>
              <option value="medium">Touch: Medium</option>
              <option value="hard">Touch: Hard</option>
              <option value="off">Touch: Fixed</option>
            </select>
            <select value={velMode} onChange={(e) => setVelMode(e.target.value as "manual" | "position")} aria-label="Velocity mode">
              <option value="position">Loudness from where you tap</option>
              <option value="manual">Fixed loudness</option>
            </select>
            <label>
              Vel
              <input type="number" min={1} max={127} value={manualVel} onChange={(e) => setManualVel(clampInt(Number(e.target.value), 1, 127, 96))} />
            </label>
            <label>
              Transpose
              <input
                type="number"
                min={-12}
                max={12}
                value={transpose}
                onChange={(e) => {
                  const v = clampInt(Number(e.target.value), -12, 12, 0);
                  setTranspose(v);
                  engineRef.current.setSettings({ transpose: v });
                }}
              />
            </label>
            <label>
              A4
              <input
                type="number"
                min={427}
                max={453}
                step={0.2}
                value={a4}
                onChange={(e) => {
                  const v = clampFloat(Number(e.target.value), 427, 453, 440);
                  setA4(v);
                  engineRef.current.setSettings({ a4Hz: v });
                }}
              />
            </label>
            {toggle(latch, latch ? "Sustain latch: On" : "Sustain latch", () => setLatch((v) => !v))}
          </div>

          <div className="settings-group">
            <span className="group-title">Room & Effects</span>
            <select
              value={fx.reverb}
              onChange={(e) => {
                const next = { ...fx, reverb: e.target.value as ReverbId };
                setFx(next);
                engineRef.current.setEffects(next);
              }}
              aria-label="Reverb"
            >
              <option value="off">Reverb off</option>
              <option value="room">Room</option>
              <option value="hall">Concert Hall</option>
              <option value="plate">Plate</option>
            </select>
            <label>
              Reverb
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={fx.reverbDepth}
                onChange={(e) => {
                  const next = { ...fx, reverbDepth: Number(e.target.value) };
                  setFx(next);
                  engineRef.current.setEffects(next);
                }}
              />
            </label>
            <select
              value={fx.chorus}
              onChange={(e) => {
                const next = { ...fx, chorus: e.target.value as ChorusId };
                setFx(next);
                engineRef.current.setEffects(next);
              }}
              aria-label="Chorus"
            >
              <option value="off">Chorus off</option>
              <option value="chorus1">Chorus 1</option>
              <option value="chorus2">Chorus 2</option>
            </select>
            <label>
              Chorus
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={fx.chorusDepth}
                onChange={(e) => {
                  const next = { ...fx, chorusDepth: Number(e.target.value) };
                  setFx(next);
                  engineRef.current.setEffects(next);
                }}
              />
            </label>
            <select
              value={fx.eq}
              onChange={(e) => {
                const next = { ...fx, eq: e.target.value as EqId };
                setFx(next);
                engineRef.current.setEffects(next);
              }}
              aria-label="EQ"
            >
              <option value="piano">EQ Concert Piano</option>
              <option value="flat">EQ Flat</option>
              <option value="bright">EQ Bright</option>
              <option value="warm">EQ Warm</option>
              <option value="bass">EQ Bass</option>
            </select>
            {toggle(fx.bypass, fx.bypass ? "Dry (no effects): On" : "Dry (no effects)", () => {
              const next = { ...fx, bypass: !fx.bypass };
              setFx(next);
              engineRef.current.setEffects(next);
            })}
          </div>

          <div className="settings-group">
            <span className="group-title">Keyboard & Labels</span>
            <select value={view} onChange={(e) => setView(e.target.value as ViewMode)} aria-label="Key view">
              <option value="overview">Overview (61 keys)</option>
              <option value="1">1 octave</option>
              <option value="2">2 octaves</option>
              <option value="3">3 octaves</option>
              <option value="dual">Dual row</option>
            </select>
            <select value={labels} onChange={(e) => setLabels(e.target.value as LabelStyle)} aria-label="Key labels">
              <option value="scientific">Labels: C4</option>
              <option value="sharps">Labels: Sharps</option>
              <option value="flats">Labels: Flats</option>
              <option value="solfege">Labels: Do Re Mi</option>
              <option value="sargam">Labels: Sa Re Ga (Sa = key note)</option>
              <option value="off">Labels: Off</option>
            </select>
            <select value={theme} onChange={(e) => setTheme(e.target.value as "dark" | "light" | "system")} aria-label="Theme">
              <option value="dark">Theme: Studio Dark</option>
              <option value="light">Theme: Ivory Light</option>
              <option value="system">Theme: System</option>
            </select>
            <label>
              Key height
              <input type="range" min={180} max={460} value={keyHeight} onChange={(e) => setKeyHeight(Number(e.target.value))} />
            </label>
            {toggle(dual, dual ? "Dual: On" : "Dual", () => {
              setDual(!dual);
              engineRef.current.setSettings({ dualEnabled: !dual });
            })}
            {toggle(split, split ? "Split: On" : "Split", () => {
              setSplit(!split);
              engineRef.current.setSettings({ splitEnabled: !split });
            })}
            <label>
              Split at
              <input
                type="number"
                min={36}
                max={96}
                value={splitPoint}
                onChange={(e) => {
                  const v = clampInt(Number(e.target.value), 36, 96, 54);
                  setSplitPoint(v);
                  engineRef.current.setSettings({ splitPoint: v });
                }}
              />
            </label>
            <label>
              Main
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={mainVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMainVol(v);
                  engineRef.current.setSettings({ partGain: { main: v, dual: dualVol, split: splitVol } });
                }}
              />
            </label>
            <label>
              Dual vol
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={dualVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setDualVol(v);
                  engineRef.current.setSettings({ partGain: { main: mainVol, dual: v, split: splitVol } });
                }}
              />
            </label>
            <label>
              Split vol
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={splitVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSplitVol(v);
                  engineRef.current.setSettings({ partGain: { main: mainVol, dual: dualVol, split: v } });
                }}
              />
            </label>
            <label>
              Main oct
              <input
                type="number"
                min={-2}
                max={2}
                value={mainOct}
                onChange={(e) => {
                  const v = clampInt(Number(e.target.value), -2, 2, 0);
                  setMainOct(v);
                  engineRef.current.setSettings({ partOctave: { main: v, dual: dualOct, split: splitOct } });
                }}
              />
            </label>
            <label>
              Dual oct
              <input
                type="number"
                min={-2}
                max={2}
                value={dualOct}
                onChange={(e) => {
                  const v = clampInt(Number(e.target.value), -2, 2, 0);
                  setDualOct(v);
                  engineRef.current.setSettings({ partOctave: { main: mainOct, dual: v, split: splitOct } });
                }}
              />
            </label>
            <label>
              Split oct
              <input
                type="number"
                min={-2}
                max={2}
                value={splitOct}
                onChange={(e) => {
                  const v = clampInt(Number(e.target.value), -2, 2, 0);
                  setSplitOct(v);
                  engineRef.current.setSettings({ partOctave: { main: mainOct, dual: dualOct, split: v } });
                }}
              />
            </label>
            <label>
              Dual start
              <input type="number" min={36} max={84} value={dualStart} onChange={(e) => setDualStart(Math.max(36, Math.min(84, Number(e.target.value) || 60)))} />
            </label>
          </div>

          <div className="settings-group">
            <span className="group-title">Metronome & Export</span>
            <label>
              BPM {bpm}
              <input
                type="range"
                min={11}
                max={280}
                value={bpm}
                aria-label="Tempo"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const ctx = engineRef.current.context;
                  if (ctx) transportRef.current.setTempo(v, ctx.currentTime, ctx.sampleRate);
                  setBpm(v);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const next = tapRef.current.tap(performance.now() / 1000);
                if (next) setBpm(Math.round(next));
              }}
            >
              Tap
            </button>
            <label>
              Meter
              <input type="number" min={0} max={60} value={meter.n} onChange={(e) => setMeter({ ...meter, n: clampInt(Number(e.target.value), 0, 60, 4) })} />
              /
              <select value={meter.d} onChange={(e) => setMeter({ ...meter, d: Number(e.target.value) })} aria-label="Beat unit">
                <option value={2}>2</option>
                <option value={4}>4</option>
                <option value={8}>8</option>
                <option value={16}>16</option>
              </select>
            </label>
            <label>
              Sub
              <input type="number" min={1} max={4} value={subdiv} onChange={(e) => setSubdiv(clampInt(Number(e.target.value), 1, 4, 1))} />
            </label>
            <label>
              Count
              <input type="number" min={0} max={4} value={countIn} onChange={(e) => setCountIn(clampInt(Number(e.target.value), 0, 4, 0))} />
            </label>
            <label>
              Metro level
              <input type="range" min={0} max={1} step={0.01} value={metroLevel} aria-label="Metro level" onChange={(e) => setMetroLevel(Number(e.target.value))} />
            </label>
            <button
              type="button"
              onClick={() => {
                const ev = journalRef.current.events;
                const smf = writeSmf(ev, bpm);
                const copy = new Uint8Array(smf.byteLength);
                copy.set(smf);
                downloadBlob(new Blob([copy], { type: "audio/midi" }), "take.mid");
                setError(smfLossWarnings({ certified: false, dual, split, a4Hz: a4 }).join(" "));
              }}
            >
              Export MIDI
            </button>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  try {
                    const wav = await exportTakeWav(engineRef.current, journalRef.current.events, 80_000_000);
                    downloadBlob(new Blob([wav], { type: "audio/wav" }), "take.wav");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e));
                  }
                })();
              }}
            >
              Export WAV
            </button>
            {takes.length ? (
              <>
                {takes.map((t) => (
                  <button key={t.id} type="button" onClick={() => { journalRef.current.events = t.events; }}>
                    {t.name}
                  </button>
                ))}
                <button type="button" onClick={() => downloadBlob(new Blob([exportProject(takes)], { type: "application/json" }), "piano61-project.json")}>
                  Backup
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = takes[0]?.id;
                    if (!id || !window.confirm("Delete this take?")) return;
                    void deleteTake(idbStore, id, true).then(() => listTakes(idbStore).then(setTakes));
                  }}
                >
                  Delete take
                </button>
              </>
            ) : null}
            <label>
              Restore
              <input
                type="file"
                accept="application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file
                    .text()
                    .then((txt) => importProject(idbStore, txt).then(() => listTakes(idbStore).then(setTakes)))
                    .catch((err) => {
                      setError(err instanceof Error ? err.message : String(err));
                    });
                }}
              />
            </label>
          </div>

          <div className="settings-group">
            <span className="group-title">MIDI, Storage & Diagnostics</span>
            <button
              type="button"
              onClick={() => {
                void requestMidi({
                  noteOn: (note, velocity, channel, portId) => {
                    if (note < 36 || note > 96) return;
                    const id = midiFifo.current.attack(portId, channel, note);
                    engineRef.current.noteOn({ id, origin: "midi", sourceId: portId, note }, velocity);
                    notifyCoach(note);
                  },
                  noteOff: (note, channel, portId) => {
                    const id = midiFifo.current.release(portId, channel, note);
                    if (!id) return;
                    engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note });
                  },
                  pedal: (value, _ch, portId) => engineRef.current.pedal(`midi:${portId}`, value >= 64),
                  disconnected: (portId) => {
                    for (const id of midiFifo.current.clear()) {
                      engineRef.current.noteOff({ id, origin: "midi", sourceId: portId, note: 0 });
                    }
                    engineRef.current.panic();
                    setMidiState("MIDI disconnected");
                  },
                }).then((r) => setMidiState(r === "ok" ? "MIDI on" : `MIDI ${r}`));
              }}
            >
              {midiState}
            </button>
            {handlerP95 != null ? <span className="status">handler p95 {handlerP95.toFixed(2)} ms</span> : null}
            {latencyMs != null ? <span className="status">device output {latencyMs.toFixed(1)} ms</span> : null}
            <span className="status">
              {storageText} · {offlineCopy}
              {packBytes ? ` · ${(packBytes / 1e6).toFixed(0)} MB pack` : ""}
            </span>
            <button type="button" onClick={resetPrefs}>Reset prefs</button>
            <button
              type="button"
              onClick={() => {
                const st = updateGate.current.request(engineRef.current.liveVoiceCount(), recording, false);
                setUpdateText(st);
                if (st === "waiting") {
                  void navigator.serviceWorker?.getRegistration().then((reg) => {
                    reg?.waiting?.postMessage("SKIP_WAITING");
                    setUpdateText(updateGate.current.apply(true));
                  });
                }
              }}
            >
              Update {updateText}
            </button>
          </div>
        </div>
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
          <button type="button" className={metro ? "on" : ""} onClick={() => setMetro((m) => !m)}>
            Metro {metro ? `${beat + 1} · ${bpm}` : ""}
          </button>
          <button
            type="button"
            className={recording ? "on" : ""}
            onClick={() => {
              if (!recording) {
                const begin = () => {
                  journalRef.current.start(`take-${Date.now()}`, performance.now());
                  setRecording(true);
                };
                if (countIn > 0 && metro) {
                  const ctx = engineRef.current.context;
                  const wait = ctx ? Math.max(0, countInEnd(metroCfg(), ctx.currentTime) - ctx.currentTime) : 0;
                  window.setTimeout(begin, wait * 1000);
                } else begin();
              } else {
                const leftover = journalRef.current.flush();
                if (leftover) queuePersist(leftover);
                const ev = journalRef.current.stop();
                setRecording(false);
                void persistTake(ev);
              }
            }}
          >
            {recording ? "Stop rec" : "Record"}
          </button>
          <button
            type="button"
            onClick={() => {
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
          <button type="button" onClick={() => setPerfMode(true)}>Perform</button>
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
              controls={practiceControls}
              onSelectLesson={(id) => {
                setActiveLessonId(id);
                const chosen = course.lessons.find((l) => l.id === id) ?? course.lessons[0]!;
                bindProgram(chosen, null);
              }}
              onSelectAct={selectAct}
              onJumpStep={jumpStep}
            />
          ) : null}
        </Suspense>
      ) : null}

      {!perfMode && studioMode === "songlab" ? (
        <Suspense fallback={<div className="studio-panel" />}>
          <SongLabPanel
            result={songResult}
            program={songProgram}
            arrangement={arrangement}
            analyzing={analyzing}
            analyzeMessage={analyzeMessage}
            analyzeError={analyzeError}
            coach={songResult ? coachSnap : null}
            currentStep={currentStep}
            judgement={judgement}
            controls={practiceControls}
            onArrangement={(level) => {
              setArrangement(level);
              const program = songPrograms?.[level];
              if (program) bindProgram(program, null);
            }}
            onUploadFile={(file) => void runAnalysis(file)}
            onCancelAnalysis={cancelAnalysis}
            onRunSample={() => void runAnalysis(null)}
            onSelectAct={selectAct}
            onJumpStep={jumpStep}
            onExportMidi={exportPracticeMidi}
          />
        </Suspense>
      ) : null}

      {status === "Locked" || status === "Preparing" ? (
        <div className="banner">
          <span className="banner-copy">
            Press <strong>Start</strong> to hear the sampled piano.
            {status === "Preparing" ? ` Loading the grand piano (${Math.round(progressPct * 100)}%)...` : " Your first tap on a key also turns the sound on."}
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
      {error ? <div className="banner">{error}</div> : null}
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
          clock={sessionClock}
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
        style={{ minHeight: studioMode === "play" ? keyHeight : Math.max(size.w < 520 ? 186 : 200, Math.round(viewportH * (size.w < 520 ? 0.22 : 0.28))) }}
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
          // iOS only unlocks audio inside a touch, so the first key tap also turns the piano on.
          if (status === "Locked" && !audioMissing) void startAudio();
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
                className={`key white ${k.midi === 60 ? "middle-c" : ""} ${held.has(k.midi) ? "held" : ""} ${cue ? (isMatched ? "matched" : "target") : ""} ${cue?.hand === "LH" ? "lh" : ""}`}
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
                className={`key black ${held.has(k.midi) ? "held" : ""} ${cue ? (isMatched ? "matched" : "target") : ""} ${cue?.hand === "LH" ? "lh" : ""}`}
                style={{ left: k.rect.x, top: k.rect.y, width: k.rect.w, height: k.rect.h }}
                data-midi={k.midi}
                aria-label={noteName(k.midi)}
                aria-pressed={held.has(k.midi)}
                tabIndex={-1}
              >
                {cue ? <em className="finger-badge black-badge">{cue.finger}</em> : null}
                {labels !== "off" && labels !== "scientific" ? <span>{keyLabel(k.midi, labels, tonic)}</span> : null}
              </button>
            );
          })}
      </div>
    </div>
  );
}
