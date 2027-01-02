import { BEGINNER_LESSONS, buildLesson, type Hand, type PracticeProgram, type RawAct, type RawStep } from "./lessons";

export interface CourseUnit {
  id: string;
  title: string;
  summary: string;
  lessons: PracticeProgram[];
}

/** Skills the course must teach a brand-new player, checked by the course tests. */
export const CORE_SKILLS = [
  "keyboard-geography", "finger-numbers", "rh-c-position", "lh-c-position", "steps-and-skips", "rhythm",
  "first-songs", "black-keys", "g-position", "scales", "thumb-under", "chords", "left-hand-chords",
  "hands-together", "sargam",
] as const;

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE = /^([A-G])(#|b)?(\d)\/([1-5])([LR])?$/;

/**
 * Compact lesson notation. Space-separated steps; `+` joins notes struck together; each note is
 * pitch/finger with an optional L or R hand override; `:beats` sets length (default 1); `@Chord` names it.
 * Example: "C3/5L+E3/3L+G3/1L+C4/1:2@C E4/3 D4/2".
 */
export function steps(text: string, hand: Hand = "RH", tips: Record<number, string> = {}): RawStep[] {
  return text.trim().split(/\s+/).map((token, i) => {
    const [body, chord] = token.split("@") as [string, string | undefined];
    const [notesPart, beatsPart] = body.split(":") as [string, string | undefined];
    const notes = notesPart.split("+").map((n) => {
      const m = NOTE.exec(n);
      if (!m) throw new Error(`bad note "${n}" in "${token}"`);
      const midi = 12 * (Number(m[3]) + 1) + PC[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
      const noteHand: Hand = m[5] === "L" ? "LH" : m[5] === "R" ? "RH" : hand;
      return { midi, finger: Number(m[4]) as 1 | 2 | 3 | 4 | 5, hand: noteHand };
    });
    const step: RawStep = { notes, beats: beatsPart ? Number(beatsPart) : 1 };
    if (chord) step.chord = chord;
    const tip = tips[i];
    if (tip) step.tip = tip;
    return step;
  });
}

const act = (title: string, summary: string, chords: string[], difficulty: RawAct["difficulty"], s: RawStep[]): RawAct => ({
  title, summary, chords, difficulty, steps: s,
});

const C_CHORD = "C3/5L+E3/3L+G3/1L";
const F_OVER_C = "C3/5L+F3/2L+A3/1L";
const G7_OVER_B = "B2/5L+F3/2L+G3/1L";

const UNIT_2: PracticeProgram[] = [
  buildLesson({
    id: "step-7-left-hand", title: "Step 7 · Left Hand Home Position", subtitle: "Pinky on C3, thumb on G3",
    level: "Beginner", bpm: 76, keySignature: "C Major", suggestedStartMidi: 48,
    handTip: "Left hand pinky (5) rests on C3, the C one octave below Middle C. Fingers 4-3-2-1 cover D3, E3, F3 and G3.",
    skills: ["lh-c-position", "finger-numbers", "steps-and-skips"],
    acts: [
      act("Act 1 · Walk Up", "C3 to G3 with fingers 5-4-3-2-1", ["C"], "Easy",
        steps("C3/5 D3/4 E3/3 F3/2 G3/1:2 G3/1 F3/2 E3/3 D3/4 C3/5:2", "LH", { 0: "Left pinky (5) on C3.", 4: "Thumb (1) on G3, right next to Middle C." })),
      act("Act 2 · Skips", "C3 – E3 – G3 and back", ["C"], "Easy",
        steps("C3/5 E3/3 G3/1 E3/3 C3/5:2 C3/5 D3/4 E3/3 C3/5 G3/1:2", "LH", { 0: "Skip a key each time: C3, E3, G3." })),
    ],
  }),
  buildLesson({
    id: "step-8-mary", title: "Step 8 · Mary Had a Little Lamb", subtitle: "Your second song, right hand only",
    level: "Beginner", bpm: 96, keySignature: "C Major", suggestedStartMidi: 48, credit: "Traditional (USA, 1830s)",
    handTip: "Right hand in home position: C4 = 1, D4 = 2, E4 = 3, G4 = 5. The melody starts on E4 with finger 3.",
    skills: ["first-songs", "rh-c-position"],
    acts: [
      act("Act 1 · Opening", "E D C D E E E · D D D · E G G", ["C", "G", "C"], "Easy",
        steps("E4/3 D4/2 C4/1 D4/2 E4/3 E4/3 E4/3:2 D4/2 D4/2 D4/2:2 E4/3 G4/5 G4/5:2", "RH", { 0: "Start on E4 with your middle finger (3)." })),
      act("Act 2 · Ending", "E D C D E E E E D D E D C", ["C", "G", "C"], "Easy",
        steps("E4/3 D4/2 C4/1 D4/2 E4/3 E4/3 E4/3 E4/3 D4/2 D4/2 E4/3 D4/2 C4/1:4", "RH", { 12: "Hold the last C4 for four counts." })),
    ],
  }),
  buildLesson({
    id: "step-9-rhythm", title: "Step 9 · Rhythm: Hot Cross Buns", subtitle: "Half notes, quarter notes and quick eighths",
    level: "Beginner", bpm: 88, keySignature: "C Major", suggestedStartMidi: 48, credit: "Traditional (England)",
    handTip: "Count out loud: a half note lasts 2 counts, a quarter note 1, two quick eighths share 1 count.",
    skills: ["rhythm", "first-songs"],
    acts: [
      act("Act 1 · Long notes", "E D C (hold) · E D C (hold)", ["C"], "Easy",
        steps("E4/3 D4/2 C4/1:2 E4/3 D4/2 C4/1:2", "RH", { 2: "Hold C4 for 2 counts: one-two." })),
      act("Act 2 · Quick notes", "C C C C · D D D D · E D C", ["C", "G", "C"], "Moderate",
        steps("C4/1:0.5 C4/1:0.5 C4/1:0.5 C4/1:0.5 D4/2:0.5 D4/2:0.5 D4/2:0.5 D4/2:0.5 E4/3 D4/2 C4/1:2", "RH", { 0: "Twice as fast: say one-and two-and." })),
    ],
  }),
  buildLesson({
    id: "step-10-jingle", title: "Step 10 · Jingle Bells", subtitle: "A longer song with repeated notes",
    level: "Beginner", bpm: 112, keySignature: "C Major", suggestedStartMidi: 48, credit: "James Lord Pierpont, 1857 (public domain)",
    handTip: "Keep your hand still in home position. Repeated notes use the same finger: let the key rise before pressing again.",
    skills: ["first-songs", "rhythm"],
    acts: [
      act("Act 1 · Jingle bells", "E E E · E E E · E G C D E", ["C"], "Easy",
        steps("E4/3 E4/3 E4/3:2 E4/3 E4/3 E4/3:2 E4/3 G4/5 C4/1:1.5 D4/2:0.5 E4/3:4", "RH")),
      act("Act 2 · Oh what fun", "F F F F F E E E E D D E D G", ["F", "C", "G"], "Moderate",
        steps("F4/4 F4/4 F4/4:1.5 F4/4:0.5 F4/4 E4/3 E4/3 E4/3:0.5 E4/3:0.5 E4/3 D4/2 D4/2 E4/3 D4/2:2 G4/5:2", "RH")),
    ],
  }),
];

const UNIT_3: PracticeProgram[] = [
  buildLesson({
    id: "step-11-g-position", title: "Step 11 · G Position: Ode to Joy", subtitle: "Move your hand to a new home",
    level: "Beginner", bpm: 96, keySignature: "G Major", suggestedStartMidi: 55, credit: "Ludwig van Beethoven, 1824 (public domain)",
    handTip: "Slide your right thumb from C4 up to G4. Now G4 = 1, A4 = 2, B4 = 3, C5 = 4, D5 = 5.",
    skills: ["g-position", "first-songs"],
    acts: [
      act("Act 1 · Theme", "B B C D D C B A G G A B B A A", ["G", "D"], "Easy",
        steps("B4/3 B4/3 C5/4 D5/5 D5/5 C5/4 B4/3 A4/2 G4/1 G4/1 A4/2 B4/3 B4/3:1.5 A4/2:0.5 A4/2:2", "RH", { 0: "Thumb on G4, so B4 is finger 3." })),
      act("Act 2 · Answer", "B B C D D C B A G G A B A G G", ["G", "D", "G"], "Easy",
        steps("B4/3 B4/3 C5/4 D5/5 D5/5 C5/4 B4/3 A4/2 G4/1 G4/1 A4/2 B4/3 A4/2:1.5 G4/1:0.5 G4/1:2", "RH")),
    ],
  }),
  buildLesson({
    id: "step-12-f-sharp", title: "Step 12 · Your First Black Key: F♯", subtitle: "D position uses F-sharp",
    level: "Beginner", bpm: 92, keySignature: "D Major", suggestedStartMidi: 50, credit: "Ludwig van Beethoven, 1824 (public domain)",
    handTip: "A sharp (♯) is the black key just to the right. F♯ sits between F and G, in the group of three black keys.",
    skills: ["black-keys", "first-songs"],
    acts: [
      act("Act 1 · D position", "D E F♯ G A and back", ["D"], "Easy",
        steps("D4/1 E4/2 F#4/3 G4/4 A4/5:2 A4/5 G4/4 F#4/3 E4/2 D4/1:2", "RH", { 2: "Finger 3 on the black key F♯4." })),
      act("Act 2 · Ode to Joy in D", "F♯ F♯ G A A G F♯ E D D E F♯ F♯ E E", ["D", "A"], "Moderate",
        steps("F#4/3 F#4/3 G4/4 A4/5 A4/5 G4/4 F#4/3 E4/2 D4/1 D4/1 E4/2 F#4/3 F#4/3:1.5 E4/2:0.5 E4/2:2", "RH")),
    ],
  }),
  buildLesson({
    id: "step-13-c-scale", title: "Step 13 · C Major Scale", subtitle: "Eight notes with a thumb-under",
    level: "Beginner", bpm: 80, keySignature: "C Major", suggestedStartMidi: 48,
    handTip: "Play C-D-E with 1-2-3, then tuck your thumb under to F and finish G-A-B-C with 2-3-4-5.",
    skills: ["scales", "thumb-under"],
    acts: [
      act("Act 1 · Up", "C D E · thumb under · F G A B C", ["C"], "Moderate",
        steps("C4/1 D4/2 E4/3 F4/1 G4/2 A4/3 B4/4 C5/5:2", "RH", { 3: "Tuck your thumb under your hand to reach F4." })),
      act("Act 2 · Down", "C B A G F · cross over · E D C", ["C"], "Moderate",
        steps("C5/5 B4/4 A4/3 G4/2 F4/1 E4/3 D4/2 C4/1:2", "RH", { 5: "Cross finger 3 over your thumb to E4." })),
    ],
  }),
  buildLesson({
    id: "step-14-birthday", title: "Step 14 · Happy Birthday", subtitle: "3/4 time and an octave leap",
    level: "Intermediate", bpm: 100, keySignature: "C Major", suggestedStartMidi: 55, credit: "Mildred J. Hill and Patty S. Hill (public domain)",
    handTip: "Count 1-2-3 in each bar. The first two notes are short-long: a quick pickup into the beat.",
    skills: ["rhythm", "first-songs"],
    acts: [
      act("Act 1 · Happy birthday to you", "G G A G C B · G G A G D C", ["C", "G", "C"], "Moderate",
        steps("G4/1:0.75 G4/1:0.25 A4/2 G4/1 C5/4 B4/3:2 G4/1:0.75 G4/1:0.25 A4/2 G4/1 D5/5 C5/4:2", "RH")),
      act("Act 2 · Big finish", "G G G' E C B A · F F E C D C", ["C", "F", "G", "C"], "Challenging",
        steps("G4/1:0.75 G4/1:0.25 G5/5 E5/3 C5/1 B4/2 A4/1:2 F5/4:0.75 F5/4:0.25 E5/3 C5/1 D5/2 C5/1:2", "RH", { 2: "Leap up an octave to G5 with your pinky." })),
    ],
  }),
];

const UNIT_4: PracticeProgram[] = [
  buildLesson({
    id: "step-15-lh-chords", title: "Step 15 · Left-Hand Chords", subtitle: "C, F and G7: three chords for hundreds of songs",
    level: "Intermediate", bpm: 72, keySignature: "C Major", suggestedStartMidi: 47,
    handTip: "Keep your left pinky on C3 for C and F; slide it down to B2 for G7. Your thumb barely moves.",
    skills: ["chords", "left-hand-chords"],
    acts: [
      act("Act 1 · One at a time", "C · F · G7 · C", ["C", "F", "G7", "C"], "Moderate",
        steps(`${C_CHORD}:2@C ${F_OVER_C}:2@F ${G7_OVER_B}:2@G7 ${C_CHORD}:2@C`, "LH", { 0: "C chord: C3 + E3 + G3 with 5-3-1." })),
      act("Act 2 · Progression", "C F C G7 C", ["C", "F", "C", "G7", "C"], "Moderate",
        steps(`${C_CHORD}:2@C ${F_OVER_C}:2@F ${C_CHORD}:2@C ${G7_OVER_B}:2@G7 ${C_CHORD}:4@C`, "LH")),
    ],
  }),
  buildLesson({
    id: "step-16-two-hands", title: "Step 16 · Twinkle with Both Hands", subtitle: "Left-hand chords under the melody",
    level: "Intermediate", bpm: 80, keySignature: "C Major", suggestedStartMidi: 47, credit: "Traditional (French melody, 1761)",
    handTip: "Press the left-hand chord together with the melody note on the first beat; the right hand carries on alone.",
    skills: ["hands-together", "chords"],
    acts: [
      act("Act 1 · Twinkle twinkle", "C C G G A A G", ["C", "F", "C"], "Challenging",
        steps(`${C_CHORD}+C4/1R@C C4/1 G4/4 G4/4 ${F_OVER_C}+A4/5R@F A4/5 ${C_CHORD}+G4/4R:2@C`, "RH")),
      act("Act 2 · Little star", "F F E E D D C", ["F", "C", "G7", "C"], "Challenging",
        steps(`${F_OVER_C}+F4/4R@F F4/4 ${C_CHORD}+E4/3R@C E4/3 ${G7_OVER_B}+D4/2R@G7 D4/2 ${C_CHORD}+C4/1R:2@C`, "RH")),
    ],
  }),
  buildLesson({
    id: "step-17-fur-elise", title: "Step 17 · Für Elise (opening)", subtitle: "A famous melody with D♯",
    level: "Intermediate", bpm: 120, keySignature: "A Minor", suggestedStartMidi: 57, credit: "Ludwig van Beethoven, c. 1810 (public domain)",
    handTip: "Rock gently between E5 and D♯5 with fingers 5 and 4, then walk down to A4.",
    skills: ["black-keys", "hands-together"],
    acts: [
      act("Act 1 · The famous turn", "E D♯ E D♯ E B D C A", ["Am"], "Moderate",
        steps("E5/5:0.5 D#5/4:0.5 E5/5:0.5 D#5/4:0.5 E5/5:0.5 B4/2:0.5 D5/4:0.5 C5/3:0.5 A4/1:1.5", "RH", { 1: "D♯5 is the black key just left of E5." })),
      act("Act 2 · Answer with the left hand", "C E A B · E G♯ B C", ["Am", "E"], "Challenging",
        steps("C4/1:0.5 E4/2:0.5 A4/4:0.5 B4/5:1.5 E4/1:0.5 G#4/3:0.5 B4/4:0.5 C5/5+A2/5L+E3/1L:2", "RH", { 7: "Both hands together: A2 and E3 in the left hand." })),
    ],
  }),
  buildLesson({
    id: "step-18-sargam", title: "Step 18 · Sa Re Ga Ma", subtitle: "The scale behind Indian and film melodies",
    level: "Beginner", bpm: 72, keySignature: "C Major", suggestedStartMidi: 48, credit: "Traditional Indian scale exercise",
    handTip: "Sa is home: here Sa = C4. Sa Re Ga Ma Pa Dha Ni Sa is the major scale (Shankarabharanam / Bilawal). Turn on Sa-Re-Ga labels in Settings.",
    skills: ["sargam", "scales", "thumb-under"],
    acts: [
      act("Act 1 · Arohanam (going up)", "Sa Re Ga Ma Pa Dha Ni Sa", ["C"], "Moderate",
        steps("C4/1 D4/2 E4/3 F4/1 G4/2 A4/3 B4/4 C5/5:2", "RH", { 0: "Sa (C4).", 3: "Ma (F4): thumb tucks under.", 7: "High Sa (C5)." })),
      act("Act 2 · Avarohanam (coming down)", "Sa Ni Dha Pa Ma Ga Re Sa", ["C"], "Moderate",
        steps("C5/5 B4/4 A4/3 G4/2 F4/1 E4/3 D4/2 C4/1:2", "RH", { 5: "Ga (E4): finger 3 crosses over." })),
      act("Act 3 · Sarali pattern", "Sa Re Ga Ma · Re Ga Ma Pa", ["C"], "Easy",
        steps("C4/1 D4/2 E4/3 F4/4 D4/2 E4/3 F4/4 G4/5 E4/3 D4/2 C4/1:2", "RH")),
    ],
  }),
];

const FIRST_STEP_SKILLS: Record<string, string[]> = {
  "step-1-middle-c": ["keyboard-geography", "finger-numbers", "rh-c-position"],
  "step-2-five-finger-flow": ["steps-and-skips", "finger-numbers"],
  "step-3-ode-to-joy": ["first-songs"],
  "step-4-twinkle": ["first-songs"],
  "step-5-pop-chords": ["chords"],
  "step-6-two-hands": ["hands-together"],
};

export const COURSE: CourseUnit[] = [
  {
    id: "unit-1", title: "First Steps", summary: "Find Middle C, use five fingers, play your first songs and chords",
    lessons: BEGINNER_LESSONS.map((l) => ({ ...l, skills: FIRST_STEP_SKILLS[l.id] ?? [] })),
  },
  { id: "unit-2", title: "Left Hand & Rhythm", summary: "Left-hand home, counting beats, longer songs", lessons: UNIT_2 },
  { id: "unit-3", title: "New Keys & Scales", summary: "G and D positions, your first black key, the C scale", lessons: UNIT_3 },
  { id: "unit-4", title: "Chords & Both Hands", summary: "Left-hand chords, two-hand pieces, Sa Re Ga Ma", lessons: UNIT_4 },
];

export const COURSE_LESSONS: PracticeProgram[] = COURSE.flatMap((u) => u.lessons);

/**
 * Telugu and Carnatic pieces old enough to be free for everyone. One swara is one beat (half a beat in the swarajati),
 * with Sa on C. Set "Names on keys" to Sa Re Ga to read them as swaras.
 */
const TELUGU_SONGS: PracticeProgram[] = [
  buildLesson({
    id: "telugu-vara-veena", title: "Vara Veena", subtitle: "Mohanam · white keys only, the easiest start",
    level: "Beginner", bpm: 92, keySignature: "C Major", suggestedStartMidi: 60,
    credit: "Traditional geetham, Mohanam raga, credited to Appayya Dikshitar",
    handTip: "Only five notes: Sa Re Ga Pa Dha (C D E G A). Say the swaras as you play.",
    skills: ["sargam", "first-songs"],
    acts: [
      act("Act 1 · Vara veena", "Ga Ga Pa Pa · Dha Pa Sa Sa", ["C"], "Easy",
        steps("E4/1 E4/1 G4/2:2 G4/2:2 A4/3 G4/1 C5/3:2 C5/3:2 D5/4 C5/3 A4/1 A4/1 G4/4:2 A4/5 G4/4 E4/2 E4/2 D4/1:2", "RH", { 0: "Ga (E4), thumb.", 6: "High Sa (C5)." })),
      act("Act 2 · Suruchira bambhara veni", "Ga Pa Dha Sa Dha", ["C"], "Easy",
        steps("E4/2 G4/4 A4/1 C5/3 A4/1:2 A4/1 G4/4 E4/2 E4/2 D4/1:2 E4/2 E4/2 A4/5 G4/4 E4/2:2 G4/4 E4/3 E4/3 D4/2 C4/1:2", "RH")),
      act("Act 3 · Nirupama shubhaguna lola", "Ga Ga Ga Ga Re Ga · Pa Ga Pa Pa", ["C"], "Easy",
        steps("E4/3 E4/3 E4/3 E4/3 D4/2 E4/1 G4/3 E4/1 G4/3:2 G4/3:2 E4/1 E4/1 A4/3 G4/1 A4/2:2 A4/2 G4/1 C5/3:2 C5/3:2", "RH")),
      act("Act 4 · Varada priya", "Dha Ga Re Re Sa Sa", ["C"], "Moderate",
        steps("A4/1 E5/5 D5/4 D5/4 C5/3 C5/3 A4/1 C5/3 A4/1 A4/1 A4/1 G4/3 E4/1 G4/2 A4/3 C5/5 A4/3 G4/2 A4/3 G4/2 E4/1 E4/1 D4/2 C4/1", "RH", { 1: "High Ga (E5): open your hand." })),
      act("Act 5 · Saraseejasana", "Sa Ga Ga Ga · Sa Re Sa Ga Re Sa", ["C"], "Easy",
        steps("C4/1 E4/3 E4/3:2 E4/3:2 E4/3 D4/2 G4/5 E4/3 D4/2:2 C4/1 D4/2 C4/1 E4/3 D4/2 C4/1:2", "RH")),
    ],
  }),
  buildLesson({
    id: "telugu-lambodara", title: "Lambodara (Sri Gananatha)", subtitle: "Malahari · the traditional first song, with two black keys",
    level: "Beginner", bpm: 88, keySignature: "C Major", suggestedStartMidi: 60,
    credit: "Purandara Dasa, 1500s (public domain)",
    handTip: "Small re is the black key right of C, and small dha is the black key right of G.",
    skills: ["sargam", "black-keys"],
    acts: [
      act("Act 1 · Sri Gananatha", "Ma Pa dha Sa Sa re", ["C"], "Moderate",
        steps("F4/2 G4/1 Ab4/2 C5/3 C5/3 Db5/4 Db5/4 C5/3 Ab4/2 G4/1 F4/4 G4/5 Db4/2 F4/4 G4/1 Ab4/2 F4/1 G4/2 Ab4/3 G4/2 F4/1 E4/3 Db4/2 C4/1:2", "RH", { 2: "dha: the black key between G and A.", 5: "re: the black key right after C." })),
      act("Act 2 · Lambodara lakumikara", "Sa re Ma Ga re Sa", ["C"], "Moderate",
        steps("C4/1:2 Db4/2 F4/4 E4/3 Db4/2 C4/1 Db4/2 E4/3 Db4/2 C4/1:2 Db4/2 F4/4 G4/1 Ab4/2 F4/1 G4/2 Ab4/3 G4/2 F4/1 E4/3 Db4/2 C4/1 C4/1:2 Db4/2 F4/4 E4/3 Db4/2 C4/1 Db4/2 E4/3 Db4/2 C4/1:2", "RH")),
    ],
  }),
  buildLesson({
    id: "telugu-rara-venu", title: "Rara Venu Gopabala", subtitle: "Bilahari · Telugu swarajati, white keys only",
    level: "Intermediate", bpm: 76, keySignature: "C Major", suggestedStartMidi: 55,
    credit: "Traditional Telugu swarajati, Bilahari raga, credited to Patnam Subramania Iyer (1800s)",
    handTip: "Start with your thumb on Sa (C4). The long notes let you get ready for the quick ones.",
    skills: ["sargam", "rhythm"],
    acts: [
      act("Act 1 · Rara Venu Gopabala", "Sa Re Ga Pa · Dha Sa Ni Dha", ["C"], "Moderate",
        steps("C4/1:1.5 D4/2:0.5 E4/1 G4/2 A4/3 C5/5 B4/4 A4/3 G4/2 A4/3:0.5 G4/2:0.5 F4/1:0.5 E4/4:0.5 D4/3:0.5 C4/2:0.5 D4/4:0.5 C4/3:0.5 B3/2:0.5 A3/1:0.5 C4/3:2", "RH", { 17: "Low Ni (B3), just left of middle C." })),
      act("Act 2 · Sarasaksha", "Sa Re Ga Pa · Ma Ga Pa Dha", ["C"], "Moderate",
        steps("C4/3:1.5 D4/4:0.5 E4/1 G4/3 F4/2:1.5 E4/1:0.5 G4/2 A4/3 D5/5:1.5 C5/4:0.5 B4/3 A4/2 G4/1:1.5 F4/4:0.5 E4/3 D4/2", "RH")),
      act("Act 3 · Nandagopala", "Sa Re Ga Ga Ga · Pa Pa Pa", ["C"], "Moderate",
        steps("C4/1:1.5 D4/2:0.5 E4/3 E4/3 E4/3:3 D4/2:0.5 E4/3:0.5 G4/5:1.5 G4/1:0.5 G4/1 G4/1 G4/1:3 A4/2:0.5 G4/1:0.5", "RH")),
      act("Act 4 · Vindu rara", "Sa Sa Sa Sa · Ga Re Sa Ni", ["C"], "Challenging",
        steps("C5/3:1.5 C5/3:0.5 C5/3 C5/3 E5/5:0.5 D5/4:0.5 C5/3:0.5 B4/2:0.5 B4/2:0.5 A4/1:0.5 G4/4 G4/4:0.5 A4/5:0.5 G4/4:0.5 F4/3:0.5 E4/2:0.5 D4/1:0.5 D4/1 E4/2:0.5 G4/5:0.5 F4/4:0.5 E4/3:0.5 D4/2:0.5 C4/1:0.5 D4/2:0.5 E4/3:0.5", "RH")),
    ],
  }),
];

/** Everything the Learn tab lists: the songs sit right after the first steps, where a beginner is ready for them. */
export const LIBRARY: CourseUnit[] = [
  COURSE[0]!,
  { id: "telugu", title: "Telugu & Carnatic Songs", summary: "Three classics to learn by swara, easiest first", lessons: TELUGU_SONGS },
  ...COURSE.slice(1),
];
export const LIBRARY_LESSONS: PracticeProgram[] = LIBRARY.flatMap((u) => u.lessons);

/**
 * Physical playability problems in a lesson: per hand within a step, fingers must be distinct and ordered with
 * pitch (RH up, LH down) and the hand may span at most an octave; single-note moves stay within an octave.
 */
export function fingeringProblems(program: PracticeProgram): string[] {
  const problems: string[] = [];
  const last: Partial<Record<Hand, number>> = {};
  for (const step of program.steps) {
    for (const hand of ["RH", "LH"] as const) {
      const cues = step.cues.filter((c) => c.hand === hand).sort((a, b) => a.midi - b.midi);
      if (!cues.length) continue;
      const where = `${program.id} step ${step.index + 1} ${hand}`;
      if (new Set(cues.map((c) => c.finger)).size !== cues.length) problems.push(`${where}: finger used twice`);
      for (let i = 1; i < cues.length; i++) {
        const up = cues[i]!.finger > cues[i - 1]!.finger;
        if (hand === "RH" ? !up : up) problems.push(`${where}: fingers out of order`);
      }
      if (cues.at(-1)!.midi - cues[0]!.midi > 12) problems.push(`${where}: span over an octave`);
      const anchor = cues[0]!.midi;
      const prev = last[hand];
      if (cues.length === 1 && prev != null && Math.abs(anchor - prev) > 12) problems.push(`${where}: leap over an octave`);
      last[hand] = anchor;
    }
  }
  return problems;
}
