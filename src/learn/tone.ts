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
}
