// @vitest-environment jsdom
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { createElement, createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { PianoEngine } from "../../src/engine/engine";
import { arrangeSong } from "../../src/learn/arrange";
import FirstRun from "../../src/ui/FirstRun";
import { SongLabPanel } from "../../src/ui/SongLabPanel";
import { click, findButton, flushReact, installUiStubs, mountApp, mountElement } from "./helpers/uiHarness";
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
  it("achieves >99% verified score across audio realism, performance, learning, song-to-keys, and contracts", async () => {
    installUiStubs();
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
    const engine = new PianoEngine();
    const timerSpy = vi.spyOn(globalThis, "setTimeout");
    engine.setSettings({ master: 0.5 });
    engine.setEffects({ reverb: "off" });
    engine.snapshot();
    engine.stopClicks();
    engine.panic();
    engine.outputLatencyMs();
    const engineTimers = timerSpy.mock.calls.length;
    timerSpy.mockRestore();
    record("perf", "engine schedules on the audio clock without wall-clock timers", engineTimers === 0);
    sessionStorage.setItem("piano61.welcome.v1", "done");
    const perfApp = await mountApp();
    await flushReact();
    const layoutReads = vi.spyOn(Element.prototype, "getBoundingClientRect");
    perfApp.host.querySelector(".keys")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: 30 }));
    const liveLayoutReads = layoutReads.mock.calls.length;
    layoutReads.mockRestore();
    record("perf", "zero getBoundingClientRect in live keys handler", liveLayoutReads === 0);
    await click(findButton(perfApp.host, "Settings"));
    const touchSelect = perfApp.host.querySelector('select[aria-label="Touch response"]') as HTMLSelectElement | null;
    record("perf", "touch response curve wired", touchSelect != null && [...touchSelect.options].some((o) => o.value === "hard" && /Touch: Hard/.test(o.textContent ?? "")));
    perfApp.unmount();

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
    const tourHear = vi.fn();
    const tour = await mountElement(createElement(FirstRun, { onClose: vi.fn(), onBegin: vi.fn(), onHear: tourHear, audioAvailable: true }));
    const tourText: string[] = [];
    for (let i = 0; i < 30; i++) {
      tourText.push(tour.host.textContent ?? "");
      const next = [...tour.host.querySelectorAll("button")].find((b) => /^(Next|Show me the basics|Next:)/i.test(b.textContent?.trim() ?? ""));
      if (!next) break;
      await click(next);
    }
    tour.unmount();
    const preview = await mountElement(createElement(FirstRun, { onClose: vi.fn(), onBegin: vi.fn(), onHear: tourHear, audioAvailable: true }));
    await click(findButton(preview.host, "Show me the basics"));
    await click(findButton(preview.host, "Hear C–D–E–F–G"));
    const heardScale = tourHear.mock.calls.some((call) => JSON.stringify(call[0]) === JSON.stringify([60, 62, 64, 65, 67]));
    preview.unmount();
    const allTour = tourText.join("\n");
    record("learn", "first-run tour teaches Middle C, finger numbers and the practice loop",
      allTour.includes("Find Middle C") && allTour.includes("Five fingers, five notes") && allTour.includes("Listen, wait, then play in time") && heardScale);
    record("learn", "first-run tour explains Play, Learn, Song Lab and Settings and can reopen from Help",
      ["Play screen", "Learn Steps", "Song Lab", "Settings", "Hide settings", "Reset prefs"].every((s) => allTour.includes(s))
      && await (async () => {
        localStorage.clear();
        sessionStorage.clear();
        const fresh = await mountApp();
        await flushReact();
        const opened = fresh.host.querySelector('[role="dialog"]') != null;
        await click(findButton(fresh.host, "Skip to free play"));
        const persisted = sessionStorage.getItem("piano61.welcome.v1") === "done";
        await click(findButton(fresh.host, "Help"));
        await flushReact();
        const reopened = fresh.host.querySelector('[role="dialog"]') != null;
        await click(findButton(fresh.host, "Close tour"));
        const closed = fresh.host.querySelector('[role="dialog"]') == null;
        fresh.unmount();
        return opened && persisted && reopened && closed;
      })());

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
    const arranged = arrangeSong(tr1.program, tr1.tones, "melody", tr1.lead);
    const songControls = {
      mode: "wait", hand: "both", speed: 1, loop: false, running: false, result: null, advice: null, listenLabel: "Listen",
      onMode: vi.fn(), onHand: vi.fn(), onSpeed: vi.fn(), onToggleLoop: vi.fn(), onRestart: vi.fn(), onListen: vi.fn(),
      onStartTiming: vi.fn(), loopA: null, range: null, onLoopAB: vi.fn(),
    };
    const labBase = {
      review: false, setReview: vi.fn(), originalFile: null, originalAudio: createRef<HTMLAudioElement>(), onOriginalPlay: vi.fn(),
      onOriginalStop: vi.fn(), onOriginalSeek: vi.fn(), onPreview: vi.fn(), onRevise: vi.fn(), arrangement: "melody", originalAvailable: false,
      analyzing: false, analyzeMessage: null, analyzeProgress: null, analyzeError: null, judgement: null, playStep: null, controls: songControls,
      onArrangement: vi.fn(), onUploadFile: vi.fn(), onTranscribeLink: vi.fn(), onCancelAnalysis: vi.fn(), onRunSample: vi.fn(),
      onSelectAct: vi.fn(), onJumpStep: vi.fn(), onStepBy: vi.fn(), onExportMidi: vi.fn(),
    };
    const lab = await mountElement(createElement(SongLabPanel, { ...labBase, result: tr1, program: arranged, coach: new PracticeCoach(arranged).snapshot(), currentStep: arranged.steps[0] ?? null } as never));
    const labText = lab.host.textContent ?? "";
    const notePills = lab.host.querySelectorAll(".notes-group .pill.note").length;
    const expectedPills = Math.min(8, tr1.summary.pitchHistogram.length);
    const labEmpty = await mountElement(createElement(SongLabPanel, { ...labBase, result: null, program: null, coach: null, currentStep: null } as never));
    const emptyText = labEmpty.host.textContent ?? "";
    record("songlab", "Song Lab shows tones, a coach plan and the 3-step upload flow",
      notePills === expectedPills && expectedPills > 0 && labText.includes("Coach's plan") && labText.includes(`Est. ${tr1.summary.bpm} BPM`)
      && emptyText.includes("Turn any song into your next lesson") && emptyText.includes("1 · Add a song") && emptyText.includes("3 · Practise"));
    lab.unmount();
    labEmpty.unmount();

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
    const swSource = readFileSync(resolve("public/sw.js"), "utf8");
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    const installed: string[] = [];
    class SwRequest {
      url: string;
      method = "GET";
      mode = "cors";
      constructor(input: string) { this.url = String(input); }
    }
    class SwResponse {
      ok = true;
      clone() { return this; }
      static error() { return { ok: false }; }
    }
    const cache = {
      addAll: async (requests: SwRequest[]) => { installed.push(...requests.map((r) => r.url)); },
      put: async () => undefined,
      match: async () => undefined,
    };
    runInNewContext(swSource, {
      URL,
      Promise,
      console,
      Request: SwRequest,
      Response: SwResponse,
      caches: { open: async () => cache, keys: async () => [], delete: async () => true },
      fetch: async () => new SwResponse(),
      self: {
        registration: { scope: "https://example.test/Piano/" },
        location: { origin: "https://example.test" },
        clients: { claim: async () => undefined },
        skipWaiting: () => undefined,
        addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => { listeners.set(type, fn); },
      },
    });
    const installs: Promise<unknown>[] = [];
    listeners.get("install")!({ waitUntil: (p: Promise<unknown>) => { installs.push(p); } });
    await Promise.all(installs);
    let apiResponded = false;
    listeners.get("fetch")!({ request: new SwRequest("https://example.test/Piano/api/song"), respondWith: () => { apiResponded = true; }, waitUntil: () => undefined });
    let assetResponded = false;
    listeners.get("fetch")!({
      request: new SwRequest("https://example.test/Piano/assets/app.js"),
      respondWith: () => { assetResponded = true; },
      waitUntil: () => undefined,
    });
    record("contracts", "service worker is scope-relative and bypasses API routes",
      installed.length > 0 && installed.every((url) => url.startsWith("https://example.test/Piano/")) && installed.some((url) => url.endsWith("/Piano/index.html"))
      && !apiResponded && assetResponded);

    const passed = checks.filter((c) => c.pass).length;
    const score = (passed / checks.length) * 100;
    const failed = checks.filter((c) => !c.pass);
    expect(failed, `Failed scorecard items: ${JSON.stringify(failed)}`).toEqual([]);
    expect(score).toBeGreaterThan(99);
  });
});
