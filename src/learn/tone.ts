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
}
