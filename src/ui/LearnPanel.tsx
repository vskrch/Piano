import { memo } from "react";
import type { CoachSnapshot } from "../learn/coach";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";

interface LearnPanelProps {
  lessons: PracticeProgram[];
  activeLesson: PracticeProgram;
  completedIds: Set<string>;
  coach: CoachSnapshot;
  currentStep: PracticeStep | null;
  waitMode: boolean;
  demoPlaying: boolean;
  speed: number;
  onSelectLesson: (id: string) => void;
  onSelectAct: (actIndex: number | null) => void;
  onToggleLoop: () => void;
  onToggleWait: () => void;
  onToggleDemo: () => void;
  onChangeSpeed: (speed: number) => void;
  onRestart: () => void;
  onJumpStep: (index: number) => void;
}

export const LearnPanel = memo(function LearnPanel({
  lessons,
  activeLesson,
  completedIds,
  coach,
  currentStep,
  waitMode,
  demoPlaying,
  speed,
  onSelectLesson,
  onSelectAct,
  onToggleLoop,
  onToggleWait,
  onToggleDemo,
  onChangeSpeed,
  onRestart,
  onJumpStep,
}: LearnPanelProps) {
  const pct = coach.totalInScope > 0 ? Math.round((coach.stepInAct / coach.totalInScope) * 100) : 0;
  const nextLesson = lessons[lessons.findIndex((lesson) => lesson.id === activeLesson.id) + 1];

  return (
    <section className="studio-panel" aria-label="Piano Learning Studio">
      <div className="lesson-strip" role="group" aria-label="Beginner lessons">
        {lessons.map((lesson, idx) => {
          const active = lesson.id === activeLesson.id;
          const done = completedIds.has(lesson.id);
          return (
            <button
              key={lesson.id}
              type="button"
              aria-pressed={active}
              className={`lesson-card ${active ? "active" : ""} ${done ? "done" : ""}`}
              onClick={() => onSelectLesson(lesson.id)}
            >
              <span className="lesson-badge">
                {done ? "Done" : `Step ${idx + 1}`} · {lesson.level}
              </span>
              <strong>{lesson.title.replace(/^Step \d+ · /, "")}</strong>
              <span className="lesson-sub">{lesson.subtitle}</span>
            </button>
          );
        })}
      </div>

      <div className="coach-bar">
        <div className="coach-main">
          <div className="coach-header">
            <strong>{activeLesson.title}</strong>
            <span className="pill">{activeLesson.keySignature}</span>
            <span className="pill">{Math.round(activeLesson.bpm * speed)} BPM</span>
            {coach.hits + coach.misses > 0 ? <span className="pill accent">Accuracy {coach.accuracy}%</span> : null}
            <span className="pill">Streak {coach.streak}</span>
          </div>
          <p className="coach-tip">{activeLesson.handTip}</p>
          <div className={`coach-feedback ${coach.feedbackKind}`} aria-live="polite">
            {currentStep ? (
              <>
                <span className="next-tag">Next Key</span>
                <strong>{currentStep.label}</strong>
                <span className="cue-list">
                  {currentStep.cues.map((c) => (
                    <span
                      key={`${c.hand}-${c.midi}`}
                      className={`cue-chip ${coach.matchedNotes.includes(c.midi) ? "matched" : ""}`}
                    >
                      {c.note} · {c.hand} {c.finger}
                    </span>
                  ))}
                </span>
                <span className="feedback-msg">{coach.feedback}</span>
              </>
            ) : (
              <strong>{coach.feedback}</strong>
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
          <button type="button" className={demoPlaying ? "on" : ""} onClick={onToggleDemo}>
            {demoPlaying ? "Stop Demo" : "Hear Demo"}
          </button>
          <button type="button" aria-pressed={waitMode} className={waitMode ? "on" : ""} onClick={onToggleWait}>
            {waitMode ? "Wait Mode: On" : "Wait Mode: Off"}
          </button>
          <div className="speed-group" role="group" aria-label="Practice speed">
            {[0.5, 0.75, 1].map((s) => (
              <button
                key={s}
                type="button"
                className={speed === s ? "on" : ""}
                onClick={() => onChangeSpeed(s)}
              >
                {Math.round(s * 100)}%
              </button>
            ))}
          </div>
          <button type="button" aria-pressed={coach.loopAct} className={coach.loopAct ? "on" : ""} onClick={onToggleLoop}>
            {coach.loopAct ? "Loop: On" : "Loop"}
          </button>
          <button type="button" onClick={onRestart}>
            Restart
          </button>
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
