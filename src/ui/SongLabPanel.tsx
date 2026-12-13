import { memo, useEffect, useRef, useState } from "react";
import { ARRANGEMENT_LABELS, type Arrangement } from "../learn/arrange";
import type { CoachSnapshot } from "../learn/coach";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import type { TranscriptionResult } from "../learn/transcribe";
import { SONG_LIMIT_MB, SONG_LIMIT_SECONDS } from "../learn/songAnalysis";
import { extractYouTubeId } from "../learn/youtube";
import { PracticeControls } from "./PracticeControls";
import "./panels.css";

type ControlsProps = Parameters<typeof PracticeControls>[0];

interface SongLabPanelProps {
  result: TranscriptionResult | null;
  program: PracticeProgram | null;
  arrangement: Arrangement;
  analyzing: boolean;
  analyzeMessage: string | null;
  analyzeError: string | null;
  coach: CoachSnapshot | null;
  currentStep: PracticeStep | null;
  judgement: string | null;
  controls: ControlsProps;
  onArrangement: (level: Arrangement) => void;
  onUploadFile: (file: File) => void;
  onCancelAnalysis: () => void;
  onRunSample: () => void;
  onSelectAct: (actIndex: number | null) => void;
  onJumpStep: (index: number) => void;
  onExportMidi: () => void;
}

export const SongLabPanel = memo(function SongLabPanel({
  result,
  program,
  arrangement,
  analyzing,
  analyzeMessage,
  analyzeError,
  coach,
  currentStep,
  judgement,
  controls,
  onArrangement,
  onUploadFile,
  onCancelAnalysis,
  onRunSample,
  onSelectAct,
  onJumpStep,
  onExportMidi,
}: SongLabPanelProps) {
  const [ytUrl, setYtUrl] = useState("");
  const [videoId, setVideoId] = useState<string | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [inputsOpen, setInputsOpen] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (result) setInputsOpen(false);
  }, [result]);
  const visibleAct = program && coach
    ? program.acts[coach.activeActIndex ?? currentStep?.actIndex ?? program.acts.length - 1]
    : undefined;
  const visibleSteps = visibleAct && program ? program.steps.slice(visibleAct.stepStart, visibleAct.stepEnd) : [];

  return (
    <section className="studio-panel" aria-label="Song to Keys Studio">
      <div className={`songlab-inputs${result && !inputsOpen ? " collapsed" : ""}`}>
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
            accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov"
            aria-label="Upload MP3 or audio file"
            className="sr-only-input"
            disabled={analyzing}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f);
              e.target.value = "";
            }}
          />
          <button type="button" className="primary" disabled={analyzing} onClick={() => fileRef.current?.click()}>
            Upload MP3 / Audio
          </button>
          <span className="muted-inline">MP3, M4A, WAV or a video file · up to {SONG_LIMIT_MB} MB · first {SONG_LIMIT_SECONDS} s</span>
        </div>

        <form
          className="yt-form"
          onSubmit={(e) => {
            e.preventDefault();
            const id = extractYouTubeId(ytUrl);
            setVideoId(id);
            setShowVideo(false);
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
              setShowVideo(false);
              setLinkError(false);
            }}
            placeholder="YouTube link (to watch along)"
            aria-label="YouTube URL"
            disabled={analyzing}
          />
          <button type="submit" disabled={analyzing || !ytUrl.trim()}>
            Add video reference
          </button>
          <button type="button" disabled={analyzing} onClick={onRunSample}>
            Try Sample Song
          </button>
          {result ? (
            <button type="button" className="phone-export" onClick={onExportMidi}>Export practice MIDI</button>
          ) : null}
        </form>
      </div>

      {linkError ? <div className="lab-error" role="alert">Enter a valid YouTube link.</div> : null}
      {videoId ? (
        <div className="lab-info">
          <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">Open video on YouTube</a>
          {" · "}
          <button type="button" className="link-button" onClick={() => setShowVideo((v) => !v)}>{showVideo ? "Hide player" : "Watch here"}</button>
          {" · YouTube does not allow apps to take a video's audio, so upload an audio copy you have permission to use to build its keys."}
          {showVideo ? (
            <iframe
              className="yt-embed"
              title="YouTube reference video"
              src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0`}
              allow="encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
            />
          ) : null}
        </div>
      ) : null}
      {analyzeMessage ? <div className="lab-info" aria-live="polite">{analyzeMessage}</div> : null}
      {analyzing ? <button type="button" onClick={onCancelAnalysis}>Cancel analysis</button> : null}
      {analyzeError ? <div className="lab-error" role="alert">{analyzeError}</div> : null}

      {result && program && coach ? (
        <>
          <div className="tone-summary">
            <div className="tone-meta">
              <button type="button" className="song-inputs-toggle" aria-expanded={inputsOpen} onClick={() => setInputsOpen((open) => !open)}>
                {inputsOpen ? "Hide source" : "Change song"}
              </button>
              <strong>{result.program.title}</strong>
              <span className="pill accent">Key: {result.summary.keySignature}</span>
              <span className="pill">Est. {result.summary.bpm} BPM</span>
              <span className="pill">{result.summary.noteCount} tones</span>
              <span className="pill">{program.acts.length} Acts</span>
              {result.summary.dominantChords.length > 0 ? (
                <>
                  <span className="chip-label">Chords:</span>
                  {result.summary.dominantChords.map((c) => (
                    <span key={c} className="pill chord">{c}</span>
                  ))}
                </>
              ) : null}
              {result.summary.pitchHistogram.length > 0 ? (
                <span className="notes-group">
                  <span className="chip-label">Notes:</span>
                  {result.summary.pitchHistogram.slice(0, 8).map((n) => (
                    <span key={n.midi} className="pill note">{n.note}</span>
                  ))}
                </span>
              ) : null}
            </div>
            <p className="practice-plan">
              <b>Coach&apos;s plan</b>{" "}
              {result.summary.bpm > 100
                ? "Start at 50%, loop one act, then join the full song."
                : "Loop one act at 75%, then play the full song at tempo."}{" "}
              Use Wait mode for one hand, then Play in time for stars.
            </p>
            <div className="tone-meta">
              <div className="segmented" role="radiogroup" aria-label="Arrangement">
                {(Object.keys(ARRANGEMENT_LABELS) as Arrangement[]).map((level) => (
                  <button key={level} type="button" role="radio" aria-checked={arrangement === level} className={arrangement === level ? "on" : ""} onClick={() => onArrangement(level)}>
                    {ARRANGEMENT_LABELS[level]}
                  </button>
                ))}
              </div>
              <span className="muted-inline">{program.steps.length} steps</span>
              <button type="button" className="quiet" onClick={onExportMidi}>Export practice MIDI</button>
            </div>
          </div>

          <div className="coach-bar">
            <div className="coach-main">
              <div className={`coach-feedback ${coach.feedbackKind}`} aria-live="polite">
                {currentStep && controls.mode === "wait" ? (
                  <>
                    <span className="next-tag">Step {currentStep.index + 1}</span>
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
                  <span className="feedback-msg">{judgement ?? "Watch the falling notes land on the keys."}</span>
                )}
              </div>
            </div>
            <div className="coach-actions">
              <PracticeControls {...controls} />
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
              <small>{program.steps.length} key steps</small>
            </button>
            {program.acts.map((act) => (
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

          <div className="steps-timeline" aria-label="Transcribed key steps">
            {visibleSteps.map((step) => {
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
          <strong>Turn any song into your next lesson</strong>
          <ol>
            <li><b>1 · Add a song</b><span>Upload an MP3, M4A or WAV you have permission to use. A YouTube link stays beside the practice map as a watch-along reference.</span></li>
            <li><b>2 · Read the map</b><span>On-device AI finds the melody, key, tempo, chords and phrases, then builds Easy, Medium and Full versions.</span></li>
            <li><b>3 · Practise</b><span>Pick one act, slow to 50%, use Wait mode for one hand, then Play in time for stars.</span></li>
          </ol>
        </div>
      )}
    </section>
  );
});

export default SongLabPanel;
