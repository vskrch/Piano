import { noteName } from "../music/pitch";

export type Hand = "RH" | "LH";

export interface FingerCue {
  midi: number;
  note: string;
  finger: 1 | 2 | 3 | 4 | 5;
  hand: Hand;
}

export interface PracticeStep {
  index: number;
  actIndex: number;
  notes: number[];
  cues: FingerCue[];
  label: string;
  chord?: string;
  startMs: number;
  durationMs: number;
  velocity: number;
  reviewReason?: string;
  strikes?: { midi: number; startMs: number; durationMs: number; velocity: number }[];
  tip?: string;
}

export interface PracticeAct {
  index: number;
  title: string;
  summary: string;
  startMs: number;
  endMs: number;
  stepStart: number;
  stepEnd: number;
  chords: string[];
  difficulty: "Easy" | "Moderate" | "Challenging";
}

export interface PracticeProgram {
  id: string;
  title: string;
  subtitle: string;
  source: "lesson" | "audio" | "youtube";
  level: "Beginner" | "Intermediate" | "Custom";
  bpm: number;
  keySignature: string;
  suggestedStartMidi: number;
  handTip: string;
  acts: PracticeAct[];
  steps: PracticeStep[];
  /** What the lesson teaches, for the course map. */
  skills?: string[];
  /** Source of a song melody (all lesson songs are public domain). */
  credit?: string;
}

export interface RawStep {
  notes: Array<{ midi: number; finger: 1 | 2 | 3 | 4 | 5; hand: Hand }>;
  beats: number;
  chord?: string;
  tip?: string;
  velocity?: number;
}

export interface RawAct {
  title: string;
  summary: string;
  chords: string[];
  difficulty: "Easy" | "Moderate" | "Challenging";
  steps: RawStep[];
}

export function buildLesson(def: {
  id: string;
  title: string;
  subtitle: string;
  level: "Beginner" | "Intermediate";
  bpm: number;
  keySignature: string;
  suggestedStartMidi: number;
  handTip: string;
  acts: RawAct[];
  skills?: string[];
  credit?: string;
}): PracticeProgram {
  const beatMs = 60_000 / def.bpm;
  const steps: PracticeStep[] = [];
  const acts: PracticeAct[] = [];
  let t = 0;

  for (let a = 0; a < def.acts.length; a++) {
    const rawAct = def.acts[a]!;
    const stepStart = steps.length;
    const actStartMs = t;

    for (const rs of rawAct.steps) {
      const dur = Math.round(rs.beats * beatMs);
      const sorted = [...rs.notes].sort((x, y) => x.midi - y.midi);
      const cues: FingerCue[] = sorted.map((n) => ({
        midi: n.midi,
        note: noteName(n.midi),
        finger: n.finger,
        hand: n.hand,
      }));
      const notes = cues.map((c) => c.midi);
      const label = rs.chord ?? cues.map((c) => c.note).join(" + ");
      const step: PracticeStep = {
        index: steps.length,
        actIndex: a,
        notes,
        cues,
        label,
        startMs: Math.round(t),
        durationMs: dur,
        velocity: rs.velocity ?? 86,
      };
      if (rs.chord) step.chord = rs.chord;
      if (rs.tip) step.tip = rs.tip;
      steps.push(step);
      t += dur;
    }

    acts.push({
      index: a,
      title: rawAct.title,
      summary: rawAct.summary,
      startMs: Math.round(actStartMs),
      endMs: Math.round(t),
      stepStart,
      stepEnd: steps.length,
      chords: rawAct.chords,
      difficulty: rawAct.difficulty,
    });
  }

  return {
    id: def.id,
    title: def.title,
    subtitle: def.subtitle,
    source: "lesson",
    level: def.level,
    bpm: def.bpm,
    keySignature: def.keySignature,
    suggestedStartMidi: def.suggestedStartMidi,
    handTip: def.handTip,
    acts,
    steps,
    ...(def.skills ? { skills: def.skills } : {}),
    ...(def.credit ? { credit: def.credit } : {}),
  };
}

const n = (midi: number, finger: 1 | 2 | 3 | 4 | 5, hand: Hand = "RH") => ({ midi, finger, hand });

export const BEGINNER_LESSONS: PracticeProgram[] = [
  buildLesson({
    id: "step-1-middle-c",
    title: "Step 1 · Meet Middle C",
    subtitle: "Find your home note & play your first 5 keys",
    level: "Beginner",
    bpm: 76,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Look for a pair of 2 black keys in the middle. C4 sits just to the left. Rest your right thumb (1) on C4.",
    acts: [
      {
        title: "Act 1 · Home Position (C–D–E–F–G)",
        summary: "Place right-hand fingers 1–2–3–4–5 on C4 through G4",
        chords: ["C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(60, 1)], beats: 1.5, tip: "Press Middle C (C4) gently with your right thumb (finger 1)." },
          { notes: [n(60, 1)], beats: 1.5, tip: "One more time on C4 — hear the warm grand tone ring." },
          { notes: [n(62, 2)], beats: 1.5, tip: "Step right to D4 with your index finger (2)." },
          { notes: [n(64, 3)], beats: 1.5, tip: "Step to E4 with your middle finger (3)." },
          { notes: [n(65, 4)], beats: 1.5, tip: "Press F4 with your ring finger (4), keeping fingers gently curved." },
          { notes: [n(67, 5)], beats: 2, tip: "Finish the climb on G4 with your pinky (5)." },
        ],
      },
      {
        title: "Act 2 · Step Back Home",
        summary: "Walk smoothly down G4–F4–E4–D4–C4",
        chords: ["G", "C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(67, 5)], beats: 1.5, tip: "Start on G4 with finger 5." },
          { notes: [n(65, 4)], beats: 1.5, tip: "Step down to F4 with finger 4." },
          { notes: [n(64, 3)], beats: 1.5, tip: "Step down to E4 with finger 3." },
          { notes: [n(62, 2)], beats: 1.5, tip: "Step down to D4 with finger 2." },
          { notes: [n(60, 1)], beats: 2.5, tip: "Land back home on Middle C (C4) with your thumb!" },
        ],
      },
    ],
  }),

  buildLesson({
    id: "step-2-five-finger-flow",
    title: "Step 2 · Finger Control & Skips",
    subtitle: "Build smooth rhythm with steps and C–E–G skips",
    level: "Beginner",
    bpm: 84,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Keep all five fingertips resting lightly on C–D–E–F–G so you never have to look away or hunt for keys.",
    acts: [
      {
        title: "Act 1 · Steady Wave",
        summary: "Smooth legato up and down",
        chords: ["C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
        ],
      },
      {
        title: "Act 2 · Broken C Chord (1–3–5)",
        summary: "Skip one key at a time: C – E – G – E – C",
        chords: ["C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(60, 1)], beats: 1, tip: "Thumb on C4 (1)" },
          { notes: [n(64, 3)], beats: 1, tip: "Skip D4 — middle finger on E4 (3)" },
          { notes: [n(67, 5)], beats: 1, tip: "Skip F4 — pinky on G4 (5)" },
          { notes: [n(64, 3)], beats: 1, tip: "Back to E4 (3)" },
          { notes: [n(60, 1)], beats: 2, tip: "Home on C4 (1)!" },
        ],
      },
    ],
  }),

  buildLesson({
    id: "step-3-ode-to-joy",
    title: "Step 3 · First Song: Ode to Joy",
    subtitle: "Beethoven's famous melody using only your 5 home keys",
    level: "Beginner",
    bpm: 96,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Your hand never needs to move! E=3, F=4, G=5, D=2, C=1.",
    acts: [
      {
        title: "Act 1 · Opening Melody",
        summary: "E–E–F–G · G–F–E–D · C–C–D–E · E–D–D",
        chords: ["C", "G"],
        difficulty: "Easy",
        steps: [
          { notes: [n(64, 3)], beats: 1, tip: "Start with middle finger (3) on E4." },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(64, 3)], beats: 1.5 },
          { notes: [n(62, 2)], beats: 0.5 },
          { notes: [n(62, 2)], beats: 2 },
        ],
      },
      {
        title: "Act 2 · Joyful Resolution",
        summary: "Same melody ending cleanly on C4",
        chords: ["C", "G", "C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 1.5 },
          { notes: [n(60, 1)], beats: 0.5 },
          { notes: [n(60, 1)], beats: 2, tip: "Hold the final C4!" },
        ],
      },
    ],
  }),

  buildLesson({
    id: "step-4-twinkle",
    title: "Step 4 · Twinkle Twinkle Little Star",
    subtitle: "Gentle reach up to A4 and smooth step-down melody",
    level: "Beginner",
    bpm: 92,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Start with thumb on C4. Gently stretch your pinky (5) one key up to A4 when the star climbs high!",
    acts: [
      {
        title: "Act 1 · Twinkle Theme",
        summary: "C–C–G–G–A–A–G · F–F–E–E–D–D–C",
        chords: ["C", "F", "C", "G", "C"],
        difficulty: "Easy",
        steps: [
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(60, 1)], beats: 1 },
          { notes: [n(67, 4)], beats: 1, tip: "Reach smoothly to G4 with finger 4." },
          { notes: [n(67, 4)], beats: 1 },
          { notes: [n(69, 5)], beats: 1, tip: "Pinky (5) taps A4!" },
          { notes: [n(69, 5)], beats: 1 },
          { notes: [n(67, 4)], beats: 2 },
          { notes: [n(65, 3)], beats: 1 },
          { notes: [n(65, 3)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(62, 2)], beats: 1 },
          { notes: [n(60, 1)], beats: 2 },
        ],
      },
      {
        title: "Act 2 · Up Above the World",
        summary: "G–G–F–F–E–E–D (repeated)",
        chords: ["C", "F", "C", "G"],
        difficulty: "Easy",
        steps: [
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(67, 5)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(65, 4)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(64, 3)], beats: 1 },
          { notes: [n(62, 2)], beats: 2 },
        ],
      },
    ],
  }),

  buildLesson({
    id: "step-5-pop-chords",
    title: "Step 5 · 4 Magic Pop Chords",
    subtitle: "Play C, G, Am, and F — the backbone of hundreds of songs",
    level: "Beginner",
    bpm: 72,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Use fingers 1–3–5 (thumb, middle, pinky) for every 3-note chord. On a laptop you can tap the 3 glowing keys quickly too!",
    acts: [
      {
        title: "Act 1 · Learn Each Triad",
        summary: "C Major · G Major · A Minor · F Major",
        chords: ["C", "G", "Am", "F"],
        difficulty: "Moderate",
        steps: [
          {
            notes: [n(60, 1), n(64, 3), n(67, 5)],
            beats: 2,
            chord: "C Major",
            tip: "C Major: C4 + E4 + G4 (fingers 1–3–5).",
          },
          {
            notes: [n(55, 1), n(59, 3), n(62, 5)],
            beats: 2,
            chord: "G Major",
            tip: "G Major: G3 + B3 + D4 (fingers 1–3–5).",
          },
          {
            notes: [n(57, 1), n(60, 3), n(64, 5)],
            beats: 2,
            chord: "A Minor",
            tip: "A Minor: A3 + C4 + E4 (warm, emotional minor sound).",
          },
          {
            notes: [n(53, 1), n(57, 3), n(60, 5)],
            beats: 2,
            chord: "F Major",
            tip: "F Major: F3 + A3 + C4 (fingers 1–3–5).",
          },
        ],
      },
      {
        title: "Act 2 · Full Pop Loop",
        summary: "Repeat C – G – Am – F – C with steady pulse",
        chords: ["C", "G", "Am", "F", "C"],
        difficulty: "Moderate",
        steps: [
          { notes: [n(60, 1), n(64, 3), n(67, 5)], beats: 2, chord: "C" },
          { notes: [n(55, 1), n(59, 3), n(62, 5)], beats: 2, chord: "G" },
          { notes: [n(57, 1), n(60, 3), n(64, 5)], beats: 2, chord: "Am" },
          { notes: [n(53, 1), n(57, 3), n(60, 5)], beats: 2, chord: "F" },
          { notes: [n(60, 1), n(64, 3), n(67, 5)], beats: 3, chord: "C", tip: "Resolve cleanly on C Major!" },
        ],
      },
    ],
  }),

  buildLesson({
    id: "step-6-two-hands",
    title: "Step 6 · First Two-Hand Piece",
    subtitle: "Left hand bass roots + right hand singing melody",
    level: "Intermediate",
    bpm: 78,
    keySignature: "C Major",
    suggestedStartMidi: 48,
    handTip: "Left hand anchors the bass (C3–G3) while Right hand plays gentle melody tones above Middle C.",
    acts: [
      {
        title: "Act 1 · Bass + Melody Dialogue",
        summary: "Alternate LH bass note with RH melody tones",
        chords: ["C", "G", "Am", "F"],
        difficulty: "Moderate",
        steps: [
          { notes: [n(48, 5, "LH")], beats: 1, chord: "C", tip: "Left hand pinky (5) plays deep C3." },
          { notes: [n(64, 3, "RH")], beats: 1, tip: "Right hand middle finger (3) answers on E4." },
          { notes: [n(67, 5, "RH")], beats: 1 },
          { notes: [n(64, 3, "RH")], beats: 1 },
          { notes: [n(55, 1, "LH")], beats: 1, chord: "G", tip: "Left hand thumb (1) plays G3." },
          { notes: [n(62, 2, "RH")], beats: 1 },
          { notes: [n(67, 5, "RH")], beats: 1 },
          { notes: [n(62, 2, "RH")], beats: 1 },
        ],
      },
      {
        title: "Act 2 · Play Both Hands Together",
        summary: "Land LH + RH together on warm harmonies",
        chords: ["Am", "F", "C"],
        difficulty: "Challenging",
        steps: [
          { notes: [n(57, 2, "LH"), n(64, 3, "RH")], beats: 2, chord: "Am", tip: "Press LH A3 + RH E4 together." },
          { notes: [n(53, 4, "LH"), n(65, 4, "RH")], beats: 2, chord: "F", tip: "Press LH F3 + RH F4 together." },
          { notes: [n(55, 2, "LH"), n(62, 2, "RH")], beats: 2, chord: "G", tip: "Press LH G3 + RH D4 together." },
          { notes: [n(48, 5, "LH"), n(60, 1, "RH"), n(64, 3, "RH")], beats: 3, chord: "C", tip: "Grand finish: LH C3 + RH C4 & E4!" },
        ],
      },
    ],
  }),
];
