import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ARRANGEMENT_LABELS, type Arrangement } from "../learn/arrange";
import type { CoachSnapshot } from "../learn/coach";
import { REPEAT_CONFIRMED } from "../learn/flagResolve";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import type { TranscriptionResult } from "../learn/transcribe";
import { SONG_LIMIT_MB, SONG_LIMIT_SECONDS } from "../learn/songAnalysis";
import { MIDI_MIN, MIDI_MAX, noteName } from "../music/pitch";
import { parseKey, spellNote } from "../music/key";
import { extractYouTubeId } from "../learn/youtube";
import { probeYouTubeAudioHelper } from "../learn/youtubeAudio";
import { loadStudioSettings, saveStudioSettings } from "../learn/studioSettings";
import { cloudConfig, loadCloudSettings, saveCloudSettings, type CloudSettings } from "./cloudSettings";
import { NoteReview } from "./NoteReview";
import { thenLabels } from "./stepView";
import { PracticeControls } from "./PracticeControls";
import { StepCard, useCenterStep } from "./StepCard";
import { attachVideo, videoEmbedSrc } from "./videoAudio";
import "./panels.css";

type ControlsProps = Parameters<typeof PracticeControls>[0];

const MELODY_SOURCE: Record<NonNullable<TranscriptionResult["summary"]["melodySource"]>, string> = {
  voice: "Melody from the vocals",
  mix: "Melody from the lead line",
  notes: "Melody from the top notes",
  cloud: "Melody from the cloud service",
};

interface SongLabPanelProps {
  review: boolean;
  setReview: (open: boolean) => void;
  originalFile: File | null;
  originalAudio: React.RefObject<HTMLAudioElement | null>;
  onOriginalPlay: () => void;
  onOriginalStop: () => void;
  onOriginalSeek: () => void;
  onPreview: (notes: number[]) => void;
  onRevise: (program: PracticeProgram, index: number) => void;
  result: TranscriptionResult | null;
  program: PracticeProgram | null;
  arrangement: Arrangement;
  originalAvailable: boolean;
  analyzing: boolean;
  analyzeMessage: string | null;
  /** Percent done while the models run; null while loading or idle. */
  analyzeProgress: number | null;
  analyzeError: string | null;
  /** Lets the panel clear App's decode/transcription alert when the learner starts a new source. */
  onClearAnalyzeError?: () => void;
  coach: CoachSnapshot | null;
  currentStep: PracticeStep | null;
  judgement: string | null;
  /** The step the music (or the original recording) is playing; null when nothing plays. */
  playStep: number | null;
  controls: ControlsProps;
  onArrangement: (level: Arrangement) => void;
  /** `asSticky` opens the Sticky notes sheet as soon as the song is ready. */
  onUploadFile: (file: File, asSticky?: boolean) => void;
  /** Transcribes a pasted YouTube link through the local audio helper or the configured cloud service. */
  onTranscribeLink: (url: string) => void;
  onCancelAnalysis: () => void;
  onRunSample: () => void;
  onSelectAct: (actIndex: number | null) => void;
  onJumpStep: (index: number) => void;
  onStepBy: (delta: -1 | 1) => void;
  onExportMidi: () => void;
}

export const SongLabPanel = memo(function SongLabPanel({
  review,
  setReview,
  originalFile,
  originalAudio,
  onOriginalPlay,
  onOriginalStop,
  onOriginalSeek,
  onPreview,
  onRevise,
  result,
  program,
  arrangement,
  originalAvailable,
  analyzing,
  analyzeMessage,
  analyzeProgress,
  analyzeError,
  onClearAnalyzeError,
  coach,
  currentStep,
  judgement,
  playStep,
  controls,
  onArrangement,
  onUploadFile,
  onTranscribeLink,
  onCancelAnalysis,
  onRunSample,
  onSelectAct,
  onJumpStep,
  onStepBy,
  onExportMidi,
}: SongLabPanelProps) {
  const outOfRange = useMemo(() => program?.steps.some(step => step.strikes?.some(t => t.midi < MIDI_MIN || t.midi > MIDI_MAX)) ?? false, [program]);
  const [revision, setRevision] = useState(0);
  const [undo, setUndo] = useState<{ previous: PracticeProgram; next: PracticeProgram; index: number } | null>(null);
  const [cloud, setCloud] = useState<CloudSettings>(() => loadCloudSettings());
  const updateCloud = (patch: Partial<CloudSettings>) => {
    setCloud((current) => {
      const next = { ...current, ...patch };
      saveCloudSettings(next);
      return next;
    });
  };
  const [studio, setStudio] = useState(() => loadStudioSettings().enabled);
  // An analysis can turn Studio off (after a crash on this device); the switch shows what is saved when it ends.
  useEffect(() => {
    if (!analyzing) setStudio(loadStudioSettings().enabled);
  }, [analyzing, result]);
  const [ytUrl, setYtUrl] = useState("");
  const [videoId, setVideoId] = useState<string | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const clearAlerts = () => {
    setLinkError(false);
    onClearAnalyzeError?.();
  };
  const [linkHelper, setLinkHelper] = useState<boolean | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [inputsOpen, setInputsOpen] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const asSticky = useRef(false);
  const helperProbe = useRef<AbortController | null>(null);
  useEffect(() => () => helperProbe.current?.abort(), []);
  // Only ask about the local helper once a learner actually reaches for a YouTube link.
  const checkLinkHelper = () => {
    if (linkHelper !== null || helperProbe.current) return;
    const controller = new AbortController();
    helperProbe.current = controller;
    void probeYouTubeAudioHelper(controller.signal).then((ready) => {
      helperProbe.current = null;
      if (!controller.signal.aborted) setLinkHelper(ready);
    });
  };
  const cloudReady = cloudConfig(cloud) !== null;
  const linkNote = cloudReady
    ? "Transcribe from link sends this video to your cloud service."
    : linkHelper === true
      ? "Transcribe from link fetches the audio and analyses it on this device. Only transcribe videos you have the right to use."
      : linkHelper === false
        ? "Add a cloud service below that accepts links, or upload an audio copy you have permission to use. Run `npm run dev` or `npm run preview` locally to transcribe links on this device."
        : null;
  useEffect(() => {
    if (result) {
      setInputsOpen(false);
      setLinkError(false);
    }
    setUndo(null);
  }, [result]);
  useEffect(() => {
    if (analyzing) setLinkError(false);
  }, [analyzing]);
  useEffect(() => {
    const audio = originalAudio.current;
    if (!originalFile || !audio) return;
    const url = URL.createObjectURL(originalFile);
    audio.src = url;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
    };
  }, [originalFile, originalAudio]);
  // Keep long songs responsive while the coach advances through the full map.
  const range = coach?.range ?? null;
  const playing = playStep != null ? program?.steps[playStep] ?? null : null;
  const shownIndex = playing?.index ?? currentStep?.index ?? -1;
  const actIndex = coach?.activeActIndex ?? (program && program.steps.length > 120 ? (playing ?? currentStep)?.actIndex : null);
  const visibleAct = range || actIndex == null ? undefined : program?.acts[actIndex];
  const flagged = useMemo(() => program?.steps.filter(s => s.reviewReason) ?? [], [program]);
  // A "likely right" note keeps its flag (only a person clears it), so say how many of the flags are that.
  const likelyRight = useMemo(() => flagged.filter(s => s.reviewReason === REPEAT_CONFIRMED).length, [flagged]);
  const visibleSteps = !program ? [] : range ? program.steps.slice(range.start, range.end) : visibleAct ? program.steps.slice(visibleAct.stepStart, visibleAct.stepEnd) : program.steps;

  const timeline = useRef<HTMLDivElement>(null);
  useCenterStep(timeline, `${program?.id}:${shownIndex}:${visibleSteps.length}`);
  const wholePiece = coach != null && coach.activeActIndex === null && range === null;

  return (
    <section className={`studio-panel${controls.showAll === false ? " simple" : ""}`} aria-label="Song to Keys Studio">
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
            if (f && !analyzing) {
              clearAlerts();
              onUploadFile(f);
            }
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
              if (f) {
                clearAlerts();
                onUploadFile(f, asSticky.current);
              }
              asSticky.current = false;
              e.target.value = "";
            }}
          />
          <button type="button" className="primary" disabled={analyzing} onClick={() => { clearAlerts(); asSticky.current = false; fileRef.current?.click(); }}>
            Upload MP3 / Audio
          </button>
          <button type="button" disabled={analyzing} title="Turns the song into sticky notes you can follow at your keyboard" onClick={() => { clearAlerts(); asSticky.current = true; fileRef.current?.click(); }}>
            MP3 to sticky notes
          </button>
          <span className="muted-inline">MP3, M4A, WAV or a video file · up to {SONG_LIMIT_MB} MB · up to {SONG_LIMIT_SECONDS / 60} min</span>
        </div>

        {controls.showAll !== false ? null : (
          <button type="button" className="more-toggle" aria-expanded={false} onClick={() => controls.onShowAll?.(true)}>More ways to add a song</button>
        )}

        <div className={`cloud-settings${studio ? "" : " more-way"}`}>
          <label className="cloud-toggle">
            <input
              type="checkbox"
              checked={studio}
              disabled={analyzing}
              aria-describedby="studio-help"
              onChange={(e) => {
                setStudio(e.target.checked);
                saveStudioSettings({ enabled: e.target.checked });
              }}
            />
            Studio separation (most accurate)
          </label>
          <span id="studio-help" className="muted-inline">Downloads about 165 MB once, then works offline. Needs WebGPU (recent Safari, Chrome or Edge); without it the standard separator is used. Takes a few minutes per song.</span>
        </div>

        <details className={`cloud-settings${cloud.enabled ? "" : " more-way"}`}>
          <summary>Cloud transcription (optional)</summary>
          <div className="cloud-settings-body">
            <label className="cloud-toggle">
              <input
                type="checkbox"
                checked={cloud.enabled}
                disabled={analyzing}
                onChange={(e) => updateCloud({ enabled: e.target.checked })}
              />
              Use a cloud transcription service
            </label>
            <input
              type="url"
              value={cloud.endpoint}
              disabled={analyzing || !cloud.enabled}
              placeholder="https://your-transcriber.example/api"
              aria-label="Cloud transcription endpoint"
              onChange={(e) => updateCloud({ endpoint: e.target.value })}
            />
            <input
              type="password"
              value={cloud.token}
              disabled={analyzing || !cloud.enabled}
              placeholder="Access token (optional)"
              aria-label="Cloud transcription access token"
              autoComplete="off"
              onChange={(e) => updateCloud({ token: e.target.value })}
            />
            <label className="cloud-consent">
              <input
                type="checkbox"
                checked={cloud.consent}
                disabled={analyzing || !cloud.enabled}
                onChange={(e) => updateCloud({ consent: e.target.checked })}
              />
              I have the right to use this song with the service above — a recording I upload or a YouTube
              link I paste. Uploads fall back to the on-device AI if the service fails; YouTube links use
              this service, or the local audio helper when no service is enabled.
            </label>
            {cloud.enabled && !cloudConfig(cloud) ? (
              <span className="lab-error" role="alert">Enter an https endpoint (http is allowed on localhost) and confirm the upload to use the cloud service.</span>
            ) : null}
          </div>
        </details>

        <form
          className="yt-form"
          onSubmit={(e) => {
            e.preventDefault();
            clearAlerts();
            const id = extractYouTubeId(ytUrl);
            setVideoId(id);
            setShowVideo(false);
            setLinkError(!id);
            if (id) checkLinkHelper();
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
              clearAlerts();
            }}
            placeholder="YouTube link (watch along or transcribe)"
            aria-label="YouTube URL"
            disabled={analyzing}
          />
          <button type="submit" disabled={analyzing || !ytUrl.trim()}>
            Add video reference
          </button>
          <button
            type="button"
            disabled={analyzing || !ytUrl.trim()}
            onClick={() => {
              clearAlerts();
              const id = extractYouTubeId(ytUrl);
              setVideoId(id);
              setShowVideo(false);
              setLinkError(!id);
              if (id) {
                checkLinkHelper();
                onTranscribeLink(ytUrl);
              }
            }}
          >
            Transcribe from link
          </button>
          <button type="button" className="sample" disabled={analyzing} onClick={() => { clearAlerts(); onRunSample(); }}>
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
          {linkNote ? <span>{` · ${linkNote}`}</span> : null}
          {showVideo ? (
            <iframe
              className="yt-embed"
              title="YouTube reference video"
              src={videoEmbedSrc(videoId, window.location.origin)}
              ref={attachVideo}
              allow="encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
            />
          ) : null}
        </div>
      ) : null}
      {analyzeMessage ? (
        <div className="lab-info" aria-live="polite">
          {analyzeMessage}{analyzing && analyzeProgress != null ? ` · ${analyzeProgress}%` : ""}
          {analyzing && analyzeProgress != null ? (
            <div className="banner-progress" role="progressbar" aria-label="Song analysis" aria-valuemin={0} aria-valuemax={100} aria-valuenow={analyzeProgress}>
              <div className="banner-progress-fill" style={{ width: `${analyzeProgress}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}
      {analyzing ? <button type="button" onClick={onCancelAnalysis}>Cancel analysis</button> : null}
      {analyzeError ? <div className="lab-error" role="alert">{analyzeError}</div> : null}

      {result && program && coach ? (
        <>
          <div className="tone-summary" data-separation={result.summary.separation} data-pitch-model={result.summary.pitchModel}>
            <div className="tone-meta">
              <button type="button" className="song-inputs-toggle" aria-expanded={inputsOpen} onClick={() => setInputsOpen((open) => !open)}>
                {inputsOpen ? "Hide source" : "Change song"}
              </button>
              <strong>{result.program.title}</strong>
              {originalFile ? (
                <label className="original-track">
                  Original
                  <audio ref={originalAudio} controls preload="metadata" aria-label="Original recording" onPlay={onOriginalPlay} onPause={onOriginalStop} onEnded={onOriginalStop} onSeeked={onOriginalSeek} />
                </label>
              ) : null}
              <span className="pill accent">Key: {program.keySignature}</span>
              <span className="pill">{result.summary.saPitchClass == null ? "Sa uncertain · labels use key" : `Estimated Sa: ${noteName(60 + result.summary.saPitchClass).replace(/\d+$/, "")}`}</span>
              <span className="pill">Est. {result.summary.bpm} BPM</span>
              {result.summary.melodySource ? <span className="pill">{MELODY_SOURCE[result.summary.melodySource]}</span> : null}
              {Math.abs(result.summary.tuningCents ?? 0) >= 10 ? (
                <span className="pill" title="Song playback and live keys use the estimated recording tuning">
                  Song tuned {Math.abs(result.summary.tuningCents!)}¢ {result.summary.tuningCents! > 0 ? "sharp" : "flat"}
                </span>
              ) : null}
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
                    <span key={n.midi} className="pill note">{spellNote(n.midi, parseKey(program.keySignature))}</span>
                  ))}
                </span>
              ) : null}
            </div>
            {result.summary.studioNote ? <p className="muted-inline">{result.summary.studioNote}</p> : null}
            <p className="practice-plan">
              <b>Coach&apos;s plan</b>{" "}
              {result.summary.bpm > 100
                ? "Start at 50%, loop one act, then join the full song."
                : "Loop one act at 75%, then play the full song at tempo."}{" "}
              Use Wait mode for one hand, then Play in time for stars.
            </p>
            <div className="tone-meta">
              <div className="segmented" role="radiogroup" aria-label="Arrangement">
                {(Object.keys(ARRANGEMENT_LABELS) as Arrangement[]).filter(level => (level !== "expressive" || result.expressiveLead?.length) && (level !== "original" || originalAvailable)).map((level) => (
                  <button key={level} type="button" role="radio" aria-checked={arrangement === level} className={arrangement === level ? "on" : ""} disabled={analyzing} onClick={() => onArrangement(level)}>
                    {ARRANGEMENT_LABELS[level]}
                  </button>
                ))}
              </div>
              <span className="muted-inline">{program.steps.length} steps</span>
              {(arrangement === "full" || arrangement === "expressive" || arrangement === "original") && outOfRange ? (
                <span>Playback keeps original octaves. Out-of-range cues move by octaves to fit the keys.</span>
              ) : null}
              <button type="button" className="quiet" onClick={onExportMidi}>Export practice MIDI</button>
            </div>
          </div>

          {originalFile && (
            <div className="song-review">
              <div className="tone-meta">
                <span role="status">Estimated notes · {flagged.length} flagged for review{likelyRight > 0 ? ` · ${likelyRight} likely right` : ""}</span>
                {flagged.length > 0 && <button type="button" disabled={analyzing} onClick={() => {
                  const target = flagged.find(s => s.index > coach.stepIndex) ?? flagged[0]!;
                  onJumpStep(!review && currentStep?.reviewReason ? currentStep.index : target.index);
                  setReview(true);
                }}>Next flagged step</button>}
                <button type="button" disabled={analyzing} aria-expanded={review} onClick={() => {
                  if (!review) onJumpStep(currentStep?.index ?? 0);
                  setReview(!review);
                }}>{review ? "Close review" : "Review notes"}</button>
                {undo?.next === program && <button type="button" disabled={analyzing} onClick={() => {
                  setRevision(n => n + 1);
                  onRevise(undo.previous, undo.index);
                  setUndo(null);
                }}>Undo last edit</button>}
              </div>
              {review && currentStep && !controls.running && !analyzing && (
                <NoteReview key={program.id + "-" + currentStep.index + "-" + revision}
                  program={program} step={currentStep} audio={originalAudio} onPreview={onPreview} saPitchClass={result?.summary.saPitchClass ?? null}
                  onApply={(next, index) => {
                    setRevision(n => n + 1);
                    setUndo({ previous: program, next, index });
                    onRevise(next, index);
                  }} />
              )}
            </div>
          )}
          <div className="coach-bar">
            <div className="coach-main">
              <div className={`coach-feedback ${coach.feedbackKind}`} aria-live="polite">
                {playing ? (
                  <StepCard step={playing} tag="Playing" matched={[]} auto={[]} message={judgement} />
                ) : currentStep && controls.mode === "wait" ? (
                  <StepCard
                    step={currentStep}
                    tag={`Step ${currentStep.index + 1}`}
                    matched={coach.matchedNotes}
                    auto={coach.autoNotes}
                    message={coach.feedback}
                    nav={{
                      onPrev: () => onStepBy(-1),
                      onNext: () => onStepBy(1),
                      atStart: coach.stepInAct <= 0,
                      atEnd: coach.stepInAct >= coach.totalInScope - 1,
                      then: thenLabels(program.steps, currentStep.index, coach.totalInScope - coach.stepInAct - 1),
                    }}
                  />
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
              className={`act-chip ${wholePiece ? "active" : ""}`}
              aria-pressed={wholePiece}
              onClick={() => onSelectAct(null)}
            >
              <span>Full Act Map</span>
              <small>{program.steps.length} key steps</small>
            </button>
            {coach.activeActIndex != null ? (
              <button type="button" className="primary act-sticky" onClick={(e) => controls.onOpenSticky?.(e.currentTarget)}>Sticky notes for this part</button>
            ) : null}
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

          <div className="steps-timeline" aria-label="Transcribed key steps" ref={timeline}>
            {visibleSteps.map((step) => {
              const isCurrent = shownIndex === step.index;
              const isDone = step.index < shownIndex;
              return (
                <button
                  key={step.index}
                  type="button"
                  className={`step-pill ${isCurrent ? "current" : ""} ${isDone ? "done" : ""}`}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => onJumpStep(step.index)}
                >
                  <span className="step-num">{step.index + 1}</span>
                  {originalFile && step.reviewReason && <small className="review-mark">Check</small>}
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
            <li><b>1 · Add a song</b><span>Upload an MP3, M4A or WAV you have permission to use, or paste a YouTube link to transcribe its audio on this device (or with a cloud service you add below). A link also stays beside the map as a watch-along reference.</span></li>
            <li><b>2 · Read the map</b><span>On-device AI separates the vocals, follows the sung melody, finds the key, tempo, chords and phrases, then builds Easy, Medium and Full versions.</span></li>
            <li><b>3 · Practise</b><span>Pick one act, slow to 50%, use Wait mode for one hand, then Play in time for stars.</span></li>
          </ol>
        </div>
      )}
    </section>
  );
});

export default SongLabPanel;
