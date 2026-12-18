export const MIDI_MIN = 36;
export const MIDI_MAX = 96;
export const A4_MIDI = 69;
export const C4_MIDI = 60;
export const DEFAULT_A4 = 440;
export const A4_MIN = 427;
export const A4_MAX = 453;

const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const SOLFEGE = ["Do", "Di", "Re", "Ri", "Mi", "Fa", "Fi", "Sol", "Si", "La", "Li", "Ti"] as const;

export class PitchRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PitchRangeError";
  }
}

export function assertMidi(note: number): void {
  if (!Number.isInteger(note)) {
    throw new PitchRangeError(`MIDI note must be integer, got ${note}`);
  }
}

export function soundingMidi(physical: number, transpose: number, octave: number): number {
  assertMidi(physical);
  if (!Number.isInteger(transpose) || transpose < -12 || transpose > 12) {
    throw new PitchRangeError(`transpose ${transpose} outside -12..12`);
  }
  if (!Number.isInteger(octave) || octave < -2 || octave > 2) {
    throw new PitchRangeError(`octave ${octave} outside -2..2`);
  }
  return physical + transpose + 12 * octave;
}

export function frequencyHz(midi: number, a4Hz = DEFAULT_A4): number {
  if (!(a4Hz >= A4_MIN && a4Hz <= A4_MAX)) {
    throw new PitchRangeError(`A4 ${a4Hz} outside ${A4_MIN}..${A4_MAX}`);
  }
  return a4Hz * 2 ** ((midi - A4_MIDI) / 12);
}

export function playbackRate(opts: {
  sounding: number;
  root: number;
  cents: number;
  a4Hz?: number;
}): number {
  const a4 = opts.a4Hz ?? DEFAULT_A4;
  return 2 ** ((opts.sounding - opts.root - opts.cents / 100) / 12) * (a4 / DEFAULT_A4);
}

export function noteName(midi: number, style: "scientific" | "flats" | "sharps" | "solfege" = "scientific"): string {
  assertMidi(midi);
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  if (style === "solfege") return SOLFEGE[pc] ?? "?";
  const names = style === "flats" ? FLAT : SHARP;
  return `${names[pc]}${oct}`;
}

/** Indian sargam degrees from Sa: lowercase are komal (flat), Ma' is tivra (sharp) Ma. */
const SARGAM = ["Sa", "re", "Re", "ga", "Ga", "Ma", "Ma'", "Pa", "dha", "Dha", "ni", "Ni"] as const;

/** Sargam name of a key with Sa on `tonicPc` (0 = C). Sa is movable, so a song in D uses D as Sa. */
export function sargamName(midi: number, tonicPc = 0): string {
  assertMidi(midi);
  return SARGAM[(((midi - tonicPc) % 12) + 12) % 12]!;
}

/** Pitch class of a key name such as "D Major", "A# Minor", "B♭ major" or "Eb"; C when it cannot be read. */
export function tonicPitchClass(keySignature: string): number {
  const m = /^\s*([A-Ga-g])\s*([#♯]|b|♭)?(?:\s+([A-Za-z]+))?\s*$/.exec(keySignature);
  if (!m) return 0;
  const mode = m[3]?.toLowerCase();
  if (mode !== undefined && mode !== "major" && mode !== "minor") return 0;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]!.toUpperCase() as "C"];
  const shift = m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? 11 : 0;
  return (base + shift) % 12;
}

export function isBlackKey(midi: number): boolean {
  const pc = ((midi % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

export function clampView(start: number, spanWhite: number): number {
  const whites: number[] = [];
  for (let n = MIDI_MIN; n <= MIDI_MAX; n++) {
    if (!isBlackKey(n)) whites.push(n);
  }
  const maxStartIdx = Math.max(0, whites.length - spanWhite);
  const idx = whites.findIndex((n) => n >= start);
  const clampedIdx = Math.min(Math.max(0, idx < 0 ? 0 : idx), maxStartIdx);
  return whites[clampedIdx] ?? MIDI_MIN;
}

export function inKeyRange(note: number): boolean {
  return Number.isInteger(note) && note >= MIDI_MIN && note <= MIDI_MAX;
}

export function clampTo61(midi: number): number {
  if (!Number.isFinite(midi)) return 60;
  let m = Math.round(midi);
  // Move by whole octaves in constant time; a malformed/Infinity pitch must never spin the UI.
  if (m < MIDI_MIN) m += Math.ceil((MIDI_MIN - m) / 12) * 12;
  else if (m > MIDI_MAX) m -= Math.ceil((m - MIDI_MAX) / 12) * 12;
  return m;
}
