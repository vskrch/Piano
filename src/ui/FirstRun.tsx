import { useEffect, useRef, useState } from "react";
import "./welcome.css";

interface FirstRunProps {
  onClose: () => void;
  onBegin: () => void;
  onHear: (midis: number[]) => void;
  audioAvailable: boolean;
}

const NOTES = [
  { name: "C", finger: 1, black: false },
  { name: "D", finger: 2, black: false },
  { name: "E", finger: 3, black: false },
  { name: "F", finger: 4, black: false },
  { name: "G", finger: 5, black: false },
] as const;

interface TourStep {
  eyebrow: string;
  title: string;
  body: string;
  controls?: ReadonlyArray<{ name: string; text: string }>;
}

const STEPS: readonly TourStep[] = [
  {
    eyebrow: "Welcome",
    title: "Your first piano lesson starts here",
    body: "Piano61 is a complete 61-key grand piano with guided lessons and a song-to-keys studio. It works offline after the first load — no account, cables or app store.",
  },
  {
    eyebrow: "Step 1 · Keyboard geography",
    title: "Find Middle C",
    body: "Middle C (C4) is the white key just to the left of the pair of black keys in the middle of the piano. It is your home base: every lesson counts from here.",
  },
  {
    eyebrow: "Step 2 · Finger numbers",
    title: "Five fingers, five notes",
    body: "Rest your right-hand fingers 1–5 on C4–G4. Keep fingers gently curved, wrists level, and press with the fingertip. Your thumb is 1, your little finger is 5.",
  },
  {
    eyebrow: "Step 3 · How to practise",
    title: "Listen, wait, then play in time",
    body: "Every lesson follows the same three-step loop. Little and often beats one long session: loop two bars at 50%, then 75%, then full speed.",
  },
  {
    eyebrow: "Play screen",
    title: "Play screen: make your sound",
    body: "The top bar and the Play screen are always one tap away. Here is what every control does.",
    controls: [
      { name: "Start / Ready", text: "turns the piano sound on. Wait until it says Ready before playing." },
      { name: "Panic", text: "stops all sound straight away." },
      { name: "Volume", text: "sets how loud the piano is." },
      { name: "Play, Learn Steps, Song Lab", text: "switch between free play, guided lessons and song practice." },
      { name: "Help", text: "replays this tour." },
      { name: "Settings", text: "opens the sound, effects, keyboard, metronome and data controls." },
      { name: "Sustain", text: "holds the pedal so notes ring on. Hold it down or latch it in Settings." },
      { name: "Metro", text: "turns the metronome click on or off." },
      { name: "Record, Play, Stop", text: "record a take, listen back to it, pause or stop it." },
      { name: "Perform", text: "hides the controls so the piano fills the screen. Exit perform brings them back." },
      { name: "Fullscreen", text: "makes the app fill your whole screen." },
      { name: "Prev, Next and the keyboard map", text: "move the keys up or down by octaves. Tap any key to play it." },
    ],
  },
  {
    eyebrow: "Learn Steps",
    title: "Learn Steps: guided practice",
    body: "Learn Steps teaches you one short piece at a time. Pick a lesson, then follow the coach.",
    controls: [
      { name: "Lessons", text: "opens the lesson list." },
      { name: "More options", text: "shows every practice control: microphone practice, Stand view, hands, speed, loops, acts and key steps." },
      { name: "Coach card", text: "shows the current step, the keys to press and your accuracy and streak." },
      { name: "Play on my piano", text: "listens through the microphone so you can practise on your real piano." },
      { name: "Sticky notes", text: "opens a simple letter sheet of the tune. Stand view opens a big full-screen view for your keyboard." },
      { name: "1 Listen, 2 Wait for me, 3 Play in time", text: "the three practice steps: hear it, play at your own pace, then play with the beat." },
      { name: "Right, Left, Both", text: "chooses which hand you play. The app can play the other hand for you." },
      { name: "Speed −, %, +", text: "slows the music down or speeds it up." },
      { name: "Listen or Count in & play, Loop, Loop A–B, Restart", text: "hear the part, repeat the whole part, repeat two chosen steps, or start again from the first note." },
      { name: "All Acts and key steps", text: "jump to a section of the piece or to one single note." },
    ],
  },
  {
    eyebrow: "Song Lab",
    title: "Song Lab: turn a song into steps",
    body: "Song Lab listens to a song you have the right to use and makes a practice map for you.",
    controls: [
      { name: "Upload MP3 / Audio", text: "adds a song file, or drag one onto the box. MP3 to sticky notes opens it as a letter sheet." },
      { name: "Studio separation (most accurate)", text: "optional slower separation that needs WebGPU and downloads extra models once." },
      { name: "Cloud transcription (optional)", text: "lets you send a song to your own cloud service instead of using this device." },
      { name: "YouTube link, Add video reference, Transcribe from link", text: "keeps a video beside the map, or makes notes from a video link you may use." },
      { name: "Try Sample Song", text: "loads a free example so you can see how Song Lab works." },
      { name: "Key, Est. BPM, tones, Acts, Chords, Notes", text: "facts about the song that Song Lab found." },
      { name: "Coach's plan", text: "a short suggestion for how to practise the song." },
      { name: "Arrangement: Easy, Medium, Full", text: "chooses how many notes to play, from the melody alone to all notes." },
      { name: "Review notes and Next flagged step", text: "lets you check and fix notes the app is unsure about." },
      { name: "Act Map and key steps", text: "jump to a phrase or to one note in the song." },
      { name: "Export practice MIDI", text: "saves the song as a MIDI file for another app." },
      { name: "Practice controls", text: "the same Listen, Wait for me, Play in time, hand, speed and loop controls as Learn Steps." },
    ],
  },
  {
    eyebrow: "Settings",
    title: "Settings: make the piano yours",
    body: "Settings opens under the top bar. Hide settings closes it again. Each tab changes one part of the piano; Show all lays every group out at once.",
    controls: [
      { name: "Sound & Touch", text: "search and choose the piano sound, favourite or reset it, set touch response, fixed loudness, transpose and A4 tuning, and turn on sustain latch." },
      { name: "Room & Effects", text: "sets reverb, chorus and tone, or turns all effects off with Dry." },
      { name: "Keyboard & Labels", text: "changes the key view, note labels, theme and key height, and sets up Dual and Split with their volumes and octaves." },
      { name: "Metronome & Export", text: "sets tempo, Tap tempo, meter, subdivision, count-in and Metro level; exports MIDI or WAV; lists saved takes; backs up and restores your work." },
      { name: "MIDI, Storage & Diagnostics", text: "connects a MIDI keyboard, shows timing and storage, opens sample credits, Reset prefs resets your settings, and Update checks for updates." },
    ],
  },
];

export default function FirstRun({ onClose, onBegin, onHear, audioAvailable }: FirstRunProps) {
  const [step, setStep] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const last = step === STEPS.length - 1;
  const current = STEPS[step]!;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !cardRef.current) return;
      const focusable = [...cardRef.current.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")];
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    cardRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const next = () => setStep((s) => s + 1);

  return (
    <div className="first-run" role="dialog" aria-modal="true" aria-labelledby="first-run-title">
      <div className="first-run-card" ref={cardRef} tabIndex={-1}>
        <header className="first-run-head">
          <span className="first-run-brand">Piano61</span>
          <span className="first-run-count">{step + 1} / {STEPS.length}</span>
          <button type="button" className="first-run-close" onClick={onClose} aria-label="Close tour">
            Close
          </button>
        </header>

        <p className="first-run-eyebrow">{current.eyebrow}</p>
        <h2 id="first-run-title">{current.title}</h2>
        <p className="first-run-body">{current.body}</p>

        {step === 0 ? (
          <ul className="first-run-features">
            <li><strong>Concert-grand sound</strong><span>Velocity-layered samples, pedal resonance and hall reverb.</span></li>
            <li><strong>18 guided lessons</strong><span>From finding Middle C to two hands, chords and scales.</span></li>
            <li><strong>Song Lab</strong><span>Turn an MP3 into a note map, key, tempo and practice acts.</span></li>
          </ul>
        ) : null}

        {step === 1 ? (
          <div className="first-run-demo">
            <div className="fr-keyboard" aria-hidden="true">
              {NOTES.map((note) => (
                <span key={note.name} className={`fr-white ${note.name === "C" ? "home" : ""}`}>
                  <b>{note.name}4</b>
                  <small>{note.finger}</small>
                </span>
              ))}
              <i className="fr-black" style={{ left: "16%" }} />
              <i className="fr-black" style={{ left: "36%" }} />
              <i className="fr-black" style={{ left: "76%" }} />
            </div>
            <div className="first-run-listen">
              <button type="button" className="fr-listen" disabled={!audioAvailable} onClick={() => onHear([60])}>Hear Middle C</button>
              <button type="button" className="fr-listen" disabled={!audioAvailable} onClick={() => onHear([60, 62, 64, 65, 67])}>Hear C–D–E–F–G</button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="first-run-fingers">
            {NOTES.map((note) => (
              <span key={note.name} className="fr-finger">
                <b>{note.finger}</b>
                <small>{["Thumb", "Index", "Middle", "Ring", "Little"][note.finger - 1]}</small>
                <em>{note.name}4</em>
              </span>
            ))}
            <button type="button" className="fr-listen" disabled={!audioAvailable} onClick={() => onHear([60, 62, 64, 65, 67])}>
              Hear the five-finger scale
            </button>
          </div>
        ) : null}

        {step === 3 ? (
          <ol className="first-run-modes">
            <li><b>1 Listen</b><span>Hear the phrase and watch the falling notes land on the keys.</span></li>
            <li><b>2 Wait for me</b><span>The music waits until you press the right key. No rush.</span></li>
            <li><b>3 Play in time</b><span>Count in, then play with the beat and collect up to three stars.</span></li>
          </ol>
        ) : null}

        {current.controls ? (
          <ul className="first-run-controls">
            {current.controls.map((c) => (
              <li key={c.name}><strong>{c.name}</strong><span>{c.text}</span></li>
            ))}
          </ul>
        ) : null}

        {!audioAvailable ? (
          <p className="first-run-note">This browser cannot produce sound. You can still follow the key and finger guide.</p>
        ) : null}

        <footer className="first-run-actions">
          <button type="button" className="fr-ghost" onClick={step === 0 ? onClose : () => setStep((s) => s - 1)}>
            {step === 0 ? "Skip to free play" : "Back"}
          </button>
          {step > 0 ? <button type="button" className="fr-ghost fr-skip" onClick={onClose}>Skip tour</button> : null}
          {step === 3 ? (
            <button type="button" className="fr-secondary" onClick={onBegin}>Start Step 1: Meet Middle C</button>
          ) : null}
          {step === 0 ? <button type="button" className="fr-primary fr-first" onClick={onBegin}>Start my first lesson</button> : null}
          {last ? (
            <button type="button" className="fr-primary" onClick={onClose}>Start playing</button>
          ) : (
            <button type="button" className={step === 0 ? "fr-secondary" : "fr-primary"} onClick={next}>
              {step === 0 ? "Show me the basics" : step === 3 ? "Next: see the screens" : "Next"}
            </button>
          )}
        </footer>
        <p className="first-run-tip">Tip: you can reopen this tour any time from Help in the header.</p>
      </div>
    </div>
  );
}
