import { memo, useRef, useState } from "react";
import type { CoachSnapshot } from "../learn/coach";
import type { PracticeStep } from "../learn/lessons";
import type { TranscriptionResult } from "../learn/transcribe";
import { SONG_LIMIT_MB, SONG_LIMIT_SECONDS } from "../learn/songAnalysis";
import { extractYouTubeId } from "../learn/youtube";

interface SongLabPanelProps {
  result: TranscriptionResult | null;
  analyzing: boolean;
  analyzeMessage: string | null;
  analyzeError: string | null;
  coach: CoachSnapshot | null;
  currentStep: PracticeStep | null;
  waitMode: boolean;
  demoPlaying: boolean;
  speed: number;
  onUploadFile: (file: File) => void;
  onCancelAnalysis: () => void;
  onRunSample: () => void;
  onSelectAct: (actIndex: number | null) => void;
  onToggleLoop: () => void;
  onToggleWait: () => void;
  onToggleDemo: () => void;
  onChangeSpeed: (speed: number) => void;
  onRestart: () => void;
  onJumpStep: (index: number) => void;
}

export const SongLabPanel = memo(function SongLabPanel({
  result,
  analyzing,
  analyzeMessage,
  analyzeError,
  coach,
  currentStep,
  waitMode,
  demoPlaying,
  speed,
  onUploadFile,
  onCancelAnalysis,
  onRunSample,
  onSelectAct,
  onToggleLoop,
  onToggleWait,
  onToggleDemo,
  onChangeSpeed,
  onRestart,
  onJumpStep,
}: SongLabPanelProps) {
  const [ytUrl, setYtUrl] = useState("");
  const [videoId, setVideoId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const program = result?.program;
  const visibleAct = program && coach
    ? program.acts[coach.activeActIndex ?? currentStep?.actIndex ?? program.acts.length - 1]
    : undefined;
  const visibleSteps = visibleAct ? program?.steps.slice(visibleAct.stepStart, visibleAct.stepEnd) : [];

  return (
    <section className="studio-panel" aria-label="Song to Keys Studio">
      <div className="songlab-inputs">
        <div
          className={`dropzone ${dragOver ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f && !analyzing) onUploadFile(f);
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac"
            aria-label="Upload MP3 or audio file"
            className="sr-only-input"
            disabled={analyzing}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="primary"
            disabled={analyzing}
            onClick={() => fileRef.current?.click()}
          >
            Upload MP3 / Audio
          </button>
          <span className="muted-inline">MP3, WAV, M4A or OGG · Up to {SONG_LIMIT_MB} MB · First {SONG_LIMIT_SECONDS} seconds</span>
        </div>

        <form
          className="yt-form"
          onSubmit={(e) => {
            e.preventDefault();
            const id = extractYouTubeId(ytUrl);
            setVideoId(id);
            setLinkError(!id);
          }}
        >
          <input
            type="text"
            inputMode="url"
            value={ytUrl}
            onChange={(e) => {
              setYtUrl(e.target.value);
              setVideoId(null);
              setLinkError(false);
            }}
            placeholder="YouTube reference (optional)"
            aria-label="YouTube URL"
            disabled={analyzing}
          />
          <button type="submit" disabled={analyzing || !ytUrl.trim()}>
            Add video reference
          </button>
          <button type="button" disabled={analyzing} onClick={onRunSample}>
            Try Sample Song
          </button>
        </form>
      </div>

      {linkError ? <div className="lab-error" role="alert">Enter a valid YouTube link.</div> : null}
      {videoId ? (
        <p className="lab-info">
          <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">Open video on YouTube</a>
          {" · Upload a local audio copy you have permission to use to build its practice map."}
        </p>
      ) : null}
      {analyzeMessage ? <div className="lab-info" aria-live="polite">{analyzeMessage}</div> : null}
      {analyzing ? <button type="button" onClick={onCancelAnalysis}>Cancel analysis</button> : null}
      {analyzeError ? <div className="lab-error" role="alert">{analyzeError}</div> : null}

      {result && coach ? (
        <>
          <div className="tone-summary">
            <div className="tone-meta">
              <strong>{result.program.title}</strong>
              <span className="pill accent">Key: {result.summary.keySignature}</span>
              <span className="pill">Est. {result.summary.bpm} BPM</span>
              <span className="pill">{result.summary.noteCount} tones</span>
              <span className="pill">{result.program.acts.length} Acts</span>
              {result.summary.dominantChords.length > 0 ? (
                <>
                  <span className="chip-label">Chords:</span>
                  {result.summary.dominantChords.map((c) => (
                    <span key={c} className="pill chord">{c}</span>
                  ))}
                </>
              ) : null}
              {result.summary.pitchHistogram.length > 0 ? (
                <>
                  <span className="chip-label">Top Tones:</span>
                  {result.summary.pitchHistogram.slice(0, 6).map((p) => (
                    <span key={p.midi} className="pill">
                      {p.note} ({p.count})
                    </span>
                  ))}
                </>
              ) : null}
            </div>
          </div>

          <div className="act-strip" aria-label="Song Act Map">
            <button
              type="button"
              className={`act-chip ${coach.activeActIndex === null ? "active" : ""}`}
              aria-pressed={coach.activeActIndex === null}
              onClick={() => onSelectAct(null)}
            >
              <span>Full Act Map</span>
              <small>{result.program.steps.length} key steps</small>
            </button>
            {result.program.acts.map((act) => (
              <button
                key={act.index}
                type="button"
                className={`act-chip ${coach.activeActIndex === act.index ? "active" : ""}`}
                aria-pressed={coach.activeActIndex === act.index}
                onClick={() => onSelectAct(act.index)}
              >
                <span>
                  {act.title} · <em>{act.difficulty}</em>
                </span>
                <small>{act.summary}</small>
              </button>
            ))}
          </div>

          <div className="coach-bar">
            <div className="coach-main">
              <div className={`coach-feedback ${coach.feedbackKind}`} aria-live="polite">
                {currentStep ? (
                  <>
                    <span className="next-tag">Step {currentStep.index + 1}</span>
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
            </div>

            <div className="coach-actions">
              <button type="button" className={demoPlaying ? "on" : ""} onClick={onToggleDemo}>
                {demoPlaying ? "Stop Preview" : "Play Keys"}
              </button>
              <button type="button" aria-pressed={waitMode} className={waitMode ? "on" : ""} onClick={onToggleWait}>
                {waitMode ? "Wait Mode: On" : "Wait Mode: Off"}
              </button>
              <div className="speed-group" role="group" aria-label="Song practice speed">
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
                {coach.loopAct ? "Loop Act: On" : "Loop Act"}
              </button>
              <button type="button" onClick={onRestart}>
                Restart
              </button>
            </div>
          </div>

          <div className="steps-timeline" aria-label="Transcribed key steps">
            {visibleSteps?.map((step) => {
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
        </>
      ) : (
        <div className="songlab-empty">
          Start with a clear melody or solo piano recording. On-device AI estimates notes, chords, key and tempo. Choose an act and follow the highlighted keys at your own pace.
        </div>
      )}
    </section>
  );
});
