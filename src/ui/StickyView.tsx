import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_SPEED, MIN_SPEED, nudgeSpeed } from "../learn/session";
import { parseKey, spellNote } from "../music/key";
import { centerScroll } from "./follow";
import { listenStateText } from "./ListenPanel";
import { keyMapGeometry, keyMarks, nowIndex, nowNotes, type KeyMark, type ParsedKey } from "./stand";
import { reducedMotion, useStandDialog } from "./standDialog";
import type { StandViewProps } from "./StandView";
import {
  LETTER_CHOICES, LOOK_CHOICES, homeFor, legend, lineAt, loadStickyPrefs, partLabel, passOf, pickedLetters, saveStickyPrefs, stickyLines, stickyPages, tokenState, wordPass, writeNote,
  type StickyLetters, type StickyLine, type StickyPrefs, type StickyToken, type Written,
} from "./sticky";
import { STUCK_MS, TEACH_SPEED, lightsOn, linesToLearn, nextTeach, teachRange, whereIs, type TeachStage, type TeachState } from "./teach";
import "./sticky.css";

export interface StickyViewProps extends StandViewProps {
  /** The way of writing that matches the names on the keys; the sheet follows it until the learner picks another here. */
  startLetters: StickyLetters;
  /** Pitch class of Sa for this song: the one found in the recording, else the key note. */
  sa: number;
  /** Song Lab versions of the tune to switch between; empty for lessons. */
  versions: Array<{ label: string; on: boolean; onPick: () => void }>;
  /** Practises only these steps, over and over unless `loop` is false. */
  onLoopSteps: (range: { start: number; end: number }, loop?: boolean) => void;
  /** Practises one act of the song, or the whole tune (null). */
  onPart: (act: number | null) => void;
  /** Plays the steps being practised, whatever the mode. */
  onHear: () => void;
  /** The guided lesson started or ended: while it runs any octave counts. */
  onTeaching: (on: boolean) => void;
  /** Percent of the piano sound loaded while it is loading; null otherwise. */
  soundLoading: number | null;
  /** False where the browser cannot play sound: the lesson then skips listening. */
  canHear: boolean;
  /** Swaps to the detailed Stand view for the same song and step. */
  onDetails: () => void;
}

const STAGES: Array<{ id: TeachStage; label: string; say: string }> = [
  { id: "hear", label: "Listen", say: "Listen first. Watch the note and the keys." },
  { id: "guided", label: "Follow the light", say: "Your turn. Press the green key." },
  { id: "solo", label: "On your own", say: "Again, without the light. It comes back if you need it." },
];
const PRAISE_MS = 1100;

/** The part of the song on the sheet: an act, or the steps of an A–B loop set before opening (act null). */
interface Part { start: number; end: number; act: number | null }

const GEOMETRY = keyMapGeometry();
type Write = (midi: number) => Written;

const spoken = (w: Written): string => `${w.name}${w.caret ? " black key" : ""}${w.octave > 0 ? " higher" : w.octave < 0 ? " lower" : ""}`;

/** One hand-written note: octave dots and ^ sit above the letter, low dots below it. */
function Letter({ w }: { w: Written }) {
  return (
    <span className="sn-letter" aria-hidden="true">
      <i className="sn-up">{"•".repeat(Math.max(0, w.octave))}{w.caret ? <b>^</b> : null}</i>
      <span>{w.name}</span>
      <i className="sn-down">{"•".repeat(Math.max(0, -w.octave))}</i>
    </span>
  );
}

interface LineProps {
  line: StickyLine;
  steps: StandViewProps["program"]["steps"];
  /** The step to play now, or -1 when it is on another line (so lines that do not change are not drawn again). */
  index: number;
  state: "now" | "done" | "";
  write: Write;
  fingers: boolean;
  disabled: boolean;
  onJump: (index: number) => void;
}

const Line = memo(function Line({ line, steps, index, state, write, fingers, disabled, onJump }: LineProps) {
  const token = (t: StickyToken) => {
    const step = steps[t.steps[0]!]!;
    const mark = index >= 0 ? tokenState(t, line, index) : state;
    const cues = [...step.cues].reverse();
    return (
      <button
        key={t.steps[0]}
        type="button"
        className={`sn-token ${mark}`}
        disabled={disabled}
        aria-current={mark === "now" ? "step" : undefined}
        aria-label={`${cues.map((c) => spoken(write(c.midi)) + (fingers ? ` finger ${c.finger}` : "")).join(" and ")}, step ${step.index + 1}`}
        onClick={() => onJump(step.index)}
      >
        {cues.map((c) => (
          <span key={c.midi} className={c.hand === "LH" ? "sn-lh" : ""}>
            <Letter w={write(c.midi)} />
            {fingers ? <small aria-hidden="true" data-finger={c.finger} /> : null}
          </span>
        ))}
        {t.hold ? <span className="sn-hold" aria-hidden="true">..</span> : null}
      </button>
    );
  };
  return (
    <li className={`sn-line ${state}`}>
      {line.words.map((w) => {
        const pass = index >= 0 && w.times > 1 ? wordPass(w, index) : null;
        return (
          <span key={w.tokens[0]!.steps[0]} className="sn-word">
            {w.tokens.map(token)}
            {w.times > 1 ? <span className="sn-times">×{w.times}{pass ? <small> {pass} of {w.times}</small> : null}</span> : null}
          </span>
        );
      })}
      {line.times > 1 ? <span className="sn-times whole">×{line.times}{index >= 0 ? <small> {passOf(line, index)} of {line.times}</small> : null}</span> : null}
    </li>
  );
});

/** All 61 keys with every key's letter on it, as if written on the real keyboard. Scrolls to the note on small screens. */
const Keys = memo(function Keys({ marks, write, focus }: { marks: Map<number, KeyMark>; write: Write; focus: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const center = () => {
      const box = ref.current;
      const key = focus == null ? null : box?.querySelector<HTMLElement>(`[data-key="${focus}"]`);
      if (!box || !key || box.scrollWidth <= box.clientWidth) return;
      box.scrollTo({ left: centerScroll(key.offsetLeft, key.offsetWidth, box.clientWidth), behavior: reducedMotion() ? "auto" : "smooth" });
    };
    center();
    window.addEventListener("resize", center);
    return () => window.removeEventListener("resize", center);
  }, [focus]);
  return (
    <div className="sn-map" ref={ref} tabIndex={-1} aria-hidden="true">
      <div className="sn-keys">
        {GEOMETRY.map((g) => {
          const m = marks.get(g.midi);
          const cls = ["sn-key", g.black ? "black" : "white", m?.fill ? `fill-${m.fill.toLowerCase()}` : "", m?.auto ? "auto" : "", m?.next ? "next" : "", m?.heard ? "heard" : ""];
          return (
            <span key={g.midi} data-key={g.midi} className={cls.filter(Boolean).join(" ")} style={{ left: `${g.left}%`, width: `${g.width}%` }}>
              {m?.finger ? <b>{m.finger}</b> : null}
              <Letter w={write(g.midi)} />
            </span>
          );
        })}
        <span className="sn-middle" style={{ left: `${GEOMETRY.find((g) => g.midi === 60)!.left + 100 / 72}%` }}>▲ middle C</span>
      </div>
    </div>
  );
});

/** What to do next in the learner's own letters, or how the note just played compares. */
function Coach({ p, write, key_, first }: { p: StickyViewProps; write: Write; key_: ParsedKey; first: boolean }) {
  const { coach, mode, listen } = p;
  const show = (w: Written) => <><Letter w={w} /><span className="sr-only">{spoken(w)}</span></>;
  const target = coach.targetNotes.filter((n) => !coach.matchedNotes.includes(n));
  if (listen.on && listen.state && listen.state !== "on") {
    return (
      <p>
        {listenStateText(listen.state)}
        {listen.state === "suspended" && listen.onResume ? <button type="button" onClick={listen.onResume}>Resume</button> : null}
      </p>
    );
  }
  if (p.playStep != null || mode !== "wait") return <p>{p.judgement ?? (p.playStep != null ? "Listen and watch the keys." : "Press Start. Four clicks, then play along.")}</p>;
  if (!target.length) return <p>The app plays this one.</p>;
  if (coach.lastWrong != null) {
    const wrong = coach.lastWrong;
    return <p className="no">✗ That was {show(write(wrong))} Try {show(write(target[0]!))} {wrong < target[0]! ? "to the right →" : "← to the left"}</p>;
  }
  const step = p.program.steps[coach.stepIndex];
  const finger = step ? nowNotes(step, p.hand, mode, key_).find((n) => target.includes(n.midi)) : undefined;
  const where = target.length === 1 ? whereIs(target[0]!, spellNote(target[0]!, key_), first) : null;
  return (
    <p className={coach.feedbackKind === "good" ? "yes" : ""}>
      {coach.feedbackKind === "good" ? "✓ Good. " : ""}Play {target.map((n) => <span key={n}>{show(write(n))}</span>)}
      {where ? <small>{where}</small> : null}
      {finger ? <small>{finger.hand === "RH" ? "right" : "left"} hand, finger {finger.finger}</small> : null}
    </p>
  );
}

/** The song as a sticky note over a lettered 61-key map: the simplest way to follow a tune at a real keyboard. */
export const StickyView = memo(function StickyView(props: StickyViewProps) {
  const { program, coach, playStep, mode, hand, speed, running, listen } = props;
  const rootRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<StickyPrefs>(() => loadStickyPrefs(props.startLetters));
  const [picked, setPicked] = useState<StickyLetters | null>(() => pickedLetters());
  const prefs: StickyPrefs = { ...choices, letters: picked ?? props.startLetters };
  const [more, setMore] = useState(false);
  const choose = (patch: Partial<Omit<StickyPrefs, "letters">>) => {
    const next = { ...prefs, ...patch };
    setChoices(next);
    saveStickyPrefs(next, undefined, picked != null);
  };
  const chooseLetters = (letters: StickyLetters | null) => {
    setPicked(letters);
    saveStickyPrefs({ ...prefs, letters: letters ?? props.startLetters }, undefined, letters != null);
  };
  const key = useMemo(() => parseKey(props.keyInfo.signature), [props.keyInfo.signature]);
  const home = useMemo(() => homeFor(program.steps, prefs.letters, key, props.sa), [program, prefs.letters, key, props.sa]);
  const write = useMemo<Write>(() => (midi) => writeNote(midi, prefs.letters, key, home, props.sa), [prefs.letters, key, home, props.sa]);
  const [part, setPart] = useState<Part | null>(() => {
    const act = coach.activeActIndex;
    if (coach.range) return { ...coach.range, act: null };
    return act != null && program.acts[act] ? { start: program.acts[act].stepStart, end: program.acts[act].stepEnd, act } : null;
  });
  // Another version of the tune has its own acts, so it opens whole.
  const [shownProgram, setShownProgram] = useState(program.id);
  if (shownProgram !== program.id) {
    setShownProgram(program.id);
    setPart(null);
  }
  const lines = useMemo(() => stickyLines(program, part ?? undefined), [program, part]);
  const pages = useMemo(() => stickyPages(lines), [lines]);
  const marksUsed = useMemo(() => legend(program.steps.slice(part?.start, part?.end), lines, prefs.letters, key, home, props.sa), [program, part, lines, prefs.letters, key, home, props.sa]);

  const index = nowIndex(coach, playStep);
  const at = index ?? Math.max(0, coach.stepIndex - 1);
  const here = lineAt(lines, at);
  const page = Math.max(0, pages.findIndex((p) => p.includes(lines[here]!)));
  const step = index != null ? program.steps[index] ?? null : null;
  const heard = listen.on ? listen.heard : null;
  const focus = step ? step.cues.at(-1)?.midi ?? null : null;
  const { onJumpStep, onLoopSteps } = props;
  const busy = running || playStep != null;
  // One line on repeat; an A–B part is a range too, but it is the part, not a line inside it.
  const looped = coach.range != null && !(part?.act === null && coach.range.start === part.start && coach.range.end === part.end);
  /** Practises the whole part on the sheet again, from its start. */
  const wholePart = () => (part && part.act == null ? onLoopSteps(part) : props.onPart(part?.act ?? null));
  const pickPart = (act: number | null) => {
    const a = act == null ? undefined : program.acts[act];
    setTapped(false);
    setPart(a ? { start: a.stepStart, end: a.stepEnd, act: a.index } : null);
    props.onPart(a ? a.index : null);
  };

  // The guided lesson.
  const [teach, setTeach] = useState<TeachState | null>(null);
  const [stuck, setStuck] = useState(false);
  // The learner tapped through to the end of the tune, which the coach does not score. Any move clears it.
  const [tapped, setTapped] = useState(false);
  useEffect(() => setTapped(false), [coach.stepIndex, coach.programId]);
  const heardStart = useRef(false);
  const speedBefore = useRef<number | null>(null);
  const toLearn = useMemo(() => linesToLearn(lines, program.steps), [lines, program]);
  const lesson = teach ? toLearn[teach.at] : undefined;
  const lessonRange = teach && lesson && teach.stage !== "whole" ? teachRange(lesson) : null;
  const shownLesson = useMemo(() => (lesson ? [{ ...lesson, times: 1 }] : []), [lesson]);
  const enter = (to: TeachState | null) => {
    const next = to?.stage === "hear" && !props.canHear ? { ...to, stage: "guided" as const } : to;
    setTeach(next);
    if (next) setTapped(false);
    setStuck(false);
    heardStart.current = false;
    if (!next) {
      props.onTeaching(false);
      if (coach.range && !coach.completed) wholePart();
      return;
    }
    if (next.stage !== "whole") onLoopSteps(teachRange(toLearn[next.at]!), false);
    else if (part && part.act == null) onLoopSteps(part, false);
    else wholePart();
    if (next.stage === "hear") props.onHear();
  };
  const startTeaching = () => {
    if (mode !== "wait") props.onMode("wait");
    speedBefore.current = speed;
    if (speed > TEACH_SPEED) props.onSpeed(TEACH_SPEED);
    props.onTeaching(true);
    enter({ at: 0, stage: "hear", tries: 0 });
  };
  const finishStage = (misses: number) => {
    if (!teach) return;
    const next = nextTeach(teach, misses, lesson?.length ?? 0, toLearn.length);
    setTapped(!next && !coach.completed);
    enter(next);
  };
  // The learner's own speed comes back once the lesson, and any sound it started, has stopped.
  useEffect(() => {
    if (teach || running || speedBefore.current == null) return;
    const before = speedBefore.current;
    speedBefore.current = null;
    if (speed === TEACH_SPEED) props.onSpeed(before);
  }, [teach, running]);
  /** The ▶ button and pedals: for a piano the app cannot hear. The last note ends the stage, starts a loop over, or finishes the tune. */
  const onStepBy = (delta: -1 | 1) => {
    if (coach.completed && (teach || delta > 0)) return;
    if (delta < 0 || busy || coach.stepInAct < coach.totalInScope - 1) return props.onStepBy(delta);
    if (teach) finishStage(coach.misses);
    else if (coach.loopAct) onJumpStep(props.scope.start);
    else setTapped(true);
  };
  // Hearing the line (to its end, or skipped) hands over to the learner.
  useEffect(() => {
    if (teach?.stage !== "hear") return;
    if (running) heardStart.current = true;
    else if (heardStart.current) finishStage(0);
  }, [teach, running]);
  // A finished try gets a moment of praise, then the next stage.
  const stageDone = teach != null && teach.stage !== "hear" && coach.completed;
  useEffect(() => {
    if (!stageDone) return;
    const id = window.setTimeout(() => finishStage(coach.misses), PRAISE_MS);
    return () => window.clearTimeout(id);
  }, [stageDone]);
  useEffect(() => {
    setStuck(false);
    if (!teach || busy) return;
    const id = window.setTimeout(() => setStuck(true), STUCK_MS);
    return () => window.clearTimeout(id);
  }, [teach, busy, coach.stepIndex]);
  // Closing the sheet in the middle of a lesson, by any route, ends the lesson.
  const teachingRef = useRef<(() => void) | null>(null);
  teachingRef.current = teach ? () => {
    props.onTeaching(false);
    if (coach.range) wholePart();
    if (!running && speedBefore.current != null && speed === TEACH_SPEED) props.onSpeed(speedBefore.current);
  } : null;
  useEffect(() => () => teachingRef.current?.(), []);
  const lit = lightsOn(teach?.stage ?? null, coach.stepMisses, stuck) || playStep != null;
  const marks = useMemo(() => {
    const auto = step ? nowNotes(step, hand, mode, key).filter((n) => n.auto).map((n) => n.midi) : [];
    if (!lit) return keyMarks(null, undefined, heard, []);
    return keyMarks(step, index != null ? program.steps[index + 1] : undefined, heard, auto);
  }, [step, index, program, hand, mode, key, heard, lit]);
  const look = teach && teach.stage !== "whole" ? "line" : prefs.look;

  useStandDialog(rootRef, headingRef, mode === "wait", onStepBy);
  // When the button in use goes away (Teach me, Stop, My turn), focus moves to the main button that took its place.
  const controlsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const next = controlsRef.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? headingRef.current;
    next?.focus({ preventScroll: true });
  });
  // The note to play stays in view: the sheet scrolls only when the line changes.
  useEffect(() => {
    paperRef.current?.querySelector(".sn-line.now")?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [here, look]);
  // Opening More shrinks the desk: keep the bottom of the note in view instead of clipping it.
  useLayoutEffect(() => {
    if (!more) return;
    const desk = paperRef.current;
    if (!desk) return;
    desk.scrollTop = Math.max(0, desk.scrollHeight - desk.clientHeight);
  }, [more, here, look]);

  const shownPages = look === "song" ? pages.map((_, i) => i) : pages.length ? [page] : [];
  const drawLine = (line: StickyLine, i: number) => {
    const state = i < here || (i === here && index == null) ? "done" : i === here ? "now" : "";
    return <Line key={line.start} line={line} steps={program.steps} index={state === "now" ? at : -1} state={state} write={write} fingers={prefs.fingers} disabled={busy} onJump={onJumpStep} />;
  };
  const current = lines[here];

  return (
    <section ref={rootRef} className={`sticky look-${look} write-${prefs.letters}`} role="dialog" aria-modal="true" aria-label="Sticky notes">
      <header className="sn-top">
        <h1 ref={headingRef} tabIndex={-1}>{program.title}</h1>
        {!teach && (program.acts.length > 1 || part) ? (
          <select className="sn-part" aria-label="Part of the song" disabled={busy} value={part ? part.act ?? "loop" : ""} onChange={(e) => pickPart(e.target.value === "" ? null : Number(e.target.value))}>
            <option value="">Whole tune</option>
            {part && part.act == null ? <option value="loop" disabled>My part · steps {part.start + 1}–{part.end}</option> : null}
            {program.acts.map((a) => <option key={a.index} value={a.index}>{partLabel(program, a, write)}</option>)}
          </select>
        ) : null}
        {teach ? (
          <ol className="sn-stages" aria-label="Lesson progress">
            {teach.stage === "whole" ? <li aria-current="step">{part ? "The whole part" : "The whole tune"}</li> : (
              <>
                <li className="count">Line {teach.at + 1} of {toLearn.length}</li>
                {STAGES.map((g) => <li key={g.id} aria-current={g.id === teach.stage ? "step" : undefined}>{g.label}</li>)}
              </>
            )}
          </ol>
        ) : <div className="sn-seg" role="group" aria-label="Look">
          {LOOK_CHOICES.map((c) => (
            <button key={c.id} type="button" aria-pressed={prefs.look === c.id} onClick={() => choose({ look: c.id })}>{c.label}</button>
          ))}
        </div>}
        <button type="button" onClick={props.onClose}>Close</button>
      </header>

      {props.soundLoading != null ? <div className="sn-banner" role="status"><span>Getting the piano ready… {props.soundLoading}%</span></div>
        : props.audioLocked && props.canHear ? <div className="sn-banner" role="status"><span>Sound is off.</span><button type="button" onClick={props.onStartAudio}>Turn on sound</button></div> : null}
      {props.paused ? <div className="sn-banner" role="status"><span>Practice paused.</span><button type="button" onClick={props.onResume}>Resume practice</button></div> : null}

      <div className="sn-desk" ref={paperRef}>
        {(index == null || (tapped && !busy)) && !teach ? (
          <div className="sn-paper sn-finished">
            <strong>You played it!</strong>
            {tapped ? null : <span>{coach.accuracy}% right</span>}
            <button type="button" onClick={() => { setTapped(false); props.onRestart(); }}>Play it again</button>
          </div>
        ) : look === "line" ? (
          <ol className="sn-paper" aria-label={teach ? "The line to learn" : "This line and the next"}>
            {lessonRange ? shownLesson.map((l) => drawLine(l, lines.indexOf(lesson!))) : lines.slice(here, here + 2).map((l, n) => drawLine(l, here + n))}
          </ol>
        ) : shownPages.map((i) => (
          <div className={`sn-paper${look === "note" && pages[i]!.length <= 2 ? " few" : ""}`} key={i}>
            <ol aria-label={`Note ${i + 1} of ${pages.length}`}>{pages[i]!.map((l) => drawLine(l, lines.indexOf(l)))}</ol>
            {pages.length > 1 ? <span className="sn-count">{i + 1}/{pages.length}</span> : null}
          </div>
        ))}
      </div>
      {marksUsed.length ? <p className="sn-legend">{marksUsed.map((m) => <span key={m}>{m}</span>)}</p> : null}

      {teach ? <p className="sn-say" role="status">{teach.stage === "whole" ? "You know every line. Now play them all." : teach.stage === "guided" && (teach.tries > 0 || teach.again) ? "Once more, nice and slowly." : STAGES.find((g) => g.id === teach.stage)!.say}</p> : null}
      <div className="sn-coach" aria-live="polite">
        {(tapped && !busy) || teach?.stage === "hear" ? null : index != null ? <Coach p={props} write={write} key_={key} first={index === (lessonRange?.start ?? part?.start ?? 0)} /> : teach ? <p className="yes">✓ Well done!</p> : null}
      </div>
      <Keys marks={marks} write={write} focus={focus} />

      {teach ? (
        <div key="lesson" className="sn-controls" ref={controlsRef}>
          {teach.stage === "hear" ? (
            <button type="button" className="sn-go" onClick={() => (running ? props.onStop() : finishStage(0))}>My turn ▶</button>
          ) : (
            <>
              <button type="button" onClick={() => onStepBy(1)}>I played it ▶</button>
              {teach.stage === "whole" || !props.canHear ? null : <button type="button" onClick={() => enter({ ...teach, stage: "hear" })}>Hear it again</button>}
            </>
          )}
          {listen.available ? (
            <button type="button" className="sn-mic" aria-pressed={listen.on} onClick={props.onToggleListen}><span aria-hidden="true">🎹 </span>{listen.on ? "Listening to my piano" : "Listen to my piano"}</button>
          ) : null}
          {teach.stage !== "whole" ? (
            <button type="button" onClick={() => enter(teach.at + 1 < toLearn.length ? { at: teach.at + 1, stage: "hear", tries: 0 } : { ...teach, stage: "whole", tries: 0 })}>{teach.at + 1 < toLearn.length ? "Skip to next line" : part ? "Skip to whole part" : "Skip to whole tune"}</button>
          ) : null}
          <button type="button" onClick={() => enter(null)}>Stop teaching</button>
        </div>
      ) : (
      <div key="practice" className="sn-controls" ref={controlsRef}>
        {toLearn.length ? <button type="button" className="sn-go" disabled={busy} onClick={startTeaching} title="One line at a time: hear it, play it, then play it on your own">Teach me</button> : null}
        <button type="button" aria-label="Back one note" disabled={busy} onClick={() => onStepBy(-1)}>◀</button>
        {busy ? (
          <button type="button" className="sn-go stop" onClick={running ? props.onStop : props.onToggleRecording}>Stop ■</button>
        ) : (
          <button type="button" onClick={props.onPlay}>{mode === "timing" ? "Start ▶" : "Hear it ▶"}</button>
        )}
        <button type="button" aria-label="Forward one note" disabled={busy} onClick={() => onStepBy(1)}>▶</button>
        {listen.available ? (
          <button type="button" className="sn-mic" aria-pressed={listen.on} onClick={props.onToggleListen}><span aria-hidden="true">🎹 </span>{listen.on ? "Listening to my piano" : "Listen to my piano"}</button>
        ) : null}
        <div className="sn-seg" role="group" aria-label="Pace">
          <button type="button" aria-pressed={mode === "wait"} onClick={() => props.onMode("wait")}>My pace</button>
          <button type="button" aria-pressed={mode === "timing"} onClick={() => props.onMode("timing")}>Steady beat</button>
        </div>
        <button type="button" aria-pressed={looped} onClick={() => (looped || !current ? wholePart() : onLoopSteps({ start: current.start, end: current.end }))}>{looped ? (part ? "Whole part" : "Whole tune") : "Repeat this line"}</button>
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>
      </div>
      )}
      {more && !teach ? (
        <div className="sn-controls sn-more">
          <label>Write notes as{" "}
            <select value={picked ?? ""} onChange={(e) => chooseLetters(e.target.value === "" ? null : (e.target.value as StickyLetters))}>
              <option value="">Same as my keys</option>
              {LETTER_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={prefs.fingers} onClick={() => choose({ fingers: !prefs.fingers })}>Finger numbers</button>
          {props.versions.length > 1 ? (
            <div className="sn-seg" role="group" aria-label="Version">
              {props.versions.map((v) => <button key={v.label} type="button" aria-pressed={v.on} onClick={v.onPick}>{v.label}</button>)}
            </div>
          ) : null}
          <div className="sn-seg" role="group" aria-label="Practice speed">
            <button type="button" aria-label="Slower" disabled={speed <= MIN_SPEED} onClick={() => props.onSpeed(nudgeSpeed(speed, -1))}>−</button>
            <output aria-label="Speed">{Math.round(speed * 100)}%</output>
            <button type="button" aria-label="Faster" disabled={speed >= MAX_SPEED} onClick={() => props.onSpeed(nudgeSpeed(speed, 1))}>+</button>
          </div>
          {part?.act != null && !looped ? <button type="button" aria-pressed={props.loop} onClick={props.onToggleLoop}>Repeat this part</button> : null}
          <button type="button" aria-pressed={props.anyOctave} onClick={props.onToggleAnyOctave}>Any octave counts</button>
          {props.recording.available ? <button type="button" aria-pressed={props.recording.playing} onClick={props.onToggleRecording}>Play the recording</button> : null}
          <button type="button" onClick={props.onRestart}>Start over</button>
          <button type="button" onClick={props.onDetails}>Detailed stand view</button>
        </div>
      ) : null}
    </section>
  );
});

export default StickyView;
