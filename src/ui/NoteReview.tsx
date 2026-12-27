import { useEffect, useState } from "react";
import type { PracticeProgram, PracticeStep } from "../learn/lessons";
import { reviseStep } from "../learn/arrange";
import { noteName } from "../music/pitch";
import { AskAi } from "./AskAi";

interface Props {
  program: PracticeProgram;
  step: PracticeStep;
  audio: React.RefObject<HTMLAudioElement | null>;
  onPreview: (notes: number[]) => void;
  onApply: (program: PracticeProgram, index: number) => void;
  /** Pitch class of Sa (0 = C) when the song's tonic was estimated, shared with Ask AI. */
  saPitchClass?: number | null | undefined;
}

export function NoteReview({ program, step, audio, onPreview, onApply, saPitchClass }: Props) {
  const [pitches, setPitches] = useState<(number | null)[]>(() => step.strikes?.map(n => n.midi) ?? step.notes);
  const [error, setError] = useState("");
  const [heard, setHeard] = useState(false);
  // The suggestion waits for the recording itself: playing the piano preview is not hearing the original.
  useEffect(() => {
    const player = audio.current;
    const heardOriginal = () => setHeard(true);
    player?.addEventListener("play", heardOriginal);
    return () => player?.removeEventListener("play", heardOriginal);
  }, [audio]);
  const notes = pitches.filter(n => n !== null);
  const compare = async () => {
    const player = audio.current;
    if (!player) return;
    try {
      player.currentTime = Math.max(0, step.startMs / 1000 - 0.2);
      await player.play();
      setHeard(true);
    } catch {
      setError("Use the Original player to listen to this passage.");
    }
  };
  const apply = (next: (number | null)[]) => {
    try {
      onApply(reviseStep(program, step.index, next), step.index);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update this step.");
    }
  };
  return (
    <div className="note-review">
      <strong>Step {step.index + 1} · {(step.startMs / 1000).toFixed(2)} s</strong>
      {step.reviewReason && <span>{step.reviewReason}</span>}
      <button type="button" onClick={compare}>Hear original here</button>
      {pitches.map((pitch, i) => (
        <label key={i}>Note {i + 1}
          <select value={pitch ?? ""} onChange={event => {
            const value = event.target.value;
            setPitches(pitches.map((n, j) => j === i ? (value ? Number(value) : null) : n));
            setError("");
          }}>
            <option value="">Remove</option>
            {Array.from({ length: 88 }, (_, n) => <option key={n} value={n + 21}>{noteName(n + 21)}</option>)}
          </select>
        </label>
      ))}
      <button type="button" disabled={!notes.length} onClick={() => onPreview(notes)}>Hear piano</button>
      <button type="button" className="primary" onClick={() => apply(pitches)}>{notes.length ? "Confirm notes" : "Remove step"}</button>
      <AskAi program={program} step={step} heard={heard} canUse={pitches.length === 1} saPitchClass={saPitchClass} onUse={midi => apply([midi])} />
      <small>Wait mode pauses during review. Edits apply to this arrangement until you reload or replace the song. Export MIDI to keep them.</small>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
