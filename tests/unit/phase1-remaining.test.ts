import { describe, expect, it } from "vitest";
import { applyEffects, DEFAULT_EFFECTS, energy, impulseSamples, peak } from "../../src/engine/dsp";
import { clicksInWindow, countInEnd, medianTap, TapTempo } from "../../src/clock/metronome";
import { AudioScheduler } from "../../src/clock/scheduler";
import { playablePreset, searchPresets } from "../../src/packs/catalog";
import { MemoryStore } from "../../src/offline/store";
import { activePointer, stagePack } from "../../src/offline/install";
import { cannotEvictTakes, quotaDecision } from "../../src/offline/quota";
import { UpdateGate } from "../../src/offline/update";
import { MidiFifo, parseMidiMessage } from "../../src/input/midi";
import { TakeJournal, writeSmf, smfLossWarnings } from "../../src/takes/journal";
import { parseSmf } from "../../src/takes/smf";
import { reconstructAt, ReplayEngine } from "../../src/takes/replay";
import { deleteTake, exportProject, importProject, listTakes, saveTake } from "../../src/takes/projects";
import { decodeWav } from "../../src/engine/decode";
import { validateManifest } from "../../src/packs/manifest";
import { renderTakeOffline, wavPolicy } from "../../src/takes/render";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("C03 effects", () => {
  it("impulse has a decaying tail and bypass nulls dry", () => {
    const ir = impulseSamples("hall", 48000);
    expect(ir.left.length).toBeGreaterThan(1000);
    expect(Math.abs(ir.left[ir.left.length - 1]!)).toBeLessThan(Math.abs(ir.left[0]!));
    const left = new Float32Array(256);
    const right = new Float32Array(256);
    left[0] = 0.4;
    right[0] = 0.3;
    const dry = applyEffects(left, right, { ...DEFAULT_EFFECTS, bypass: true }, 48000);
    expect([...dry.left]).toEqual([...left]);
    const wet = applyEffects(left, right, { ...DEFAULT_EFFECTS, bypass: false, reverbDepth: 0.5 }, 48000);
    expect(energy(wet.left)).toBeGreaterThan(energy(left));
    expect(peak(wet.left)).toBeLessThan(2);
  });
});

describe("C04 presets", () => {
  it("unavailable 001 cannot play and search finds development pack", () => {
    expect(playablePreset("ref-001")).toBeNull();
    expect(playablePreset("dev-grand")?.packUrl).toBe("/packs/dev-grand");
    const hits = searchPresets("grand", null, new Set());
    expect(hits.some((p) => p.id === "dev-grand")).toBe(true);
    expect(hits.some((p) => p.id === "ref-001")).toBe(true);
  });
});

describe("C06 metronome", () => {
  it("covers meters, extremes, tap median and count-in", () => {
    expect(medianTap([0.5, 0.5, 0.5])).toBe(120);
    const tap = new TapTempo();
    expect(tap.tap(0)).toBeNull();
    expect(tap.tap(0.5)).toBe(120);
    const cfg = { bpm: 120, numerator: 4, denominator: 4, subdivision: 1, accent: true, level: 0.2, countInBars: 1 };
    const clicks = clicksInWindow(cfg, 0, 0, 2, true);
    expect(clicks[0]?.accent).toBe(true);
    expect(clicks.filter((c) => c.accent).length).toBeGreaterThan(0);
    const noAccent = clicksInWindow({ ...cfg, numerator: 0, accent: true }, 0, 0, 1, true);
    expect(noAccent.every((c) => !c.accent)).toBe(true);
    const six = clicksInWindow({ ...cfg, numerator: 6, denominator: 8, bpm: 11 }, 0, 0, 20, true);
    expect(six.length).toBeGreaterThan(2);
    expect(countInEnd(cfg, 0)).toBeCloseTo(2, 5);
    const sched = new AudioScheduler();
    const gen = sched.bump();
    const first = sched.replenish(cfg, 0, 0, gen);
    const again = sched.replenish(cfg, 0, 0, gen);
    expect(first.length).toBeGreaterThan(0);
    expect(again.filter((c) => c.time === first[0]?.time)).toHaveLength(0);
    sched.bump();
    expect(sched.replenish(cfg, 0, 0, gen)).toEqual([]);
  });
});

describe("O03-O05 storage", () => {
  it("interrupt keeps old pointer and bad hash cannot commit", async () => {
    const store = new MemoryStore();
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    await store.put("pointers", "active", { packId: "old", version: "1", cacheName: "old", digest: "x" });
    const fetcher = {
      get: async () => bytes,
    };
    await expect(
      stagePack({
        store,
        packId: "new",
        version: "2",
        files: [
          { url: "a", sha256: sha, bytes: 4 },
          { url: "b", sha256: sha, bytes: 4 },
        ],
        fetcher,
        interruptAfter: 1,
      }),
    ).rejects.toThrow("interrupted");
    expect((await activePointer(store))?.packId).toBe("old");
    await expect(
      stagePack({
        store,
        packId: "new",
        version: "2",
        files: [{ url: "a", sha256: "deadbeef", bytes: 4 }],
        fetcher,
      }),
    ).rejects.toThrow("hash mismatch");
    expect((await activePointer(store))?.packId).toBe("old");
    await stagePack({
      store,
      packId: "new",
      version: "2",
      files: [
        { url: "a", sha256: sha, bytes: 4 },
        { url: "b", sha256: sha, bytes: 4 },
      ],
      fetcher,
    });
    expect((await activePointer(store))?.packId).toBe("new");
  });

  it("quota deny and takes are never deleted by eviction policy", () => {
    expect(quotaDecision({ estimate: { usage: 90, quota: 100 }, needed: 20, pinnedBytes: 40 })).toBe("repair");
    expect(quotaDecision({ estimate: { usage: 10, quota: 100 }, needed: 20, pinnedBytes: 0 })).toBe("ok");
    expect(cannotEvictTakes()).toBe(true);
    const gate = new UpdateGate();
    expect(gate.request(2, false, false)).toBe("deferred");
    expect(gate.request(0, false, false)).toBe("waiting");
    expect(gate.apply(false)).toBe("idle");
    gate.request(0, false, false);
    expect(gate.apply(true)).toBe("applied");
    expect(gate.rollback()).toBe("idle");
    expect(gate.lastGood).toBe("A");
  });
});

describe("K08 MIDI", () => {
  it("velocity zero is release and FIFO pairs repeated notes", () => {
    const offs: number[] = [];
    parseMidiMessage(new Uint8Array([0x90, 60, 0]), "p1", {
      noteOn: () => undefined,
      noteOff: (n) => offs.push(n),
      pedal: () => undefined,
      disconnected: () => undefined,
    });
    expect(offs).toEqual([60]);
    const fifo = new MidiFifo();
    const a = fifo.attack("p1", 0, 60);
    const b = fifo.attack("p1", 0, 60);
    expect(fifo.release("p1", 0, 60)).toBe(a);
    expect(fifo.release("p1", 0, 60)).toBe(b);
    expect(fifo.release("p1", 0, 60)).toBeNull();
  });
});

describe("T01-T05 takes", () => {
  it("crash recovers committed chunks and pairing survives", () => {
    const j = new TakeJournal();
    j.chunkSize = 2;
    j.start("t1");
    j.append({ t: 0, kind: "on", tokenId: "a", note: 60, velocity: 90 });
    j.append({ t: 10, kind: "on", tokenId: "b", note: 64, velocity: 80 });
    j.append({ t: 20, kind: "off", tokenId: "a", note: 60 });
    const recovered = new TakeJournal().recover(j.chunks);
    expect(recovered.map((e) => e.serial)).toEqual([1, 2]);
    const state = reconstructAt(
      [
        { serial: 1, t: 0, kind: "on", tokenId: "a", note: 60 },
        { serial: 2, t: 5, kind: "pedal", value: 127 },
        { serial: 3, t: 10, kind: "off", tokenId: "a", note: 60 },
      ],
      12,
    );
    expect(state.pedal).toBe(true);
  });

  it("replay pause does not emit and SMF parses independently", () => {
    const events = [
      { serial: 1, t: 0, kind: "on" as const, tokenId: "a", note: 60, velocity: 96 },
      { serial: 2, t: 500, kind: "off" as const, tokenId: "a", note: 60 },
    ];
    const replay = new ReplayEngine();
    replay.start(events);
    replay.pause();
    expect(replay.advance(events, 1000, 0)).toEqual([]);
    const bytes = writeSmf(events, 120);
    const parsed = parseSmf(bytes);
    expect(parsed.format).toBe(0);
    expect(parsed.division).toBe(480);
    expect(parsed.tempoUs).toBe(500000);
    expect(parsed.notes[0]?.tick).toBe(0);
    expect(parsed.notes[0]?.note).toBe(60);
    expect(parsed.notes[1]?.tick).toBe(480);
    expect(smfLossWarnings({ certified: false, dual: true, split: false, a4Hz: 442 })[0]).toMatch(/001/);
  });

  it("project import rejects malformed files without overwrite", async () => {
    const store = new MemoryStore();
    await saveTake(store, {
      id: "keep",
      name: "Keep",
      created: 1,
      packId: "dev-grand",
      packVersion: "1",
      bpm: 120,
      events: [],
    });
    await expect(importProject(store, "{nope")).rejects.toThrow("malformed");
    expect((await listTakes(store)).map((t) => t.id)).toEqual(["keep"]);
    const json = exportProject(await listTakes(store));
    await importProject(store, json);
    expect((await listTakes(store)).length).toBe(2);
    await expect(deleteTake(store, "keep", false)).rejects.toThrow("confirmation");
    await deleteTake(store, "keep", true);
    expect((await listTakes(store)).some((t) => t.id === "keep")).toBe(false);
  });

  it("offline WAV has header, duration and denied yamaha route", () => {
    expect(wavPolicy("ref-001", false)).toBe("deny");
    const man = validateManifest(JSON.parse(readFileSync(resolve("public/packs/fixture-sine/manifest.json"), "utf8")));
    const samples = new Map();
    for (const name of Object.keys(man.assets)) {
      const wav = readFileSync(resolve("public/packs/fixture-sine/samples", name));
      samples.set(name, decodeWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength)));
    }
    const rendered = renderTakeOffline({
      manifest: man,
      samples,
      events: [
        { serial: 1, t: 0, kind: "on", tokenId: "a", note: 60, velocity: 96 },
        { serial: 2, t: 200, kind: "off", tokenId: "a", note: 60 },
      ],
      sampleRate: 48000,
      master: 0.5,
      a4Hz: 440,
      transpose: 0,
      effects: { ...DEFAULT_EFFECTS, bypass: true },
      maxBytes: 5_000_000,
    });
    const view = new DataView(rendered.wav);
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe("RIFF");
    expect(view.getUint16(22, true)).toBe(2);
    expect(rendered.durationSec).toBeGreaterThan(0.4);
    expect(rendered.peak).toBeLessThanOrEqual(1);
  });
});
