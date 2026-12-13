import { memo, useState } from "react";
import type { CoachSnapshot } from "../learn/coach";
import type { CourseUnit } from "../learn/course";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import type { ProgressMap } from "../learn/session";
import { PracticeControls, Stars } from "./PracticeControls";
import "./panels.css";

type ControlsProps = Parameters<typeof PracticeControls>[0];

interface LearnPanelProps {
  units: CourseUnit[];
  activeLesson: PracticeProgram;
  progress: ProgressMap;
  coach: CoachSnapshot;
  currentStep: PracticeStep | null;
  judgement: string | null;
  controls: ControlsProps;
  onSelectLesson: (id: string) => void;
  onSelectAct: (actIndex: number | null) => void;
  onJumpStep: (index: number) => void;
}

export const LearnPanel = memo(function LearnPanel({
  units,
  activeLesson,
  progress,
  coach,
  currentStep,
  judgement,
  controls,
  onSelectLesson,
  onSelectAct,
  onJumpStep,
}: LearnPanelProps) {
  const lessons = units.flatMap((u) => u.lessons);
  const pct = coach.totalInScope > 0 ? Math.round((coach.stepInAct / coach.totalInScope) * 100) : 0;
  const nextLesson = lessons[lessons.findIndex((lesson) => lesson.id === activeLesson.id) + 1];
  const unit = units.find((u) => u.lessons.some((l) => l.id === activeLesson.id));
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <section className="studio-panel" aria-label="Piano Learning Studio">
      <button
        type="button"
        className="lesson-picker-toggle"
        aria-expanded={pickerOpen}
        onClick={() => setPickerOpen((open) => !open)}
      >
        {pickerOpen ? "Hide lessons" : "Lessons"}
      </button>
      <div className={`lesson-strip${pickerOpen ? " open" : ""}`} role="group" aria-label="Lessons">
        {units.map((u) => (
          <div key={u.id} className="unit">
            <span className="unit-title">{u.title}</span>
            <div className="unit-lessons">
              {u.lessons.map((lesson) => {
                const idx = lessons.indexOf(lesson);
                const active = lesson.id === activeLesson.id;
                const stars = progress[lesson.id]?.stars ?? 0;
                return (
                  <button
                    key={lesson.id}
                    type="button"
                    aria-pressed={active}
                    className={`lesson-card ${active ? "active" : ""} ${stars ? "done" : ""}`}
                    onClick={() => {
                      onSelectLesson(lesson.id);
                      setPickerOpen(false);
                    }}
                  >
                    <span className="lesson-badge">
                      {`Step ${idx + 1}`} · {lesson.level}
                      {stars ? <Stars count={stars} /> : null}
                    </span>
                    <strong>{lesson.title.replace(/^Step \d+ · /, "")}</strong>
                    <span className="lesson-sub">{lesson.subtitle}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="coach-bar">
        <div className="coach-main">
          <div className="coach-header">
            <strong>{activeLesson.title}</strong>
            {unit ? <span className="pill">{unit.title}</span> : null}
            <span className="pill">{activeLesson.keySignature}</span>
            <span className="pill">{Math.round(activeLesson.bpm * controls.speed)} BPM</span>
            {coach.hits + coach.misses > 0 ? <span className="pill accent">Accuracy {coach.accuracy}%</span> : null}
            <span className="pill">Streak {coach.streak}</span>
          </div>
          <p className="coach-tip">{activeLesson.handTip}{activeLesson.credit ? ` Melody: ${activeLesson.credit}.` : ""}</p>
          <div className={`coach-feedback ${coach.feedbackKind}`} aria-live="polite">
            {currentStep && controls.mode === "wait" ? (
              <>
                <span className="next-tag">Next Key</span>
                <strong>{currentStep.label}</strong>
                <span className="cue-list">
                  {currentStep.cues.map((c) => (
                    <span key={`${c.hand}-${c.midi}`} className={`cue-chip ${c.hand === "LH" ? "lh" : ""} ${coach.matchedNotes.includes(c.midi) ? "matched" : ""} ${coach.autoNotes.includes(c.midi) ? "auto" : ""}`}>
                      {c.note} · {c.hand} {c.finger}
                    </span>
                  ))}
                </span>
                <span className="feedback-msg">{coach.feedback}</span>
              </>
            ) : controls.mode === "wait" ? (
              <strong>{coach.feedback}</strong>
            ) : (
              <span className="feedback-msg">{judgement ?? (controls.mode === "listen" ? "Press Listen and watch the falling notes land on the keys." : "Press Count in & play. Four clicks, then play each note as it reaches the keys.")}</span>
            )}
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label="Lesson progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={coach.completed ? 100 : pct}
          >
            <div className="progress-fill" style={{ width: `${coach.completed ? 100 : pct}%` }} />
          </div>
        </div>
        <div className="coach-actions">
          {coach.completed && coach.activeActIndex === null && nextLesson ? (
            <button type="button" className="primary" onClick={() => onSelectLesson(nextLesson.id)}>Next lesson</button>
          ) : null}
          <PracticeControls {...controls} />
        </div>
      </div>

      <div className="act-strip" aria-label="Lesson acts">
        <button
          type="button"
          className={`act-chip ${coach.activeActIndex === null ? "active" : ""}`}
          aria-pressed={coach.activeActIndex === null}
          onClick={() => onSelectAct(null)}
        >
          All Acts ({activeLesson.steps.length} steps)
        </button>
        {activeLesson.acts.map((act) => (
          <button
            key={act.index}
            type="button"
            className={`act-chip ${coach.activeActIndex === act.index ? "active" : ""}`}
            aria-pressed={coach.activeActIndex === act.index}
            onClick={() => onSelectAct(act.index)}
          >
            <span>{act.title}</span>
            <small>{act.summary}</small>
          </button>
        ))}
      </div>

      <div className="steps-timeline" aria-label="Key steps">
        {activeLesson.steps.map((step) => {
          const isCurrent = currentStep?.index === step.index;
          const isDone = step.index < coach.stepIndex;
          return (
            <button
              key={step.index}
              type="button"
              className={`step-pill ${isCurrent ? "current" : ""} ${isDone ? "done" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
              onClick={() => onJumpStep(step.index)}
            >
              <span className="step-num">{step.index + 1}</span>
              <strong>{step.label}</strong>
              <small>{step.cues.map((c) => `${c.hand}${c.finger}`).join(" ")}</small>
            </button>
          );
        })}
      </div>
    </section>
  );
});

export default LearnPanel;
