import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { forcedMissingFromSearch, missingApiMessages, probeCapabilities } from "../../src/diagnostics/capabilities";
import { centsOff, estimateHz } from "../../src/diagnostics/pitch";
import { rms, seamDeltaDb } from "../../src/diagnostics/seams";
import { decodeWav } from "../../src/engine/decode";
import { DEFAULT_EFFECTS } from "../../src/engine/dsp";
import { frequencyHz, playbackRate, soundingMidi } from "../../src/music/pitch";
import { resolveAttack, validateManifest } from "../../src/packs/manifest";
import { renderTakeOffline } from "../../src/takes/render";
import { TakeJournal } from "../../src/takes/journal";
import { ReplayEngine } from "../../src/takes/replay";
import { ReplayClock } from "../../src/takes/replayClock";
import { clicksInWindow } from "../../src/clock/metronome";
import { hitTest, layoutDualRow, layoutKeyboard } from "../../src/ui/geometry";
import { MidiFifo } from "../../src/input/midi";
import { wavPolicy } from "../../src/takes/render";

function loadFixture() {
  const man = validateManifest(JSON.parse(readFileSync(resolve("public/packs/fixture-sine/manifest.json"), "utf8")));
  const samples = new Map<string, ReturnType<typeof decodeWav>>();
  for (const name of Object.keys(man.assets)) {
    const wav = readFileSync(resolve("public/packs/fixture-sine/samples", name));
    samples.set(name, decodeWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength)));
  }
  return { man, samples };
}

function renderA4(a4Hz: number, transpose: number): Float32Array {
  const { man, samples } = loadFixture();
  const rendered = renderTakeOffline({
    manifest: man,
    samples,
    events: [
      { serial: 1, t: 0, kind: "on", tokenId: "a", note: 69, velocity: 96 },
      { serial: 2, t: 400, kind: "off", tokenId: "a", note: 69 },
    ],
    sampleRate: 48000,
    master: 0.4,
    a4Hz,
    transpose,
    effects: { ...DEFAULT_EFFECTS, bypass: true },
    maxBytes: 5_000_000,
  });
  const pcm = decodeWav(rendered.wav);
  return pcm.channels[0]!;
}

describe("F04 forced missing APIs", () => {
  it("query flags force actionable missing states without prompting", () => {
    expect(forcedMissingFromSearch("?forceMissing=audio,midi")).toEqual(["audio", "midi"]);
    // Probe must be safe in a non-browser process and report no audio there.
    expect(probeCapabilities().audioContext).toBe(false);
    const report = probeCapabilities(["audio", "pointer", "idb", "sw"]);
    expect(report.audioContext).toBe(false);
    expect(report.pointer).toBe(false);
    expect(report.indexedDB).toBe(false);
    const msgs = missingApiMessages(report);
    expect(msgs.some((m) => m.includes("Web Audio"))).toBe(true);
    expect(msgs.some((m) => m.includes("Pointer"))).toBe(true);
    expect(msgs.some((m) => m.includes("IndexedDB"))).toBe(true);
    expect(msgs.some((m) => m.includes("Service workers"))).toBe(true);
  });
});

describe("C01 / Q01 pitch renders", () => {
  it("A4 renders within 1 cent at 427, 440 and 453", () => {
    for (const a4 of [427, 440, 453]) {
      const samples = renderA4(a4, 0);
      const measured = estimateHz(samples.subarray(800, 800 + 8192), 48000, 300, 600);
      expect(measured).not.toBeNull();
      expect(Math.abs(centsOff(measured!, a4))).toBeLessThan(1);
    }
  });

  it("transpose ±12 semitones doubles or halves A4", () => {
    const up = estimateHz(renderA4(440, 12).subarray(800, 800 + 8192), 48000, 600, 1200);
    const down = estimateHz(renderA4(440, -12).subarray(800, 800 + 8192), 48000, 150, 400);
    expect(up).not.toBeNull();
    expect(down).not.toBeNull();
    expect(Math.abs(centsOff(up!, 880))).toBeLessThan(1);
    expect(Math.abs(centsOff(down!, 220))).toBeLessThan(1);
  });

  it("sounding pitch formula matches 0.2 Hz tune steps", () => {
    expect(frequencyHz(69, 427)).toBe(427);
    expect(frequencyHz(69, 440.2)).toBeCloseTo(440.2, 10);
    expect(playbackRate({ sounding: soundingMidi(69, 0, 0), root: 69, cents: 0, a4Hz: 453 })).toBeCloseTo(453 / 440, 10);
  });
});

describe("S05 pack coverage and seams", () => {
  it("fixture covers every key and velocity and records adjacent-key RMS deltas", () => {
    const { man, samples } = loadFixture();
    for (let key = 36; key <= 96; key++) {
      for (const vel of [1, 32, 64, 96, 127]) {
        const zone = resolveAttack(man, key, vel);
        expect(samples.has(zone.asset)).toBe(true);
      }
    }
    const deltas: number[] = [];
    for (let key = 36; key < 96; key++) {
      const a = samples.get(resolveAttack(man, key, 96).asset)!;
      const b = samples.get(resolveAttack(man, key + 1, 96).asset)!;
      deltas.push(seamDeltaDb(rms(a.channels[0]!, 0, 2048), rms(b.channels[0]!, 0, 2048)));
    }
    expect(deltas.length).toBe(60);
    expect(Math.max(...deltas.map(Math.abs))).toBeLessThan(12);
  });

  it("development compact pack covers 36-96 when present", () => {
    const path = resolve("public/packs/dev-grand/manifest.json");
    if (!existsSync(path)) return;
    const man = validateManifest(JSON.parse(readFileSync(path, "utf8")));
    expect(man.development_only).toBe(true);
    expect(man.label).toMatch(/Development sound/);
    let encoded = 0;
    let decoded = 0;
    for (const asset of Object.values(man.assets)) {
      encoded += asset.bytes;
      decoded += asset.frames * asset.channels * 4;
    }
    expect(Object.keys(man.assets).length).toBeGreaterThan(50);
    expect(encoded).toBeGreaterThan(10_000_000);
    expect(decoded).toBeGreaterThan(encoded);
    for (let key = 36; key <= 96; key++) {
      resolveAttack(man, key, 1);
      resolveAttack(man, key, 127);
    }
  });
});

describe("T01 T02 journal and replay clock", () => {
  it("relative take time survives origin subtraction", () => {
    const j = new TakeJournal();
    j.start("t", 1_000_000);
    j.append({ t: 1_000_040, kind: "on", tokenId: "a", note: 60, velocity: 90 });
    expect(j.events[0]?.t).toBe(40);
    const chunk = j.flush() ?? j.chunks[0];
    expect(chunk?.committed).toBe(true);
  });

  it("replay start does not dump the whole take and clock pauses", () => {
    const events = [
      { serial: 1, t: 0, kind: "on" as const, tokenId: "a", note: 60, velocity: 96 },
      { serial: 2, t: 500, kind: "off" as const, tokenId: "a", note: 60 },
    ];
    const replay = new ReplayEngine();
    replay.start(events);
    expect(replay.cursor).toBe(0);
    expect(replay.advance(events, 10, 0).map((e) => e.serial)).toEqual([1]);
    expect(replay.drainActive()).toEqual([["a", 60]]);
    replay.start([
      { serial: 1, t: 0, kind: "on", tokenId: "a", note: 60, velocity: 96 },
      { serial: 2, t: 500, kind: "off", tokenId: "a", note: 60 },
    ]);
    replay.advance(events, 1000, 0);
    expect(replay.drainActive()).toEqual([]);
    const clock = new ReplayClock();
    clock.start(1);
    expect(clock.timeMs(1.2)).toBeCloseTo(200, 6);
    clock.pause(1.2);
    expect(clock.timeMs(1.8)).toBeCloseTo(200, 6);
    clock.resume(1.8);
    expect(clock.timeMs(2.0)).toBeCloseTo(400, 6);
  });
});

describe("Q02 dual-row geometry", () => {
  it("hits both rows independently", () => {
    const layout = layoutDualRow({
      width: 720,
      height: 280,
      leftStart: 36,
      rightStart: 60,
      octaves: 2,
    });
    expect(layout.keys.some((k) => k.midi === 36)).toBe(true);
    expect(layout.keys.some((k) => k.midi === 84)).toBe(true);
    const top = layout.keys.find((k) => k.midi === 60 && !k.black)!;
    expect(hitTest(layout, top.rect.x + 4, top.rect.y + top.rect.h - 4)).toBe(60);
    const bottom = layout.keys.find((k) => k.midi === 36 && !k.black)!;
    expect(hitTest(layout, bottom.rect.x + 4, bottom.rect.y + bottom.rect.h - 4)).toBe(36);
  });

  it("single row still prefers black overlap", () => {
    const layout = layoutKeyboard({ width: 720, height: 240, startMidi: 48, endMidi: 72 });
    const black = layout.keys.find((k) => k.midi === 49)!;
    expect(hitTest(layout, black.rect.x + black.rect.w / 2, black.rect.h / 2)).toBe(49);
  });
});

describe("Q05 MIDI FIFO and Q07 metronome onsets", () => {
  it("disconnect-style FIFO clear returns both tokens", () => {
    const fifo = new MidiFifo();
    fifo.attack("p", 0, 60);
    fifo.attack("p", 0, 64);
    expect(fifo.clear().length).toBe(2);
  });

  it("10 minutes at 11 and 280 BPM match analytic click frames", () => {
    const sr = 48000;
    for (const bpm of [11, 280]) {
      const cfg = { bpm, numerator: 4, denominator: 4, subdivision: 1, accent: true, level: 0.2, countInBars: 0 };
      const clicks = clicksInWindow(cfg, 0, 0, 600, true);
      expect(clicks.length).toBeGreaterThan(10);
      const step = 60 / bpm;
      for (const c of clicks) {
        const frame = Math.round(c.time * sr);
        const analytic = Math.round(Math.round(c.time / step) * step * sr);
        expect(Math.abs(frame - analytic)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("Q10 denied identity route", () => {
  it("yamaha and certified-looking ids cannot WAV-export", () => {
    expect(wavPolicy("ref-001", false)).toBe("deny");
    expect(wavPolicy("yamaha-001", true)).toBe("deny");
  });
});
