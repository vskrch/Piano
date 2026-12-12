export type AudioTime = number;
export type MidiNote = number;
export type Velocity = number;

export type PartId = "main" | "dual" | "split";

export type Origin = "pointer" | "touch" | "keyboard" | "midi" | "playback" | "system";

export interface AttackToken {
  readonly id: string;
  readonly origin: Origin;
  readonly sourceId: string;
  readonly note: MidiNote;
}

export interface NoteOnEvent {
  readonly kind: "note-on";
  readonly token: AttackToken;
  readonly velocity: Velocity;
  readonly part: PartId;
  readonly inputTimeMs: number;
}

export interface NoteOffEvent {
  readonly kind: "note-off";
  readonly token: AttackToken;
  readonly inputTimeMs: number;
}

export type EngineEvent = NoteOnEvent | NoteOffEvent;

export interface SettingsSnapshot {
  readonly version: number;
  readonly transpose: number;
  readonly a4Hz: number;
  readonly master: number;
  readonly partGain: Record<PartId, number>;
  readonly partOctave: Record<PartId, number>;
  readonly splitPoint: number;
  readonly dualEnabled: boolean;
  readonly splitEnabled: boolean;
  readonly sustainPanel: boolean;
}

export type PrepState =
  | "locked"
  | "preparing"
  | "ready"
  | "interrupted"
  | "recovering"
  | "unavailable";
