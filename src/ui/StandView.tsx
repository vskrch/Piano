import { memo, useEffect, useMemo, useRef } from "react";
import type { CoachSnapshot, HandChoice } from "../learn/coach";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import { MAX_SPEED, MIN_SPEED, SPEED_PRESETS, nudgeSpeed, type PracticeMode } from "../learn/session";
import { parseKey, scalePitchClasses } from "../music/key";
import { centerScroll } from "./follow";
import { listenStateText } from "./ListenPanel";
import type { ListenState } from "./listenSession";
import {
  cLabel, handName, heardText, keyChip, keyMapGeometry, keyMarks, nextSteps, nowIndex, nowNotes,
  pedalStep, progressText, scopeLabel, stepSummary, stripWindow, tempoText, type KeyMark, type NowNote, type ParsedKey,
} from "./stand";
import "./stand.css";

export interface StandViewProps {
  program: PracticeProgram;
  coach: CoachSnapshot;
  /** The step sounding during Listen / Play in time / the Original recording; null when the music waits (Wait mode). */
  playStep: number | null;
  scope: { start: number; end: number };
  mode: PracticeMode;
  hand: HandChoice;
  speed: number;
  loop: boolean;
  running: boolean;
  /** Play-in-time line / result advice. */
  judgement: string | null;
  /** program.keySignature plus the Song Lab summary's keyConfidence / keyAlternative. */
  keyInfo: { signature: string; confidence?: number; alternative?: string };
  /** Second line in the user's label style (Do-Re-Mi / Sa-Re-Ga); null when it would repeat the note name. */
  labelOf?: (midi: number) => string | null;
  listen: { on: boolean; heard: number[] | null; verdict: string | null; state?: ListenState; onResume?: (() => void) | undefined; available: boolean };
  anyOctave: boolean;
  /** Song Lab Original recording. */
  recording: { available: boolean; playing: boolean };
  /** Sound not started yet. */
  audioLocked: boolean;
  /** Practice paused on blur. */
  paused: boolean;
  onMode: (mode: PracticeMode) => void;
  onSpeed: (speed: number) => void;
  onPlay: () => void;
  onStop: () => void;
  onStepBy: (delta: -1 | 1) => void;
  onJumpStep: (index: number) => void;
  onToggleLoop: () => void;
  onRestart: () => void;
  onToggleListen: () => void;
  onToggleAnyOctave: () => void;
  onToggleRecording: () => void;
  onStartAudio: () => void;
  onResume: () => void;
  onClose: () => void;
}

const MODES: Array<{ id: PracticeMode; label: string }> = [
  { id: "listen", label: "1 Listen" },
  { id: "wait", label: "2 Wait for me" },
  { id: "timing", label: "3 Play in time" },
];
const NEXT_COUNT = 4;
const STRIP_RADIUS = 30;
const GEOMETRY = keyMapGeometry();

const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Keeps the screen awake while open (feature-detected; refused requests are ignored). */
function useWakeLock(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let closed = false;
    const request = () => {
      if (!navigator.wakeLock || document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => {
        if (closed) void l.release().catch(() => undefined);
        else lock = l;
      }).catch(() => undefined);
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

function NoteBlock({ note, labelOf }: { note: NowNote; labelOf: StandViewProps["labelOf"] }) {
  const second = labelOf?.(note.midi) ?? null;
  return (
    <li className={`stand-note ${note.hand === "RH" ? "rh" : "lh"}${note.auto ? " auto" : ""}`}>
      <span className="stand-note-name">{note.name}</span>
      {second ? <span className="stand-note-label">{second}</span> : null}
      <span className="stand-badge">{note.badge}</span>
      {note.auto ? <span className="stand-auto">app plays</span> : null}
    </li>
  );
}

function NowCard(p: { step: PracticeStep | null; notes: NowNote[]; props: StandViewProps }) {
  const { props } = p;
  const { coach } = props;
  if (!p.step) {
    return (
      <div className="stand-now stand-done" role="group" aria-label="Finished">
        <p className="stand-done-title">All done</p>
        <p className="stand-done-score">{coach.accuracy}% accuracy</p>
        <button type="button" className="stand-big" onClick={props.onRestart}>Restart</button>
      </div>
    );
  }
  const body = (
    <>
      <ul className="stand-notes" aria-label="Notes to play">
        {p.notes.map((n) => <NoteBlock key={n.midi} note={n} labelOf={props.labelOf} />)}
      </ul>
      {p.step.chord ? <p className="stand-chord">{p.step.chord}</p> : null}
    </>
  );
  const waiting = props.mode === "wait" && props.playStep == null;
  const described = p.notes.map((n) => `${n.name} ${n.badge}${n.auto ? " app plays" : ""}`).join(", ");
  const chord = p.step.chord ? `, ${p.step.chord}` : "";
  return waiting ? (
    <button type="button" className="stand-now" aria-label={`Next step. Now: ${described}${chord}`} onClick={() => props.onStepBy(1)}>{body}</button>
  ) : (
    <div className="stand-now" role="group" aria-label="Now">{body}</div>
  );
}

function KeyMap({ marks, scalePcs }: { marks: Map<number, KeyMark>; scalePcs: ReadonlySet<number> }) {
  return (
    <div className="stand-map" aria-hidden="true">
      <div className="stand-keys">
        {GEOMETRY.map((g) => {
          const m = marks.get(g.midi);
          const cls = ["stand-key", g.black ? "black" : "white", m?.fill ? `fill-${m.fill.toLowerCase()}` : "", m?.auto ? "auto" : "", m?.next ? "next" : "", m?.heard ? "heard" : "", g.midi === 60 ? "middle" : ""];
          return (
            <span key={g.midi} className={cls.filter(Boolean).join(" ")} style={{ left: `${g.left}%`, width: `${g.width}%` }}>
              {m?.finger ? <b>{m.finger}</b> : null}
              {scalePcs.has(g.midi % 12) ? <i className="stand-dot" /> : null}
            </span>
          );
        })}
      </div>
      <div className="stand-clabels">
        {GEOMETRY.filter((g) => cLabel(g.midi)).map((g) => (
          <span key={g.midi} className={g.midi === 60 ? "middle" : ""} style={{ left: `${g.left}%` }}>{cLabel(g.midi)}</span>
        ))}
      </div>
    </div>
  );
}

function TuneStrip({ program, scope, index, key_, onJump, disabled }: { program: PracticeProgram; scope: StandViewProps["scope"]; index: number; key_: ParsedKey; onJump: (i: number) => void; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const win = stripWindow(scope, index, STRIP_RADIUS);
  useEffect(() => {
    const strip = ref.current;
    const here = strip?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!strip || !here) return;
    strip.scrollTo({ left: centerScroll(here.offsetLeft, here.offsetWidth, strip.clientWidth), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [index, win.start]);
  return (
    <div className="stand-strip" ref={ref} role="group" aria-label="The tune, step by step">
      {program.steps.slice(win.start, win.end).map((s) => {
        const sum = stepSummary(s, key_);
        const state = s.index === index ? "now" : s.index < index ? "done" : "";
        return (
          <button key={s.index} type="button" disabled={disabled} className={`stand-chip ${state}`} aria-current={s.index === index ? "step" : undefined} aria-label={`Step ${s.index - scope.start + 1}: ${sum.names}, fingers ${sum.fingers}${s.reviewReason ? ", check this one" : ""}`} onClick={() => onJump(s.index)}>
            <span>{sum.names}</span>
            <small>{sum.fingers}</small>
            {s.reviewReason ? <em aria-hidden="true">?</em> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Full-screen conductor view for a keyboard on the music rest: key, tune and the 61-key map, large and glanceable. */
export const StandView = memo(function StandView(props: StandViewProps) {
  const { program, coach, playStep, scope, mode, hand, speed, running, keyInfo, listen } = props;
  const rootRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const key = useMemo(() => parseKey(keyInfo.signature), [keyInfo.signature]);
  const scalePcs = useMemo(() => new Set(key ? scalePitchClasses(key.tonic, key.mode) : []), [key]);
  const index = nowIndex(coach, playStep);
  const step = index != null ? program.steps[index] ?? null : null;
  const upcoming = index != null ? nextSteps(program, scope, index, NEXT_COUNT) : [];
  const notes = step ? nowNotes(step, hand, mode, key) : [];
  const marks = keyMarks(step, upcoming[0], listen.on ? listen.heard : null, notes.filter((n) => n.auto).map((n) => n.midi));
  const heard = listen.on ? heardText(listen.heard, key) : null;
  const line = mode === "wait" ? coach.feedback : props.judgement;
  const { onStepBy } = props;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useWakeLock();
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const parent = root.parentElement;
    const siblings = parent ? [...parent.children].filter((el) => el !== root) : [];
    for (const el of siblings) el.setAttribute("inert", "");
    const focusables = () =>
      [...root.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(
        (el) => el.getClientRects().length > 0,
      );
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && root.contains(active);
      if (e.shiftKey && (!inside || active === first || active === headingRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !root.contains(e.target)) headingRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      for (const el of siblings) el.removeAttribute("inert");
    };
  }, []);
  useEffect(() => {
    if (mode !== "wait") return;
    const onKey = (e: KeyboardEvent) => {
      const d = pedalStep(e);
      if (d == null) return;
      e.preventDefault();
      onStepBy(d);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, onStepBy]);

  return (
    <section ref={rootRef} className="stand" role="dialog" aria-modal="true" aria-label="Stand view">
      <header className="stand-top">
        <h1 ref={headingRef} tabIndex={-1} className="stand-title">{program.title}</h1>
        <span className="stand-meta">{scopeLabel(program, coach)}</span>
        <span className="stand-meta">{progressText(coach, scope, playStep)}</span>
        <span className="stand-keychip"><span className="stand-meta-label">Key</span> {keyChip(keyInfo.signature, keyInfo.confidence, keyInfo.alternative)}</span>
        <span className="stand-meta">{tempoText(program.bpm, speed)}</span>
        <span className="stand-meta">{handName(hand)}</span>
        <button type="button" className="stand-exit" onClick={props.onClose}>Exit stand view</button>
      </header>

      {props.audioLocked ? (
        <div className="stand-banner" role="status"><span>Sound is off.</span><button type="button" onClick={props.onStartAudio}>Turn on sound</button></div>
      ) : null}
      {props.paused ? (
        <div className="stand-banner" role="status"><span>Practice paused.</span><button type="button" onClick={props.onResume}>Resume practice</button></div>
      ) : null}

      <div className="stand-main">
        <NowCard step={step} notes={notes} props={props} />
        <ol className="stand-next" aria-label="Coming up">
          {upcoming.map((s, i) => {
            const sum = stepSummary(s, key);
            return (
              <li key={s.index} className={`n${i}`}>
                <span className="stand-next-names">{sum.names}</span>
                <span className="stand-next-fingers">{sum.fingers}</span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="stand-feedback" aria-live="polite">
        {line ? <p>{line}</p> : null}
        {heard ? <p className="stand-heard">{heard}</p> : null}
        {listen.on && listen.state && listen.state !== "on" ? (
          <p className="stand-heard">
            {listenStateText(listen.state)}
            {listen.state === "suspended" && listen.onResume ? (
              <button type="button" onClick={listen.onResume}>Resume</button>
            ) : null}
          </p>
        ) : null}
        {listen.on && listen.verdict ? <p className={`stand-verdict ${listen.verdict.startsWith("✓") ? "yes" : "no"}`}>{listen.verdict}</p> : null}
      </div>

      <TuneStrip program={program} scope={scope} index={index ?? coach.stepIndex} key_={key} onJump={props.onJumpStep} disabled={playStep != null} />
      <KeyMap marks={marks} scalePcs={scalePcs} />

      <div className="stand-controls">
        <button type="button" disabled={running || playStep != null} onClick={() => onStepBy(-1)}>◀ Back</button>
        {running ? (
          <button type="button" className="stand-go on" onClick={props.onStop}>Stop ■</button>
        ) : (
          <button type="button" className="stand-go" onClick={props.onPlay}>{mode === "timing" ? "Count in & play ▶" : "Play ▶"}</button>
        )}
        <button type="button" disabled={running || playStep != null} onClick={() => onStepBy(1)}>Next ▶</button>
        <div
          className="stand-seg"
          role="radiogroup"
          aria-label="Practice step"
          onKeyDown={(e) => {
            const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
            if (!delta) return;
            e.preventDefault();
            e.stopPropagation();
            const idx = MODES.findIndex((m) => m.id === mode);
            const nextIdx = (idx + delta + MODES.length) % MODES.length;
            const next = MODES[nextIdx]!;
            props.onMode(next.id);
            const buttons = e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
            buttons[nextIdx]?.focus();
          }}
        >
          {MODES.map((m) => (
            <button key={m.id} type="button" role="radio" tabIndex={mode === m.id ? 0 : -1} aria-checked={mode === m.id} className={mode === m.id ? "on" : ""} onClick={() => props.onMode(m.id)}>{m.label}</button>
          ))}
        </div>
        <div className="stand-seg" role="group" aria-label="Practice speed">
          <button type="button" aria-label="Slower" disabled={speed <= MIN_SPEED} onClick={() => props.onSpeed(nudgeSpeed(speed, -1))}>−</button>
          <output className="stand-speed" aria-label="Speed">{Math.round(speed * 100)}%</output>
          <button type="button" aria-label="Faster" disabled={speed >= MAX_SPEED} onClick={() => props.onSpeed(nudgeSpeed(speed, 1))}>+</button>
          {SPEED_PRESETS.map((s) => (
            <button key={s} type="button" aria-pressed={Math.abs(speed - s) < 0.001} className={Math.abs(speed - s) < 0.001 ? "on" : ""} onClick={() => props.onSpeed(s)}>{Math.round(s * 100)}%</button>
          ))}
        </div>
        <button type="button" aria-pressed={props.loop} className={props.loop ? "on" : ""} onClick={props.onToggleLoop}>{props.loop ? "Loop: On" : "Loop"}</button>
        {props.recording.available ? (
          <button type="button" aria-pressed={props.recording.playing} className={props.recording.playing ? "on" : ""} onClick={props.onToggleRecording}>With recording</button>
        ) : null}
        {listen.available ? (
          <button type="button" aria-pressed={listen.on} className={listen.on ? "on" : ""} onClick={props.onToggleListen}><span aria-hidden="true">🎹 </span>Play on my piano</button>
        ) : null}
        <button type="button" aria-pressed={props.anyOctave} className={props.anyOctave ? "on" : ""} onClick={props.onToggleAnyOctave}>Any octave</button>
        <button type="button" onClick={props.onRestart}>Restart</button>
      </div>
    </section>
  );
});

export default StandView;
