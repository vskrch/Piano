import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { io, loadGraphModel, setBackend } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import {
  applyEffects,
  damperReleaseSec,
  DEFAULT_EFFECTS,
  energy,
  impulseSamples,
  softLimit,
  sympatheticResonanceGain,
  velocityBrightnessHz,
} from "../../src/engine/dsp";
import { decodeWav } from "../../src/engine/decode";
import {
  activeRangeAssets,
  buildZoneIndex,
  resolveAttack,
  resolveAttackIndexed,
  validateManifest,
} from "../../src/packs/manifest";
import { BEGINNER_LESSONS } from "../../src/learn/lessons";
import { PracticeCoach } from "../../src/learn/coach";
import {
  assignFingering,
  detectKeySignature,
  fftRadix2,
  recognizeChord,
  synthesizeDemoMelodyPcm,
  transcribeAudioPcm,
} from "../../src/learn/transcribe";
import { extractYouTubeId } from "../../src/learn/youtube";
import { probeMediaDuration } from "../../src/learn/songAnalysis";
import { MODEL_PATH, transcribeWithModel } from "../../src/learn/modelTranscription";

describe("Loop 1 · Audio realism & engine performance", () => {
  it("skips the media probe outside a browser instead of touching missing DOM APIs", async () => {
    expect(await probeMediaDuration(new File([new Uint8Array([1, 2, 3])], "tiny.wav", { type: "audio/wav" }))).toBeNull();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("reads container duration and releases the object URL without decoding", async () => {
    const revoke = vi.fn();
    vi.stubGlobal("document", {});
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:probe", revokeObjectURL: revoke });
    class FakeAudio {
      preload = "";
      duration = 123.5;
      onloadedmetadata: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onloadedmetadata?.());
      }
      removeAttribute() {}
      load() {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    const file = new File([new Uint8Array([1])], "song.mp3", { type: "audio/mpeg" });
    expect(await probeMediaDuration(file)).toBe(123.5);
    expect(revoke).toHaveBeenCalledWith("blob:probe");
  });

  it("returns null when metadata fails or times out", async () => {
    vi.stubGlobal("document", {});
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:probe", revokeObjectURL: () => undefined });
    class BrokenAudio {
      preload = "";
      duration = 0;
      onloadedmetadata: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
      removeAttribute() {}
      load() {}
    }
    vi.stubGlobal("Audio", BrokenAudio);
    expect(await probeMediaDuration(new File([new Uint8Array([1])], "broken.mp3"))).toBeNull();
  });

  it("velocityBrightnessHz increases monotonically with velocity and respects register", () => {
    const pp = velocityBrightnessHz(16, 60);
    const mf = velocityBrightnessHz(72, 60);
    const ff = velocityBrightnessHz(127, 60);
    expect(pp).toBeLessThan(mf);
    expect(mf).toBeLessThan(ff);
    expect(pp).toBeGreaterThanOrEqual(1100);
    expect(ff).toBeLessThanOrEqual(20000);
  });

  it("damperReleaseSec weights bass slower than treble and keeps top register shimmering", () => {
    const bass = damperReleaseSec(36);
    const mid = damperReleaseSec(60);
    const treble = damperReleaseSec(84);
    const undampedTop = damperReleaseSec(92);
    expect(bass).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(treble);
    expect(undampedTop).toBeGreaterThan(treble);
  });

  it("concert hall impulse has asymmetric stereo reflections and high-frequency damping", () => {
    const ir = impulseSamples("hall", 48000);
    // Stereo decorrelation: L and R differ in early reflections and tail
    let diffEnergy = 0;
    for (let i = 1; i < 6000; i++) diffEnergy += (ir.left[i]! - ir.right[i]!) ** 2;
    expect(diffEnergy).toBeGreaterThan(0.01);

    // High-frequency content decays faster in late tail than early tail
    const hfRatio = (buf: Float32Array, start: number, len: number) => {
      let hf = 0;
      let tot = 0;
      for (let i = start + 1; i < start + len; i++) {
        const d = buf[i]! - buf[i - 1]!;
        hf += d * d;
        tot += buf[i]! * buf[i]!;
      }
      return tot > 0 ? hf / tot : 0;
    };
    const earlyHf = hfRatio(ir.left, 2000, 4096);
    const lateHf = hfRatio(ir.left, 48000, 4096);
    expect(lateHf).toBeLessThan(earlyHf);
  });

  it("softLimit preserves clean headroom below 0.85 and prevents clipping above 1.0", () => {
    expect(softLimit(0.5)).toBe(0.5);
    expect(softLimit(-0.8)).toBe(-0.8);
    expect(softLimit(2.5)).toBeLessThan(1.0);
    expect(softLimit(2.5)).toBeGreaterThan(0.95);
    expect(softLimit(-3.0)).toBeGreaterThan(-1.0);
  });

  it("sympathetic resonance activates only when sustain pedal is down and stereo chorus adds wet energy", () => {
    expect(sympatheticResonanceGain(false, 6)).toBe(0);
    expect(sympatheticResonanceGain(true, 6)).toBeGreaterThan(0.05);
    const l = new Float32Array(2048);
    const r = new Float32Array(2048);
    for (let i = 0; i < l.length; i++) {
      const s = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 48000);
      l[i] = s;
      r[i] = s;
    }
    const chorused = applyEffects(l, r, { ...DEFAULT_EFFECTS, reverb: "off", chorus: "chorus1", chorusDepth: 0.5 }, 48000);
    expect(energy(chorused.left)).toBeGreaterThan(0);
    // Stereo L/R decorrelation from quadrature LFO phases
    let stereoDiff = 0;
    for (let i = 0; i < l.length; i++) stereoDiff += Math.abs(chorused.left[i]! - chorused.right[i]!);
    expect(stereoDiff).toBeGreaterThan(1);
  });

  it("ZoneIndex matches resolveAttack across all 61 keys and activeRangeAssets prunes out-of-range assets", () => {
    const development = resolve("public/packs/dev-grand/manifest.json");
    const man = validateManifest(JSON.parse(readFileSync(resolve("public/packs/practice-grand/manifest.json"), "utf8")));
    const idx = buildZoneIndex(man);
    for (let key = 36; key <= 96; key++) {
      for (const vel of [1, 48, 96, 127]) {
        expect(resolveAttackIndexed(idx, key, vel).id).toBe(resolveAttack(man, key, vel).id);
      }
    }
    if (existsSync(development)) {
      const full = validateManifest(JSON.parse(readFileSync(development, "utf8")));
      const active = activeRangeAssets(full);
      expect(active.length).toBeLessThan(Object.keys(full.assets).length);
      expect(active.length).toBeGreaterThan(200);
    }
  });

  it("ships the attributed stereo grand with verified assets, four layers per key and a limited footprint", () => {
    const pack = "public/packs/practice-grand";
    const manifest = validateManifest(JSON.parse(readFileSync(`${pack}/manifest.json`, "utf8")));
    const index = buildZoneIndex(manifest);
    expect(manifest.development_only).toBe(true);
    expect(manifest.grant).toBe("CC-BY-3.0-Salamander");
    expect(readFileSync(`${pack}/NOTICE.txt`, "utf8")).toContain("Alexander Holm");
    expect(activeRangeAssets(manifest)).toHaveLength(Object.keys(manifest.assets).length);
    for (let midi = 36; midi <= 96; midi++) {
      const assets = new Set(Array.from({ length: 127 }, (_, i) => resolveAttackIndexed(index, midi, i + 1).asset));
      expect(assets.size).toBe(4);
    }
    let bytes = 0;
    for (const [name, asset] of Object.entries(manifest.assets)) {
      const sample = readFileSync(`${pack}/samples/${name}`);
      expect(sample.length).toBe(asset.bytes);
      expect(asset.channels).toBe(2);
      expect(createHash("sha256").update(sample).digest("hex")).toBe(asset.sha256);
      bytes += asset.bytes;
    }
    expect(bytes).toBeLessThan(45_000_000);
  });
});

describe("Loop 2 · Beginner piano teaching steps & interactive coach", () => {
  it("provides 6 progressive brand-new learner lessons with valid 61-key MIDI notes and finger cues", () => {
    expect(BEGINNER_LESSONS.length).toBe(6);
    for (const lesson of BEGINNER_LESSONS) {
      expect(lesson.acts.length).toBeGreaterThanOrEqual(2);
      expect(lesson.steps.length).toBeGreaterThanOrEqual(8);
      for (const step of lesson.steps) {
        expect(step.notes.length).toBeGreaterThan(0);
        expect(step.cues.length).toBe(step.notes.length);
        for (const c of step.cues) {
          expect(c.midi).toBeGreaterThanOrEqual(36);
          expect(c.midi).toBeLessThanOrEqual(96);
          expect(c.finger).toBeGreaterThanOrEqual(1);
          expect(c.finger).toBeLessThanOrEqual(5);
        }
      }
    }
  });

  it("PracticeCoach waits on wrong keys with directional hints, handles multi-note chords, and loops acts", () => {
    const chordLesson = BEGINNER_LESSONS.find((l) => l.id === "step-5-pop-chords")!;
    const coach = new PracticeCoach(chordLesson);
    expect(coach.currentStep()?.notes).toEqual([60, 64, 67]);

    // Wrong note gives friendly hint
    const wrong = coach.onNotePlayed(58);
    expect(wrong.matched).toBe(false);
    expect(wrong.advanced).toBe(false);
    expect(wrong.snapshot.feedback).toMatch(/higher/);
    expect(wrong.snapshot.misses).toBe(1);

    // Partial chord match waits for remaining notes
    const p1 = coach.onNotePlayed(60);
    expect(p1.matched).toBe(true);
    expect(p1.advanced).toBe(false);
    const p2 = coach.onNotePlayed(64);
    expect(p2.advanced).toBe(false);
    const p3 = coach.onNotePlayed(67);
    expect(p3.advanced).toBe(true);
    expect(p3.snapshot.stepIndex).toBe(1);
    expect(p3.snapshot.hits).toBe(1);

    // Select Act 1 with loop
    const step1 = BEGINNER_LESSONS[0]!;
    coach.setProgram(step1, 1);
    coach.setLoopAct(true);
    const act1 = step1.acts[1]!;
    for (let i = act1.stepStart; i < act1.stepEnd; i++) {
      for (const midi of step1.steps[i]!.notes) coach.onNotePlayed(midi);
    }
    expect(coach.snapshot().completed).toBe(false);
    expect(coach.snapshot().stepIndex).toBe(act1.stepStart);
  });
});

describe("Loop 3 · MP3/Audio DSP transcription, Act Map, Chords & YouTube parser", () => {
  it("radix-2 FFT peaks at exact sine bin", () => {
    const n = 1024;
    const bin = 32;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * bin * i) / n);
    fftRadix2(re, im);
    let maxK = 0;
    let maxMag = 0;
    for (let k = 1; k < n / 2; k++) {
      const m = Math.hypot(re[k]!, im[k]!);
      if (m > maxMag) {
        maxMag = m;
        maxK = k;
      }
    }
    expect(maxK).toBe(bin);
  });

  it("accurately transcribes demo melody PCM into tones, key, chords, Act Map and Keys Steps", () => {
    const { pcm, expectedNotes } = synthesizeDemoMelodyPcm(22050);
    const result = transcribeAudioPcm(pcm, 22050, { title: "Demo Song", source: "audio" });

    expect(result.tones.length).toBeGreaterThanOrEqual(10);
    expect(result.program.acts.length).toBeGreaterThanOrEqual(1);
    expect(result.program.steps.length).toBeGreaterThanOrEqual(10);
    expect(result.summary.keySignature).toBe("C Major");
    expect(result.summary.bpm).toBeGreaterThanOrEqual(60);
    expect(result.summary.bpm).toBeLessThanOrEqual(180);

    // Check high pitch accuracy against expected melody notes
    const detectedSet = new Set(result.tones.map((t) => t.midi));
    const expectedUnique = [...new Set(expectedNotes)];
    const hitCount = expectedUnique.filter((m) => detectedSet.has(m)).length;
    expect(hitCount / expectedUnique.length).toBeGreaterThanOrEqual(0.95);

    // Every generated step has valid 61-key MIDI and fingerings
    for (const step of result.program.steps) {
      expect(step.cues.length).toBe(step.notes.length);
      for (const c of step.cues) {
        expect(c.midi).toBeGreaterThanOrEqual(36);
        expect(c.midi).toBeLessThanOrEqual(96);
        expect(c.finger).toBeGreaterThanOrEqual(1);
        expect(c.finger).toBeLessThanOrEqual(5);
      }
    }
  });

  it("recognizes major/minor chords, detects keys, and assigns ergonomic fingerings", () => {
    expect(recognizeChord([60, 64, 67])).toBe("C");
    expect(recognizeChord([57, 60, 64])).toBe("Am");
    expect(recognizeChord([55, 59, 62])).toBe("G");
    expect(recognizeChord([53, 57, 60])).toBe("F");

    const key = detectKeySignature([
      { midi: 60, note: "C4", hz: 261.6, startMs: 0, endMs: 500, durationMs: 500, velocity: 90, confidence: 0.9 },
      { midi: 64, note: "E4", hz: 329.6, startMs: 500, endMs: 1000, durationMs: 500, velocity: 90, confidence: 0.9 },
      { midi: 67, note: "G4", hz: 392.0, startMs: 1000, endMs: 1500, durationMs: 500, velocity: 90, confidence: 0.9 },
      { midi: 65, note: "F4", hz: 349.2, startMs: 1500, endMs: 2000, durationMs: 500, velocity: 90, confidence: 0.9 },
    ]);
    expect(key).toBe("C Major");

    const f = assignFingering([48, 60, 64, 67]);
    expect(f.cues.some((c) => c.hand === "LH" && c.midi === 48)).toBe(true);
    expect(f.cues.some((c) => c.hand === "RH" && c.midi === 67)).toBe(true);

    const lowChord = assignFingering([48, 52, 55]);
    expect(lowChord.cues.every((c) => c.hand === "LH")).toBe(true);

    const nonFinite = assignFingering([Number.POSITIVE_INFINITY]);
    expect(nonFinite.cues).toHaveLength(1);
    expect(nonFinite.cues[0]!.midi).toBe(60);
  });

  it("recovers sampled grand events including a repeated note with the shipped model", async () => {
    const pack = "public/packs/practice-grand";
    const manifest = validateManifest(JSON.parse(readFileSync(`${pack}/manifest.json`, "utf8")));
    const notes = [[48], [54], [60], [60], [66], [72], [78], [84], [60, 64, 67], [60, 72]];
    const rate = 22_050;
    const stride = Math.round(rate * 0.75);
    const pcm = new Float32Array(stride * notes.length);
    for (const [i, chord] of notes.entries()) {
      for (const midi of chord) {
        const zone = resolveAttack(manifest, midi, 72);
        const wav = new Uint8Array(readFileSync(`${pack}/samples/${zone.asset}`));
        const sample = decodeWav(wav.buffer).channels[0]!;
        const playback = 2 ** ((midi - zone.root) / 12) * 32_000 / rate;
        for (let frame = 0; frame < rate * 0.45; frame++) {
          const fade = Math.min(1, (rate * 0.45 - frame) / (rate * 0.08));
          const index = i * stride + frame;
          pcm[index] = pcm[index]! + sample[Math.round(frame * playback)]! * fade / Math.sqrt(chord.length);
        }
      }
    }
    const path = `public${MODEL_PATH}`;
    const modelData = JSON.parse(readFileSync(path, "utf8"));
    const weights = new Uint8Array(readFileSync(resolve(path, "../group1-shard1of1.bin")));
    setWasmPaths(resolve("node_modules/@tensorflow/tfjs-backend-wasm/dist") + "/");
    setThreadsCount(1);
    expect(await setBackend("wasm")).toBe(true);
    const graph = await loadGraphModel(io.fromMemory({
      modelTopology: modelData.modelTopology,
      weightSpecs: modelData.weightsManifest[0].weights,
      weightData: weights.buffer,
    }));
    try {
      // Basic Pitch alone: a solo piano has no voice to separate.
      const detected = transcribeWithModel(pcm, "Sampled grand", { notes: graph, separator: null, pitch: null, vocalError: null }, () => undefined);
      expect(detected.program.steps.map((step) => step.notes)).toEqual(notes);
      const detectedNotes = detected.tones.map((tone) => tone.midi);
      expect(detectedNotes, JSON.stringify(detected.tones.slice(-6))).toEqual(notes.flat());
      expect(detected.program.steps.every((step, i) => Math.abs(step.startMs - i * 750) < 50)).toBe(true);
    } finally {
      graph.dispose();
    }
  }, 30_000);

  it("validates YouTube URLs strictly and rejects malformed/injection inputs", () => {
    expect(extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://youtu.be/dQw4w9WgXcQ?t=12")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubeId("https://www.youtube.com/channel?v=dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubeId("https://example.com@youtu.be/dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubeId("https://youtu.be/dQw4w9WgXcQ/extra")).toBeNull();
    expect(extractYouTubeId("dQw4w9WgXcQ; rm -rf /")).toBeNull();
    expect(extractYouTubeId("")).toBeNull();
  });
});
