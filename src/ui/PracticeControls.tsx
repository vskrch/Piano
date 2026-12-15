import { memo } from "react";
import type { HandChoice } from "../learn/coach";
import type { PracticeMode, TimingResult } from "../learn/session";
import { ListenPanel, type ListenControls } from "./ListenPanel";

interface PracticeControlsProps {
  mode: PracticeMode;
  hand: HandChoice;
  speed: number;
  loop: boolean;
  running: boolean;
  result: TimingResult | null;
  advice: string | null;
  listenLabel: string;
  onMode: (mode: PracticeMode) => void;
  onHand: (hand: HandChoice) => void;
  onSpeed: (speed: number) => void;
  onToggleLoop: () => void;
  onRestart: () => void;
  onListen: () => void;
  onStartTiming: () => void;
  /** "Play on my piano": the toggle shows when given; the panel while it is on, or to say why it stopped. */
  listen?: { on: boolean; onToggle: () => void; panel: ListenControls | null };
}

const MODES: Array<{ id: PracticeMode; label: string; hint: string }> = [
  { id: "listen", label: "1 Listen", hint: "Hear it first and watch the keys light up" },
  { id: "wait", label: "2 Wait for me", hint: "The music waits until you press the right keys" },
  { id: "timing", label: "3 Play in time", hint: "Play along at tempo; timing is scored" },
];

const HANDS: Array<{ id: HandChoice; label: string; name: string }> = [
  { id: "right", label: "Right", name: "Right hand" },
  { id: "left", label: "Left", name: "Left hand" },
  { id: "both", label: "Both", name: "Both hands" },
];

function Stars({ count }: { count: number }) {
  return (
    <span className="stars" role="img" aria-label={`${count} of 3 stars`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < count ? "star on" : "star"} aria-hidden="true">★</span>
      ))}
    </span>
  );
}

/** Yamaha-style lesson steps (Listen, Waiting, Timing), hand choice, speed and the play-along result. */
export const PracticeControls = memo(function PracticeControls(p: PracticeControlsProps) {
  const active = MODES.find((m) => m.id === p.mode)!;
  const listen = p.listen;
  return (
    <>
    <div className="practice-controls">
      {listen ? (
        <button type="button" aria-pressed={listen.on} className={`listen-toggle${listen.on ? " on" : ""}`} onClick={listen.onToggle}>
          <span aria-hidden="true">🎹 </span>Play on my piano{listen.on ? <span aria-hidden="true"> · On</span> : null}
        </button>
      ) : null}
      <div className="segmented" role="radiogroup" aria-label="Practice step">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={p.mode === m.id} title={m.hint} className={p.mode === m.id ? "on" : ""} onClick={() => p.onMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="segmented" role="radiogroup" aria-label="Hand to practise">
        {HANDS.map((h) => (
          <button key={h.id} type="button" role="radio" aria-checked={p.hand === h.id} aria-label={h.name} className={p.hand === h.id ? "on" : ""} onClick={() => p.onHand(h.id)}>
            {h.label}
          </button>
        ))}
      </div>
      <div className="segmented" role="group" aria-label="Practice speed">
        {[0.5, 0.75, 1].map((s) => (
          <button key={s} type="button" aria-pressed={p.speed === s} className={p.speed === s ? "on" : ""} onClick={() => p.onSpeed(s)}>
            {Math.round(s * 100)}%
          </button>
        ))}
      </div>
      <p className="mode-hint">{active.hint}{p.hand !== "both" ? ` · The app plays the ${p.hand === "right" ? "left" : "right"} hand.` : ""}</p>
      <div className="practice-actions">
        {p.mode === "timing" ? (
          <button type="button" className="primary" onClick={p.onStartTiming}>{p.running ? "Stop" : "Count in & play"}</button>
        ) : (
          <button type="button" className={p.running ? "on" : ""} onClick={p.onListen}>{p.running ? "Stop" : p.listenLabel}</button>
        )}
        <button type="button" aria-pressed={p.loop} className={p.loop ? "on" : ""} onClick={p.onToggleLoop}>
          {p.loop ? "Loop: On" : "Loop"}
        </button>
        <button type="button" onClick={p.onRestart}>Restart</button>
      </div>
      {p.result ? (
        <div className="result-card" role="status">
          <Stars count={p.result.stars} />
          <strong>{Math.round(p.result.score * 100)}%</strong>
          <span>{p.result.perfect} perfect · {p.result.good} good · {p.result.missed} missed{p.result.extra ? ` · ${p.result.extra} extra` : ""}</span>
          {p.advice ? <span className="advice">{p.advice}</span> : null}
        </div>
      ) : null}
    </div>
    {listen?.panel ? <ListenPanel {...listen.panel} /> : null}
    </>
  );
});

export { Stars };
