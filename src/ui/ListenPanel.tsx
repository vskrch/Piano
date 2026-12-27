import { useEffect, useState, type RefObject } from "react";
import type { CoachSnapshot } from "../learn/coach";
import type { Tuning } from "../listen/detector";
import type { ListenState } from "./listenSession";
import { noteName } from "../music/pitch";
import "./listen.css";

/** Everything "Play on my piano" needs from the app; passed through the practice controls. */
export interface ListenControls {
  on: boolean;
  state: ListenState;
  /** False in step 1 (Listen) and song review, where the mic only shows what it hears. */
  judging: boolean;
  /** True when a Wait-for-me step is waiting for the learner. */
  waitStep: boolean;
  heard: number[] | null;
  verdict: string | null;
  coach: CoachSnapshot;
  tuning: Tuning;
  /** The level meter; the app sets its `--level` (0..1) every frame without re-rendering. */
  meterRef: RefObject<HTMLSpanElement | null>;
  /** Resumes interrupted audio; runs in the tap. */
  onResume: () => void;
  onHear: () => void;
  onShow: () => void;
  onSkip: () => void;
  onRecheck: () => void;
  onCheckKeyboard: (done: (result: Tuning & { heard: number }) => void) => void;
  onCancelCheck: () => void;
  onUseTuning: (t: Tuning) => void;
}

const STATE_TEXT: Record<Exclude<ListenState, "on" | "suspended">, string> = {
  off: "Microphone off",
  asking: "Asking for the microphone…",
  denied: "Microphone blocked. On iPad: Settings › Apps › Safari › Microphone → Allow, then reload.",
  unsupported: "This browser can't use the microphone.",
  error: "Couldn't start the microphone.",
  muted: "Paused — microphone interrupted",
  ended: "Microphone stopped. Tap Play on my piano to start again.",
  failed: "Couldn't keep listening. Tap Play on my piano to try again.",
};

/** Plain-language status for the microphone; shared by the panel and the Stand view. */
export function listenStateText(state: ListenState): string {
  if (state === "on") return "Listening";
  if (state === "suspended") return "Paused — tap to resume";
  return STATE_TEXT[state];
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "±0");
const offsetText = (t: Tuning) => `${signed(t.transpose)} semitones ${signed(Math.round(t.cents))} cents`;
const tuningText = (t: Tuning) => (t.transpose === 0 && Math.round(t.cents) === 0 ? "standard" : offsetText(t));
const trickySteps = (n: number) => `${n} tricky step${n === 1 ? "" : "s"}`;

/** Status, what the mic heard, the verdict and help for "Play on my piano". Shown while it is on, or to say why it stopped. */
export function ListenPanel(p: ListenControls & { anyOctave: boolean; onAnyOctave: (on: boolean) => void }) {
  const [cal, setCal] = useState<"idle" | "waiting" | (Tuning & { heard: number })>("idle");
  // A stop ("ended", "failed") drops the pending capture, so the check starts over next time.
  useEffect(() => {
    if (!p.on) setCal("idle");
  }, [p.on]);
  const c = p.coach;
  const live = p.state === "on";
  const rc = c.recheck;
  const canRecheck = c.reviewCount > 0 && c.completed && !c.loopAct && (rc === null || rc.done);
  const checkKeyboard = () => {
    setCal("waiting");
    p.onCheckKeyboard((result) => setCal(result));
  };

  const status = (
    <p className="listen-row">
      {live ? <span className="listen-dot" aria-hidden="true" /> : null}
      <span aria-live="polite">
        {p.state === "suspended" ? (
          <button type="button" onClick={p.onResume}>Paused — tap to resume</button>
        ) : (
          <strong>{p.state === "on" ? "Listening" : STATE_TEXT[p.state]}</strong>
        )}
      </span>
      {live ? <span className="listen-meter" aria-hidden="true" ref={p.meterRef} /> : null}
      <span className="listen-note">Sound stays on this device.</span>
    </p>
  );
  if (!p.on) {
    return (
      <section className="listen-panel" aria-label="Play on my piano">
        {status}
      </section>
    );
  }

  return (
    <section className="listen-panel" aria-label="Play on my piano">
      {status}
      <label className="listen-note listen-octave">
        <input type="checkbox" checked={p.anyOctave} onChange={(e) => p.onAnyOctave(e.target.checked)} /> Any octave counts
      </label>
      {!p.judging ? <p className="listen-note">Listening works in step 2 · Wait for me and step 3 · Play in time.</p> : null}
      <p className="listen-heard" aria-live="polite">{p.heard ? `Heard: ${p.heard.map((n) => noteName(n)).join(" ")}` : ""}</p>
      {p.verdict ? <p className="listen-verdict">{p.verdict}</p> : null}
      {c.hint ? <p className="listen-hint">{c.hint}</p> : null}
      {p.waitStep && c.targetNotes.length > 0 ? (
        <p className="listen-row">
          <button type="button" onClick={p.onHear}>Hear it</button>
          <button type="button" onClick={p.onShow}>Show me</button>
          {c.canSkip ? <button type="button" onClick={p.onSkip}>Skip for now</button> : null}
        </p>
      ) : null}
      {rc && !rc.done ? <p>Recheck {rc.position + 1} of {rc.total}</p> : null}
      {c.completed && rc === null ? <p>{c.firstTry} of {c.totalInScope} right first time · {c.reviewCount} to recheck</p> : null}
      {rc?.done ? <p>Recheck done · {rc.fixed} of {rc.total} right first time{c.reviewCount === 0 ? " · All fixed!" : ""}</p> : null}
      {canRecheck ? (
        <button type="button" className="primary" onClick={p.onRecheck}>
          {rc ? `Recheck again (${c.reviewCount})` : `Recheck ${trickySteps(c.reviewCount)}`}
        </button>
      ) : null}
      {live ? (
        <p className="listen-row">
          {cal === "idle" ? (
            <>
              <span className="listen-note">Tuning: {tuningText(p.tuning)}</span>
              <button type="button" onClick={checkKeyboard}>Check my keyboard</button>
            </>
          ) : cal === "waiting" ? (
            <>
              <span>Play middle C once…</span>
              <button
                type="button"
                onClick={() => {
                  p.onCancelCheck();
                  setCal("idle");
                }}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <span>Your keyboard sounds {offsetText(cal)}</span>
              <button
                type="button"
                onClick={() => {
                  p.onUseTuning({ transpose: cal.transpose, cents: cal.cents });
                  setCal("idle");
                }}
              >
                Use this
              </button>
              <button type="button" onClick={checkKeyboard}>Try again</button>
            </>
          )}
        </p>
      ) : null}
    </section>
  );
}
