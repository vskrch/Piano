export interface DetectedTone {
  midi: number;
  note: string;
  hz: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  velocity: number;
  confidence: number;
  /** Model attack evidence at the start (0..1), when the transcriber provides it. */
  onset?: number;
  /** "voice": the sung melody, pitch-tracked on the separated vocal; "cloud": the melody came from a
   * cloud transcription. Otherwise the note belongs to the instruments. */
  source?: "voice" | "cloud";
  /** Instrument note inferred to fill a gap in the sung lead. */
  inferredLead?: true;
  /** "studio": the voice was separated by the Studio pack, whose pitch evidence flags notes by the two fields below
   * instead of by `confidence`. Only the analysis worker sets it. */
  separation?: "studio";
  /** Voice notes: |median tracked pitch - note| in semitones, after the recording's tuning offset. */
  pitchOffset?: number;
  /** Voice notes: fraction of the note's voiced frames more than 0.5 semitone from the note. */
  offFraction?: number;
}
