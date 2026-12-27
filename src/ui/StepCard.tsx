import { useEffect, type RefObject } from "react";
import type { PracticeStep } from "../learn/lessons";
import { centerScroll } from "./follow";

export interface StepNav {
  onPrev: () => void;
  onNext: () => void;
  atStart: boolean;
  atEnd: boolean;
  /** Labels of the steps coming up after this one. */
  then: string[];
}

interface StepCardProps {
  step: PracticeStep;
  tag: string;
  matched: readonly number[];
  auto: readonly number[];
  message?: string | null;
  nav?: StepNav;
}

/** The step the learner is on (or the music is playing): its label, finger cues and, in Wait mode, step buttons. */
export function StepCard({ step, tag, matched, auto, message, nav }: StepCardProps) {
  return (
    <>
      {nav ? <button type="button" className="step-nav" aria-label="Previous step" disabled={nav.atStart} onClick={nav.onPrev}>◀</button> : null}
      <span className="next-tag">{tag}</span>
      <strong>{step.label}</strong>
      <span className="cue-list">
        {step.cues.map((c) => (
          <span key={`${c.hand}-${c.midi}`} className={`cue-chip ${c.hand === "LH" ? "lh" : ""} ${matched.includes(c.midi) ? "matched" : ""} ${auto.includes(c.midi) ? "auto" : ""}`}>
            {c.note} · {c.hand} {c.finger}
          </span>
        ))}
      </span>
      {message ? <span className="feedback-msg">{message}</span> : null}
      {nav ? <button type="button" className="step-nav next" aria-label="Next step" disabled={nav.atEnd} onClick={nav.onNext}>▶</button> : null}
      {nav && nav.then.length ? <span className="then-line">Then {nav.then.join(" · ")}</span> : null}
    </>
  );
}

/** Centres the timeline's current pill whenever `key` changes, scrolling only the timeline (never the page). */
export function useCenterStep(box: RefObject<HTMLElement | null>, key: string): void {
  useEffect(() => {
    const el = box.current;
    const pill = el?.querySelector<HTMLElement>(".step-pill.current");
    if (!el || !pill) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: centerScroll(pill.offsetLeft, pill.offsetWidth, el.clientWidth), behavior: calm ? "auto" : "smooth" });
  }, [box, key]);
}
