import { afterEach, describe, expect, it, vi } from "vitest";
import { PianoEngine, UNDAMPED_FROM } from "../../src/engine/engine";
import { OFFLINE_LEAD_IN_SEC, renderOffline } from "../../src/engine/offline";
import { releaseNoiseGain, tableAt, tailTiming, zoneTimbre, zoneVelocityGain } from "../../src/engine/pcm";
import { softClip, softClipCurve } from "../../src/engine/dsp";
import { validateManifest, type PackManifest, type PackZone } from "../../src/packs/manifest";
import type { LoadedPack } from "../../src/packs/loader";
import { exportTakeWav, takeToSchedule } from "../../src/takes/render";
import { FakeBiquad, FakeBufferSource, FakeContext, FakeLiveContext, FakeOfflineContext } from "./helpers/fakeAudio";

const SR = 32000;

function zone(p: Partial<PackZone> & Pick<PackZone, "id" | "asset" | "lokey" | "hikey" | "root">): PackZone {
  return {
    lovel: 1, hivel: 127, cents: 0, gain_db: 0, amp_veltrack: 0, release_sec: 0.2, rt_decay: 6, pitch_keytrack: 100,
    trigger: "attack", loop_start: null, loop_end: null, offset: 0, ...p,
  };
}

const LOOPED = zone({
  id: "looped", asset: "a.wav", lokey: 36, hikey: UNDAMPED_FROM - 1, root: 60,
  loop_start: SR, loop_end: SR * 1.5, tail_start: SR * 0.9, tail_db_per_sec: 6, tail_knee_sec: 1, tail_db_per_sec_2: 2,
  vel_db: [-6, 0], shelf_hz: 1000, shelf_db: [-12, 0],
});

function manifest(): PackManifest {
  return {
    pack_id: "test-grand", version: "1", provider: "test", grant: "test", development_only: true, label: "Test",
    key_range: [36, 96],
    assets: {
      "a.wav": { sha256: "", bytes: 0, channels: 2, sample_rate: SR, frames: SR * 2 },
      "t.wav": { sha256: "", bytes: 0, channels: 2, sample_rate: SR, frames: SR },
      "r.wav": { sha256: "", bytes: 0, channels: 2, sample_rate: SR, frames: SR / 2 },
    },
    zones: [
      LOOPED,
      zone({ id: "top", asset: "t.wav", lokey: UNDAMPED_FROM, hikey: 96, root: 91 }),
      zone({ id: "rel", asset: "r.wav", lokey: 36, hikey: 96, root: 60, trigger: "release", gain_db: -4 }),
    ],
  };
}

function pack(): LoadedPack {
  const m = manifest();
  const samples = new Map(Object.entries(m.assets).map(([name, a]) => {
    const ch = new Float32Array(a.frames).fill(0.1);
    return [name, { channels: [ch, ch.slice()], sampleRate: a.sample_rate, frames: a.frames }];
  }));
  return { manifest: m, samples, bytesResident: 0 };
}

async function engineOn(ctx = new FakeContext(SR), opts: { polyphony?: number } = {}) {
  const engine = new PianoEngine(opts);
  engine.attach(ctx as unknown as BaseAudioContext);
  const p = pack();
  await engine.prepare(p);
  return { engine, ctx, p };
}

const token = (id: string, note: number) => ({ id, origin: "pointer" as const, sourceId: id, note });
const gainOf = (src: FakeBufferSource) => {
  let node: unknown = src.outputs[0];
  while (node && !(node as { gain?: unknown }).gain) node = (node as { outputs: unknown[] }).outputs[0];
  if (node instanceof FakeBiquad) node = node.outputs[0];
  return (node as { gain: { events: Array<{ type: string; value: number; time: number; tau?: number }> } }).gain;
};

afterEach(() => vi.unstubAllGlobals());

describe("PianoEngine voices", () => {
  it("uses a recording tuning only for the requested note without changing manual A4", async () => {
    const { engine, ctx } = await engineOn();
    engine.setSettings({ a4Hz: 432 });
    engine.noteOn(token("song", 60), 90, 0, 25);
    expect(ctx.sources.at(-1)!.playbackRate.value).toBeCloseTo(2 ** (25 / 1200));
    expect(engine.settings.a4Hz).toBe(432);
    engine.noteOff(token("song", 60), 0.5);
    expect(ctx.sources.at(-1)!.playbackRate.value).toBeCloseTo(2 ** (25 / 1200));
    engine.noteOn(token("normal", 60), 90, 0);
    expect(ctx.sources.at(-1)!.playbackRate.value).toBeCloseTo(432 / 440);
  });
  it("prepares buffers once and drops the decoded copies", async () => {
    const { engine, p } = await engineOn();
    expect(engine.state).toBe("ready");
    expect(p.samples.size).toBe(0);
    expect(validateManifest(manifest()).zones).toHaveLength(3);
  });

  it("keeps an interrupted pack reusable, then releases it after the retry succeeds", async () => {
    const engine = new PianoEngine();
    engine.attach(new FakeContext(SR) as unknown as BaseAudioContext);
    const p = pack();
    vi.stubGlobal("document", { visibilityState: "hidden" });
    await engine.prepare(p);
    expect(engine.state).toBe("interrupted");
    expect(p.samples.size).toBe(3);
    vi.stubGlobal("document", { visibilityState: "visible" });
    await engine.prepare(p);
    expect(engine.state).toBe("ready");
    expect(p.samples.size).toBe(0);
  });

  it("becomes ready on attack samples before deferred release decoding finishes", async () => {
    const engine = new PianoEngine();
    const ctx = new FakeContext(SR);
    engine.attach(ctx as unknown as BaseAudioContext);
    const p = pack();
    const releasePcm = p.samples.get("r.wav")!;
    p.samples.delete("r.wav");
    let finish!: (samples: Map<string, typeof releasePcm>) => void;
    p.loadDeferred = () => new Promise((resolve) => {
      finish = resolve;
    });
    await engine.prepare(p);
    expect(engine.state).toBe("ready");
    expect(p.samples.size).toBe(0);
    finish(new Map([["r.wav", releasePcm]]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.noteOn(token("deferred", 60), 80);
    const before = ctx.sources.length;
    engine.noteOff({ id: "deferred", origin: "pointer", sourceId: "deferred", note: 60 });
    expect(ctx.sources.length).toBeGreaterThan(before);
  });

  it("rejects a second prepare over an already-consumed pack without killing the loaded one", async () => {
    const { engine, ctx, p } = await engineOn();
    await expect(engine.prepare(p)).rejects.toThrow(/incomplete/);
    expect(engine.state).toBe("ready");
    engine.noteOn(token("still-here", 60), 90, 0);
    expect(ctx.sources.length).toBeGreaterThan(0);
  });

  it("schedules the attack ramp, a two-stage looped tail and an automatic stop", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("a", 60), 64, 1);
    const src = ctx.sources[0]!;
    expect(src.startedAt).toBe(1);
    expect(src.loop).toBe(true);
    const tail = tailTiming(LOOPED, SR, 1)!;
    const events = gainOf(src).events;
    expect(events[0]).toMatchObject({ type: "set", time: 1 });
    expect(events[1]).toMatchObject({ type: "linear", time: 1.001 });
    expect(events[1]!.value).toBeCloseTo(zoneVelocityGain(LOOPED, 64), 6);
    expect(events[2]).toMatchObject({ type: "target", value: 0, time: 1 + tail.startSec });
    expect(events[3]).toMatchObject({ type: "target", value: 0, time: 1 + tail.knee!.atSec });
    expect(src.stoppedAt).toBeCloseTo(1 + tail.silentSec, 6);
    const filter = ctx.filters.at(-1)!;
    expect(filter.type).toBe("highshelf");
    expect(filter.gain.value).toBeCloseTo(-6, 1);
  });

  it("plays the unfiltered recording at the top of a layer", async () => {
    const { engine, ctx } = await engineOn();
    const before = ctx.filters.length;
    engine.noteOn(token("a", 60), 127, 0);
    const created = ctx.filters.length - before;
    expect(created).toBe(0);
  });

  it("fades releases below -90 dB and softens the damper noise after long holds", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("short", 60), 100, 0);
    engine.noteOff(token("short", 60), 0.1);
    const shortNoise = ctx.sources.at(-1)!;
    engine.noteOn(token("long", 62), 100, 1);
    engine.noteOff(token("long", 62), 4);
    const longVoice = ctx.sources.at(-2)!;
    const longNoise = ctx.sources.at(-1)!;
    const fade = gainOf(longVoice).events.find((e) => e.type === "target" && e.time === 4)!;
    expect(fade.value).toBe(0);
    expect(longVoice.stoppedAt! - 4).toBeGreaterThanOrEqual(fade.tau! * 10.3);
    const noiseGain = (s: FakeBufferSource) => (s.outputs[0] as unknown as { gain: { value: number } }).gain.value;
    expect(noiseGain(longNoise)).toBeLessThan(noiseGain(shortNoise));
    expect(releaseNoiseGain(manifest().zones[2]!, 100, 3)).toBeLessThan(releaseNoiseGain(manifest().zones[2]!, 100, 0.1));
  });

  it("damps the earlier string when a pedalled note is struck again", async () => {
    const { engine, ctx } = await engineOn();
    engine.pedal("panel", true, 0);
    engine.noteOn(token("a", 60), 90, 0);
    engine.noteOff(token("a", 60), 0.2);
    engine.noteOn(token("b", 60), 90, 1);
    const first = ctx.sources[0]!;
    expect(gainOf(first).events.some((e) => e.type === "target" && e.time === 1 && e.tau === 0.07)).toBe(true);
    expect(first.stoppedAt).toBeCloseTo(1.75, 6);
    // The damped strike makes no second damper sound when the pedal lifts; the held re-strike keeps ringing.
    const count = ctx.sources.length;
    engine.pedal("panel", false, 2);
    expect(ctx.sources.length).toBe(count);
    expect(ctx.sources.at(-1)!.stoppedAt).not.toBe(2);
  });

  it("fades a reused token id instead of orphaning its voice", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("k-KeyA", 60), 90, 0);
    engine.noteOn(token("k-KeyA", 60), 90, 0.5);
    expect(ctx.sources[0]!.stoppedAt).toBeCloseTo(1.25, 6);
  });

  it("forgets a runtime whose tail ends before note-off", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("early", 60), 90, 0);
    const src = ctx.sources[0]!;
    src.end();
    const sourcesAfterTail = ctx.sources.length;
    engine.noteOff(token("early", 60), 0.1);
    expect(ctx.sources.length).toBe(sourcesAfterTail);
    const voices = (engine as unknown as { voices: Map<string, unknown[]> }).voices;
    expect(voices.has("early")).toBe(false);
    expect(voices.size).toBe(0);
  });

  it("steals the oldest voice with a 50 ms fade when polyphony is full", async () => {
    const { engine, ctx } = await engineOn(new FakeContext(SR), { polyphony: 1 });
    engine.noteOn(token("a", 60), 90, 0);
    engine.noteOn(token("b", 64), 90, 0.5);
    expect(engine.allocator.steals).toBe(1);
    expect(ctx.sources[0]!.stoppedAt).toBeCloseTo(0.55, 6);
    expect(engine.liveVoiceCount()).toBe(1);
  });

  it("lets undamped treble strings ring out without a damper sound", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("hi", 91), 90, 0);
    const voice = ctx.sources.at(-1)!;
    const sourcesBefore = ctx.sources.length;
    engine.noteOff(token("hi", 91), 0.3);
    expect(ctx.sources.length).toBe(sourcesBefore);
    expect(gainOf(voice).events.some((e) => e.type === "target")).toBe(false);
    expect(engine.liveVoiceCount()).toBe(1);
    voice.end();
    expect(engine.liveVoiceCount()).toBe(0);
  });

  it("cancels scheduled lesson attacks and their release samples before they sound", async () => {
    const { engine, ctx } = await engineOn();
    const key = { ...token("plan", 60), origin: "playback" as const, sourceId: "lesson" };
    engine.noteOn(key, 90, 0.2);
    engine.noteOff(key, 1);
    expect(ctx.sources.length).toBeGreaterThan(1);
    engine.cancelNote(key, 0.18);
    expect(ctx.sources.every(src => src.stoppedAt === 0.18)).toBe(true);
  });

  it("stops count-in independently and cancels queued metronome clicks on panic", async () => {
    const { engine, ctx } = await engineOn();
    const oscillators = vi.spyOn(ctx, "createOscillator");
    engine.click(true, 2, 0.3, "count");
    engine.click(false, 3);
    const [count, metro] = oscillators.mock.results.map(r => r.value);
    engine.stopClicks("count");
    expect(count.stoppedAt).toBe(0);
    expect(metro.stoppedAt).toBeGreaterThan(3);
    engine.panic();
    expect(metro.stoppedAt).toBe(0);
  });

  it("panics every voice to silence within 70 ms", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("a", 60), 90, 0);
    engine.noteOn(token("b", 64), 90, 0);
    ctx.currentTime = 2;
    engine.panic();
    expect(ctx.sources.slice(0, 2).every((s) => Math.abs(s.stoppedAt! - 2.07) < 1e-9)).toBe(true);
    expect(engine.liveVoiceCount()).toBe(0);
  });

  it("stops a damper-noise tail that is still sounding when Panic is pressed", async () => {
    const { engine, ctx } = await engineOn();
    engine.noteOn(token("rel", 60), 90, 0);
    engine.noteOff({ id: "rel", origin: "pointer", sourceId: "rel", note: 60 }, 0);
    const noise = ctx.sources.find((s) => s.buffer?.length === SR / 2)!;
    expect(noise).toBeDefined();
    expect(noise.stoppedAt).toBeUndefined();
    ctx.currentTime = 0.1;
    engine.panic();
    expect(noise.stoppedAt).toBeCloseTo(0.17, 9);
  });

  it("keeps deferred release decoding alive when Panic is pressed while it runs", async () => {
    const engine = new PianoEngine();
    const ctx = new FakeContext(SR);
    engine.attach(ctx as unknown as BaseAudioContext);
    const p = pack();
    const releasePcm = p.samples.get("r.wav")!;
    p.samples.delete("r.wav");
    let finish!: (samples: Map<string, typeof releasePcm>) => void;
    p.loadDeferred = () => new Promise((resolve) => {
      finish = resolve;
    });
    await engine.prepare(p);
    engine.panic();
    finish(new Map([["r.wav", releasePcm]]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.noteOn(token("after-panic", 60), 80);
    const before = ctx.sources.length;
    engine.noteOff({ id: "after-panic", origin: "pointer", sourceId: "after-panic", note: 60 });
    expect(ctx.sources.length).toBeGreaterThan(before);
  });

  it("chooses samples by the sounding pitch when transposed", async () => {
    const { engine, ctx } = await engineOn();
    engine.setSettings({ transpose: 12 });
    engine.noteOn(token("t", 80), 90, 0);
    expect(ctx.sources.at(-1)!.buffer!.length).toBe(SR);
    engine.setSettings({ transpose: 0, dualEnabled: true, partOctave: { main: 0, dual: 1, split: 0 } });
    engine.pedal("panel", true, 1);
    engine.noteOn(token("d", 60), 90, 1);
    expect(engine.liveVoiceCount()).toBeGreaterThanOrEqual(3);
  });

  it("unlocks a live context, keeps iOS audio in playback mode and reports latency", async () => {
    const session = { type: "auto" };
    vi.stubGlobal("navigator", { audioSession: session });
    vi.stubGlobal("AudioContext", FakeLiveContext);
    const engine = new PianoEngine();
    const live = engine.unlockFromGesture() as unknown as FakeLiveContext;
    expect(session.type).toBe("playback");
    expect(engine.outputLatencyMs()).toBeCloseTo(15, 6);
    live.state = "suspended";
    expect(engine.unlockFromGesture()).toBe(live as unknown as AudioContext);
    expect(live.resumed).toBe(1);
    const states: string[] = [];
    engine.onAudioStateChange = (s) => states.push(s);
    await engine.prepare(pack());
    live.state = "suspended";
    engine.noteOn(token("a", 60), 90);
    expect(live.resumed).toBe(2);
    live.onstatechange?.();
    expect(states).toEqual(["running"]);
    engine.click(true);
    engine.setEffectBypass(true);
    engine.setEffects({ reverb: "plate", chorus: "chorus2", chorusDepth: 0.4, eq: "warm", bypass: false });
    for (const eq of ["flat", "bright", "bass", "piano"] as const) engine.setEffects({ eq });
  });
});

describe("offline rendering and export", () => {
  it("renders events through an adopted engine", async () => {
    vi.stubGlobal("OfflineAudioContext", FakeOfflineContext);
    const { engine } = await engineOn();
    const out = await renderOffline(engine, [
      { t: 0, kind: "pedal", down: true },
      { t: 0.1, kind: "on", id: "x", note: 60, velocity: 80 },
      { t: 0.5, kind: "off", id: "x", note: 60 },
      { t: 0.6, kind: "pedal", down: false },
    ], { sampleRate: SR, seconds: 1 });
    expect(out.length).toBe(Math.ceil((1 + OFFLINE_LEAD_IN_SEC) * SR));
  });

  it("exports takes as WAV only for allowed packs, with tails, under the size limit", async () => {
    vi.stubGlobal("OfflineAudioContext", FakeOfflineContext);
    const events = [
      { serial: 1, t: 0, kind: "on" as const, tokenId: "a", note: 60, velocity: 80 },
      { serial: 2, t: 500, kind: "pedal" as const, value: 127 },
      { serial: 3, t: 900, kind: "off" as const, tokenId: "a", note: 60 },
    ];
    expect(takeToSchedule(events)).toMatchObject({ seconds: 3.9 });
    await expect(exportTakeWav(new PianoEngine(), events, 1e9)).rejects.toThrow(/Start the piano/);
    const { engine } = await engineOn();
    await expect(exportTakeWav(engine, [], 1e9)).rejects.toThrow(/Record a take/);
    await expect(exportTakeWav(engine, events, 1000)).rejects.toThrow(/size check/);
    const wav = await exportTakeWav(engine, events, 1e9);
    expect(wav.byteLength).toBe(44 + Math.ceil((3.9 + OFFLINE_LEAD_IN_SEC) * SR) * 4 - Math.round(OFFLINE_LEAD_IN_SEC * SR) * 4);
    engine.pack!.manifest.pack_id = "ref-001";
    await expect(exportTakeWav(engine, events, 1e9)).rejects.toThrow(/denied/);
  });
});

describe("calibrated pack fields and output protection", () => {
  it("interpolates tables, tails and timbre consistently", () => {
    expect(tableAt([3], 0.7)).toBe(3);
    expect(tableAt([0, 10, 20], 0.75)).toBeCloseTo(15, 9);
    const legacy = zone({ id: "l", asset: "a", lokey: 36, hikey: 96, root: 60, amp_veltrack: 100 });
    expect(zoneVelocityGain(legacy, 127)).toBeCloseTo(1, 9);
    expect(zoneTimbre(legacy, 60, 60)).toMatchObject({ type: "lowpass" });
    expect(tailTiming(legacy, SR, 1)).toBeNull();
    const { tail_knee_sec: _knee, tail_db_per_sec_2: _second, ...oneStage } = LOOPED;
    const single = tailTiming(oneStage, SR, 2)!;
    expect(single.knee).toBeNull();
    expect(single.silentSec).toBeCloseTo(0.45 + 90 / 12, 9);
    const steep = tailTiming({ ...LOOPED, tail_db_per_sec: 200, tail_knee_sec: 1 }, SR, 1)!;
    expect(steep.silentSec).toBeCloseTo(0.9 + 90 / 200, 9);
  });

  it("rejects malformed calibration fields", () => {
    const bad = (patch: Partial<PackZone>) => {
      const m = manifest();
      m.zones[0] = { ...m.zones[0]!, ...patch };
      return () => validateManifest(m);
    };
    expect(bad({ vel_db: [1] })).toThrow(/vel_db/);
    expect(bad({ shelf_db: [-3, 2] })).toThrow(/shelf/);
    expect(bad({ tail_knee_sec: -1 })).toThrow(/knee/);
    expect(bad({ tail_start: SR * 1.2 })).toThrow(/tail/);
    expect(bad({ loop_end: SR * 3 })).toThrow(/loop past end/);
    // A velocity gap between layer boundaries is invisible to a five-point check.
    expect(bad({ hivel: 100 })).toThrow(/uncovered/);
  });

  it("soft clipper is transparent below the knee and never reaches full scale", () => {
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(-0.79)).toBe(-0.79);
    expect(softClip(5)).toBeLessThan(0.99);
    expect(softClip(-5)).toBeGreaterThan(-0.99);
    const curve = softClipCurve(4097, 4);
    expect(curve[2048]).toBeCloseTo(0, 9);
    expect(curve[2048 + 100]! * 4).toBeCloseTo((100 / 2048) * 4, 5);
    expect(Math.max(...curve) * 4).toBeLessThan(0.99);
  });
});
