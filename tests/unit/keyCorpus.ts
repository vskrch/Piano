/**
 * Labelled key corpus for key-recognition tests: well-known public-domain melodies in their conventional
 * key, as "Name:beats" tokens (beats default to 1). The melody is the tune only, as a singer or right hand plays it.
 * Modal or genuinely ambiguous tunes (Dorian, Mixolydian, Freygish) are left out on purpose.
 */
export interface CorpusTune {
  title: string;
  /** Tonic pitch class of the true key (0 = C). */
  tonic: number;
  mode: "major" | "minor";
  notes: ReadonlyArray<{ midi: number; beats: number }>;
}

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parse(score: string): CorpusTune["notes"] {
  return score.trim().split(/\s+/).map((token) => {
    const m = /^([A-G])(#|b)?(-?\d):?([\d.]*)$/.exec(token);
    if (!m) throw new Error(`Bad corpus token: ${token}`);
    const midi = 12 * (Number(m[3]) + 1) + LETTER[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
    return { midi, beats: m[4] ? Number(m[4]) : 1 };
  });
}

function tune(title: string, tonic: number, mode: "major" | "minor", score: string): CorpusTune {
  return { title, tonic, mode, notes: parse(score) };
}

export const CORPUS: readonly CorpusTune[] = [
  tune("Ode to Joy (Beethoven)", 0, "major",
    "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:1.5 D4:.5 D4:2 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4:1.5 C4:.5 C4:2"),
  tune("Twinkle, Twinkle, Little Star", 0, "major",
    "C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2 G4 G4 F4 F4 E4 E4 D4:2 G4 G4 F4 F4 E4 E4 D4:2 C4 C4 G4 G4 A4 A4 G4:2 F4 F4 E4 E4 D4 D4 C4:2"),
  tune("Frere Jacques", 0, "major",
    "C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4:2 E4 F4 G4:2 G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 C4 G3 C4:2 C4 G3 C4:2"),
  tune("Happy Birthday to You", 0, "major",
    "G4:.75 G4:.25 A4 G4 C5 B4:2 G4:.75 G4:.25 A4 G4 D5 C5:2 G4:.75 G4:.25 G5 E5 C5 B4 A4 F5:.75 F5:.25 E5 C5 D5 C5:2"),
  tune("Auld Lang Syne (in F)", 5, "major",
    "C4 F4:1.5 F4:.5 F4 A4 G4:1.5 F4:.5 G4 A4 F4:1.5 F4:.5 A4 C5 D5:3 D5 C5:1.5 A4:.5 A4 F4 G4:1.5 F4:.5 G4 A4 F4:1.5 D4:.5 D4 C4 F4:3"),
  tune("Jingle Bells (chorus)", 0, "major",
    "E4 E4 E4:2 E4 E4 E4:2 E4 G4 C4:1.5 D4:.5 E4:4 F4 F4 F4:1.5 F4:.5 F4 E4 E4 E4:.5 E4:.5 E4 D4 D4 E4 D4:2 G4:2 "
    + "E4 E4 E4:2 E4 E4 E4:2 E4 G4 C4:1.5 D4:.5 E4:4 F4 F4 F4:1.5 F4:.5 F4 E4 E4 E4:.5 E4:.5 G4 G4 F4 D4 C4:4"),
  tune("Silent Night", 0, "major",
    "G4:1.5 A4:.5 G4 E4:3 G4:1.5 A4:.5 G4 E4:3 D5:2 D5 B4:3 C5:2 C5 G4:3 A4:2 A4 C5:1.5 B4:.5 A4 G4:1.5 A4:.5 G4 E4:3 "
    + "A4:2 A4 C5:1.5 B4:.5 A4 G4:1.5 A4:.5 G4 E4:3 D5:2 D5 F5:1.5 D5:.5 B4 C5:3 E5:3 C5 G4 E4 G4:1.5 F4:.5 D4 C4:3"),
  tune("Minuet in G (Petzold)", 7, "major",
    "D5 G4:.5 A4:.5 B4:.5 C5:.5 D5 G4 G4 E5 C5:.5 D5:.5 E5:.5 F#5:.5 G5 G4 G4 C5 D5:.5 C5:.5 B4:.5 A4:.5 B4 C5:.5 B4:.5 A4:.5 G4:.5 F#4 G4:.5 A4:.5 B4:.5 G4:.5 A4:3"),
  tune("Row, Row, Row Your Boat", 0, "major",
    "C4 C4 C4:1.5 D4:.5 E4 E4:1.5 D4:.5 E4:1.5 F4:.5 G4:3 C5:.5 C5:.5 C5:.5 G4:.5 G4:.5 G4:.5 E4:.5 E4:.5 E4:.5 C4:.5 C4:.5 C4:.5 G4:1.5 F4:.5 E4:1.5 D4:.5 C4:3"),
  tune("Mary Had a Little Lamb", 0, "major",
    "E4 D4 C4 D4 E4 E4 E4:2 D4 D4 D4:2 E4 G4 G4:2 E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4 C4:4"),
  tune("London Bridge Is Falling Down", 0, "major",
    "G4:1.5 A4:.5 G4 F4 E4 F4 G4:2 D4 E4 F4:2 E4 F4 G4:2 G4:1.5 A4:.5 G4 F4 E4 F4 G4:2 D4 G4 E4 C4:2"),
  tune("Oh! Susanna", 0, "major",
    "C4:.5 D4:.5 E4 G4 G4:1.5 A4:.5 G4 E4 C4:.5 D4:.5 E4 E4 D4 C4 D4:2 C4:.5 D4:.5 E4 G4 G4:1.5 A4:.5 G4 E4 C4:.5 D4:.5 E4 E4 D4 D4 C4:2"),
  tune("Yankee Doodle", 0, "major",
    "C4 C4 D4 E4 C4 E4 D4 G3 C4 C4 D4 E4 C4:2 B3:2 C4 C4 D4 E4 F4 E4 D4 C4 B3 G3 A3 B3 C4:2 C4:2"),
  tune("Hot Cross Buns", 0, "major",
    "E4 D4 C4:2 E4 D4 C4:2 C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5 E4 D4 C4:2"),
  tune("Amazing Grace", 7, "major",
    "D4 G4:2 B4:.5 G4:.5 B4:2 A4 G4:2 E4 D4:3 D4 G4:2 B4:.5 G4:.5 B4:2 A4 D5:3 B4 D5:2 D5:.5 B4:.5 D5:2 B4 G4:3 "
    + "D4 G4:2 B4:.5 G4:.5 B4:2 A4 G4:3"),
  tune("Canon in D (Pachelbel, simplified top line)", 2, "major",
    "F#5:2 E5:2 D5:2 C#5:2 B4:2 A4:2 B4:2 C#5:2 D5:2 C#5:2 B4:2 A4:2 G4:2 F#4:2 G4:2 E4:2"),

  tune("Fur Elise (Beethoven)", 9, "minor",
    "E5:.5 D#5:.5 E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 A4:1.5 C4:.5 E4:.5 A4:.5 B4:1.5 E4:.5 G#4:.5 B4:.5 C5:1.5 E4:.5 "
    + "E5:.5 D#5:.5 E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 A4:1.5 C4:.5 E4:.5 A4:.5 B4:1.5 E4:.5 C5:.5 B4:.5 A4:2"),
  tune("Greensleeves", 9, "minor",
    "A4 C5:2 D5 E5:1.5 F5:.5 E5 D5:2 B4 G4:1.5 A4:.5 B4 C5:2 A4 A4:1.5 G#4:.5 A4 B4:2 G#4 E4:2 "
    + "A4 C5:2 D5 E5:1.5 F5:.5 E5 D5:2 B4 G4:1.5 A4:.5 B4 C5:1.5 B4:.5 A4 G#4:1.5 F#4:.5 G#4 A4:3"),
  tune("In the Hall of the Mountain King (Grieg)", 11, "minor",
    "B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4:1 F4:.5 C#4:.5 F4:1 B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4:1 B4:.5 A4:.5 F#4:.5 D4:.5 F#4:.5 A4:1"),
  tune("Rondo alla Turca (Mozart)", 9, "minor",
    "B4:.5 A4:.5 G#4:.5 A4:.5 C5:2 D5:.5 C5:.5 B4:.5 C5:.5 E5:2 F5:.5 E5:.5 D#5:.5 E5:.5 B5:.5 A5:.5 G#5:.5 A5:.5 B5:.5 A5:.5 G#5:.5 A5:.5 C6:2"),
  tune("Korobeiniki (Russian folk song)", 9, "minor",
    "E5 B4:.5 C5:.5 D5 C5:.5 B4:.5 A4 A4:.5 C5:.5 E5 D5:.5 C5:.5 B4:1.5 C5:.5 D5 E5 C5 A4 A4:2"),
];
