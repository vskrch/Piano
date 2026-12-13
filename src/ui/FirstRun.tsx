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

const STEPS = [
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
] as const;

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

        {!audioAvailable ? (
          <p className="first-run-note">This browser cannot produce sound. You can still follow the key and finger guide.</p>
        ) : null}

        <footer className="first-run-actions">
          <button type="button" className="fr-ghost" onClick={step === 0 ? onClose : () => setStep((s) => s - 1)}>
            {step === 0 ? "Skip to free play" : "Back"}
          </button>
          {last ? (
            <button type="button" className="fr-primary" onClick={onBegin}>Start Step 1: Meet Middle C</button>
          ) : (
            <button type="button" className="fr-primary" onClick={() => setStep((s) => s + 1)}>
              {step === 0 ? "Show me the basics" : "Next"}
            </button>
          )}
        </footer>
        <p className="first-run-tip">Tip: you can reopen this tour any time from Help in the header.</p>
      </div>
    </div>
  );
}
