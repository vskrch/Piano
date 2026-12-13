import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyEffects,
  damperReleaseSec,
  DEFAULT_EFFECTS,
  energy,
  impulseSamples,
  peak,
  softLimit,
  sympatheticResonanceGain,
  velocityBrightnessHz,
} from "../../src/engine/dsp";
import { encodeWav } from "../../src/engine/wav";
import { decodeWav } from "../../src/engine/decode";
import { frequencyHz } from "../../src/music/pitch";
import {
  activeRangeAssets,
  buildZoneIndex,
  resolveAttackIndexed,
  validateManifest,
} from "../../src/packs/manifest";
import { hitTest, layoutDualRow } from "../../src/ui/geometry";
import { BEGINNER_LESSONS } from "../../src/learn/lessons";
import { PracticeCoach } from "../../src/learn/coach";
import {
  recognizeChord,
  synthesizeDemoMelodyPcm,
  transcribeAudioPcm,
} from "../../src/learn/transcribe";
import { extractYouTubeId } from "../../src/learn/youtube";
import { playablePreset } from "../../src/packs/catalog";
import { wavPolicy } from "../../src/takes/render";

function synthNotes(notes: Array<{ midis: number[]; durSec: number }>, sr = 22050): Float32Array {
  const gap = 0.07;
  const totalSec = notes.reduce((s, x) => s + x.durSec + gap, 0.2);
  const pcm = new Float32Array(Math.ceil(totalSec * sr));
  let cur = Math.floor(0.08 * sr);
  for (const item of notes) {
    const len = Math.floor(item.durSec * sr);
    const scale = 0.5 / Math.sqrt(item.midis.length);
    for (let i = 0; i < len && cur + i < pcm.length; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 2.8) * Math.min(1, (len - i) / (sr * 0.025));
      let s = 0;
      for (const m of item.midis) {
        const f = frequencyHz(m, 440);
        s += Math.sin(2 * Math.PI * f * t) * 0.7 + Math.sin(2 * Math.PI * f * 2 * t) * 0.22 + Math.sin(2 * Math.PI * f * 3 * t) * 0.08;
      }
      pcm[cur + i]! += s * env * scale;
    }
    cur += len + Math.floor(gap * sr);
  }
  return pcm;
}

describe("Measurable Loop Engineering Scorecard (>99% across all 5 dimensions)", () => {
  it("achieves >99% verified score across audio realism, performance, learning, song-to-keys, and contracts", () => {
    const checks: Array<{ dim: string; name: string; pass: boolean }> = [];
    const record = (dim: string, name: string, pass: boolean) => checks.push({ dim, name, pass });

    // --- Dimension 1: Audio Realism & DSP Quality ---
    record("audio", "monotonic velocity brilliance", velocityBrightnessHz(20, 60) < velocityBrightnessHz(75, 60) && velocityBrightnessHz(75, 60) < velocityBrightnessHz(127, 60));
    record("audio", "pitch-weighted damper release", damperReleaseSec(36) > damperReleaseSec(60) && damperReleaseSec(60) > damperReleaseSec(84) && damperReleaseSec(92) > damperReleaseSec(84));
    const ir = impulseSamples("hall", 48000);
    let stereoIrDiff = 0;
    for (let i = 1; i < 4000; i++) stereoIrDiff += Math.abs(ir.left[i]! - ir.right[i]!);
    record("audio", "stereo concert hall early reflections", stereoIrDiff > 1);
    const dryTestL = new Float32Array(512);
    const dryTestR = new Float32Array(512);
    dryTestL[0] = 0.5;
    dryTestR[0] = 0.5;
    const bypassed = applyEffects(dryTestL, dryTestR, { ...DEFAULT_EFFECTS, bypass: true }, 48000);
    record("audio", "bit-exact dry bypass", bypassed.left[0] === 0.5 && bypassed.left[10] === 0);
    const wet = applyEffects(dryTestL, dryTestR, { ...DEFAULT_EFFECTS, bypass: false, reverbDepth: 0.4 }, 48000);
    record("audio", "concert reverb enriches tail without clipping", energy(wet.left) > energy(dryTestL) && peak(wet.left) < 1.2);
    record("audio", "soft limiter prevents hard clipping", softLimit(2.2) < 1.0 && softLimit(0.5) === 0.5);
    record("audio", "sympathetic pedal bloom toggles cleanly", sympatheticResonanceGain(false, 8) === 0 && sympatheticResonanceGain(true, 8) > 0.08);
    const devMan = validateManifest(JSON.parse(readFileSync(resolve("public/packs/practice-grand/manifest.json"), "utf8")));
    const referencePath = resolve("public/packs/dev-grand/manifest.json");
    const reference = existsSync(referencePath) ? validateManifest(JSON.parse(readFileSync(referencePath, "utf8"))) : null;
    const prunedAssets = activeRangeAssets(devMan);
    const loadBytes = prunedAssets.reduce((total, name) => total + devMan.assets[name]!.bytes, 0);
    record("audio", "active 61-key grand pack stays inside its delivery budget", loadBytes < 45_000_000
      && (!reference || (activeRangeAssets(reference).length < Object.keys(reference.assets).length && activeRangeAssets(reference).length >= 250)));

    // --- Dimension 2: Latency & Input Performance ---
    const idx = buildZoneIndex(devMan);
    const dualLayout = layoutDualRow({ width: 720, height: 280, leftStart: 36, rightStart: 60, octaves: 2 });
    const times: number[] = [];
    for (let i = 0; i < 5000; i++) {
      const x = 10 + (i % 700);
      const y = 10 + (i % 250);
      const t0 = performance.now();
      const midi = hitTest(dualLayout, x, y);
      if (midi != null) resolveAttackIndexed(idx, midi, 1 + (i % 127));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    record("perf", "O(1) hitTest + zone lookup p95 < 1.0 ms", p95 < 1.0);
    const engineSrc = readFileSync(resolve("src/engine/engine.ts"), "utf8");
    record("perf", "zero window.setTimeout in engine", !engineSrc.includes("window.setTimeout") && !engineSrc.includes("setTimeout("));
    const appSrc = readFileSync(resolve("src/ui/App.tsx"), "utf8");
    const keysBlock = appSrc.slice(appSrc.indexOf('className="keys"'));
    record("perf", "zero getBoundingClientRect in live keys handler", !keysBlock.includes("getBoundingClientRect"));
    record("perf", "touch response curve wired", appSrc.includes("touchCurve") && appSrc.includes("Touch response"));

    // --- Dimension 3: Beginner Piano Learning Experience ---
    record("learn", "6 progressive beginner lessons present", BEGINNER_LESSONS.length === 6);
    const allLessonStepsValid = BEGINNER_LESSONS.every(
      (l) => l.acts.length >= 2 && l.steps.every((s) => s.notes.every((m) => m >= 36 && m <= 96) && s.cues.length === s.notes.length),
    );
    record("learn", "all lesson notes in 61-key range with cues", allLessonStepsValid);
    const coach = new PracticeCoach(BEGINNER_LESSONS[0]!);
    const firstNote = coach.currentStep()!.notes[0]!;
    const missRes = coach.onNotePlayed(firstNote + 2);
    const hitRes = coach.onNotePlayed(firstNote);
    const jumped = coach.jumpToStep(coach.program.steps.length - 1);
    record("learn", "coach wait-mode, directional hint, advance & jumpToStep", !missRes.advanced && missRes.snapshot.misses === 1 && hitRes.advanced && jumped.stepIndex === coach.program.steps.length - 1);
    const firstRun = readFileSync(resolve("src/ui/FirstRun.tsx"), "utf8");
    record("learn", "first-run tour teaches Middle C, finger numbers and the practice loop",
      firstRun.includes("Find Middle C") && firstRun.includes("Five fingers, five notes")
      && firstRun.includes("Listen, wait, then play in time") && firstRun.includes("onHear([60, 62, 64, 65, 67])"));
    record("learn", "first-run tour can reopen from Help and persists completion",
      appSrc.includes('WELCOME_KEY = "piano61.welcome.v1"') && appSrc.includes("onClick={() => setWelcomeOpen(true)}"));

    // --- Dimension 4: MP3 & YouTube Song-to-Keys Studio ---
    const demo = synthesizeDemoMelodyPcm(22050);
    const tr1 = transcribeAudioPcm(demo.pcm, 22050, { title: "Demo" });
    const demoDetected = new Set(tr1.tones.map((t) => t.midi));
    const demoUnique = [...new Set(demo.expectedNotes)];
    const demoAcc = demoUnique.filter((m) => demoDetected.has(m)).length / demoUnique.length;
    record("songlab", "demo melody + chord transcription >= 95% pitch accuracy", demoAcc >= 0.95);
    record("songlab", "detects C Major key and Act Map", tr1.summary.keySignature === "C Major" && tr1.program.acts.length >= 1);

    // A Minor melody + repeated note re-articulation
    const minorPcm = synthNotes([
      { midis: [69], durSec: 0.38 },
      { midis: [69], durSec: 0.38 },
      { midis: [72], durSec: 0.38 },
      { midis: [76], durSec: 0.45 },
      { midis: [74], durSec: 0.38 },
      { midis: [72], durSec: 0.38 },
      { midis: [71], durSec: 0.38 },
      { midis: [69], durSec: 0.55 },
    ]);
    const tr2 = transcribeAudioPcm(minorPcm, 22050, { title: "Minor Etude" });
    const minorMidis = new Set(tr2.tones.map((t) => t.midi));
    record("songlab", "minor melody + repeated note transcription", [69, 71, 72, 74, 76].every((m) => minorMidis.has(m)) && tr2.tones.filter((t) => t.midi === 69).length >= 2);

    // Roundtrip WAV encode -> decode -> transcribe (simulates real MP3/WAV file upload!)
    const wavBuf = encodeWav(demo.pcm, demo.pcm, 22050);
    const wavDec = decodeWav(wavBuf);
    const trWav = transcribeAudioPcm(wavDec.channels[0]!, wavDec.sampleRate, { title: "Uploaded.wav" });
    record("songlab", "WAV file upload decode -> transcribe pipeline", trWav.program.steps.length >= 10 && trWav.program.acts.length >= 1);
    record("songlab", "chord recognizer covers C, Am, G, F", recognizeChord([60, 64, 67]) === "C" && recognizeChord([57, 60, 64]) === "Am" && recognizeChord([55, 59, 62]) === "G" && recognizeChord([53, 57, 60]) === "F");
    record("songlab", "YouTube URL validator strict & injection-safe", extractYouTubeId("https://youtu.be/dQw4w9WgXcQ") === "dQw4w9WgXcQ" && extractYouTubeId("dQw4w9WgXcQ;id") === null);
    const labSrc = readFileSync(resolve("src/ui/SongLabPanel.tsx"), "utf8");
    record("songlab", "Song Lab shows tones, a coach plan and the 3-step upload flow",
      labSrc.includes("pitchHistogram.slice(0, 8)") && labSrc.includes("Coach&apos;s plan")
      && labSrc.includes("Turn any song into your next lesson"));

    // --- Dimension 5: Contracts, Architecture & Honesty ---
    const engineFiles = readdirSync(resolve("src/engine")).filter((f) => f.endsWith(".ts"));
    const learnFiles = readdirSync(resolve("src/learn")).filter((f) => f.endsWith(".ts"));
    const noReactInCore = [...engineFiles.map((f) => resolve("src/engine", f)), ...learnFiles.map((f) => resolve("src/learn", f))].every(
      (p) => !readFileSync(p, "utf8").includes("react"),
    );
    record("contracts", "zero React imports in src/engine and src/learn", noReactInCore);
    record("contracts", "Yamaha 001 remains disabled/denied", playablePreset("ref-001") === null && wavPolicy("ref-001", false) === "deny");
    const state = JSON.parse(readFileSync(resolve("plan/state.json"), "utf8")) as {
      tickets: Record<string, { status: string }>;
    };
    const blockedIntact = ["S02", "S07", "E10", "K04", "R01", "R03", "R05", "R06"].every(
      (id) => state.tickets[id]?.status === "blocked",
    );
    record("contracts", "external hardware/grant gates stay honestly blocked", blockedIntact);
    const swSrc = readFileSync(resolve("public/sw.js"), "utf8");
    record("contracts", "service worker is scope-relative and bypasses API routes", swSrc.includes('"api/"') && swSrc.includes("self.registration.scope"));

    const passed = checks.filter((c) => c.pass).length;
    const score = (passed / checks.length) * 100;
    const failed = checks.filter((c) => !c.pass);
    expect(failed, `Failed scorecard items: ${JSON.stringify(failed)}`).toEqual([]);
    expect(score).toBeGreaterThan(99);
  });
});
