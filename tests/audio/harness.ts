// Browser-side audio QA: renders through the real PianoEngine graph in an OfflineAudioContext and measures it.
// Loaded by tests/audio/quality.spec.ts through the Vite dev server.
import { PianoEngine } from "../../src/engine/engine";
import { DEFAULT_EFFECTS, type EffectSettings } from "../../src/engine/dsp";
import { OFFLINE_LEAD_IN_SEC, scheduleEvents, type ScheduledEvent } from "../../src/engine/offline";
import { loadPack, type LoadedPack } from "../../src/packs/loader";
import { frequencyHz } from "../../src/music/pitch";
import * as m from "./metrics";

export const SR = 32000;
const NO_REVERB: EffectSettings = { ...DEFAULT_EFFECTS, reverb: "off", reverbDepth: 0, chorus: "off", chorusDepth: 0 };

/**
 * A 20 s A4 sine (50 ms end fade) on keys 36-89, any HF spike on top of which is an engine artifact, and silence on
 * keys 90-96 so a silent note can steal a voice without adding sound of its own.
 */
function sinePack(): LoadedPack {
  const frames = SR * 20;
  const tone = new Float32Array(frames);
  const fade = Math.round(0.05 * SR);
  for (let i = 0; i < frames; i++) {
    tone[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / SR) * Math.min(1, (frames - i) / fade);
  }
  const zone = (id: string, asset: string, lokey: number, hikey: number) => ({
    id, asset, lokey, hikey, lovel: 1, hivel: 127, root: 69, cents: 0, gain_db: 0, amp_veltrack: 0, release_sec: 0.2,
    rt_decay: 0, pitch_keytrack: 100, trigger: "attack" as const, loop_start: null, loop_end: null, offset: 0,
  });
  return {
    manifest: {
      pack_id: "qa-sine", version: "1", provider: "qa", grant: "qa", development_only: true, label: "QA sine",
      key_range: [36, 96],
      assets: {
        "sine.wav": { sha256: "", bytes: 0, channels: 2, sample_rate: SR, frames },
        "silence.wav": { sha256: "", bytes: 0, channels: 2, sample_rate: SR, frames: SR },
      },
      zones: [zone("sine", "sine.wav", 36, 89), zone("silence", "silence.wav", 90, 96)],
    },
    samples: new Map([
      ["sine.wav", { channels: [tone, tone.slice()], sampleRate: SR, frames }],
      ["silence.wav", { channels: [new Float32Array(SR), new Float32Array(SR)], sampleRate: SR, frames: SR }],
    ]),
    bytesResident: frames * 8,
  };
}

async function readyEngine(pack: string | LoadedPack, fx: EffectSettings): Promise<PianoEngine> {
  const engine = new PianoEngine();
  engine.attach(new OfflineAudioContext(2, SR, SR));
  await engine.prepare(typeof pack === "string" ? await loadPack(pack) : pack);
  if (engine.state !== "ready") throw new Error(`pack not ready: ${engine.state}`);
  engine.setEffects(fx);
  return engine;
}

async function render(
  source: PianoEngine,
  events: ScheduledEvent[],
  seconds: number,
  polyphony?: number,
): Promise<{ mono: Float32Array; left: Float32Array; right: Float32Array; engine: PianoEngine }> {
  const ctx = new OfflineAudioContext(2, Math.ceil((seconds + OFFLINE_LEAD_IN_SEC) * SR), SR);
  const engine = new PianoEngine(polyphony ? { polyphony } : {});
  engine.attach(ctx);
  engine.adopt(source);
  scheduleEvents(engine, events);
  const buf = await ctx.startRendering();
  const left = buf.getChannelData(0);
  const right = buf.getChannelData(1);
  return { mono: m.mixToMono([left, right]), left, right, engine };
}

const at = (sec: number) => Math.round((OFFLINE_LEAD_IN_SEC + sec) * SR);

export interface AudioQaResult {
  keys: number[];
  loudnessDb: number[];
  tuningCents: Array<number | null>;
  attackDelayMs: number[];
  attackPrerollMs: number[];
  velocity: Array<{ key: number; velocities: number[]; loudnessDb: number[]; centroidHz: number[] }>;
  sustain: Array<{ key: number; velocity: number; envelopeDb: number[]; windowSec: number }>;
  releaseClickDb: number[];
  stealClickDb: number[];
  loopSeamClickDb: Array<{ key: number; db: number }>;
  headroomPeak: number;
  repeatBuildupDb: number;
  steals: number;
}

export async function runAudioQa(packUrl = "/packs/practice-grand"): Promise<AudioQaResult> {
  const grand = await readyEngine(packUrl, NO_REVERB);
  const keys = Array.from({ length: 61 }, (_, i) => 36 + i);

  // Key-to-key loudness, tuning and attack delay at velocity 80, one key per second.
  const spacing = 1.0;
  const evenEvents: ScheduledEvent[] = keys.flatMap((key, i) => [
    { t: i * spacing, kind: "on" as const, id: `e${key}`, note: key, velocity: 80 },
    { t: i * spacing + 0.75, kind: "off" as const, id: `e${key}`, note: key },
  ]);
  const even = await render(grand, evenEvents, keys.length * spacing + 1);
  const kw = m.kWeight(even.mono, SR);
  const loudnessDb: number[] = [];
  const tuningCents: Array<number | null> = [];
  const attackDelayMs: number[] = [];
  const attackPrerollMs: number[] = [];
  keys.forEach((key, i) => {
    const s = at(i * spacing);
    loudnessDb.push(m.rmsDb(kw, s + Math.round(0.005 * SR), s + Math.round(0.305 * SR)));
    tuningCents.push(m.tuningCents(even.mono, SR, frequencyHz(key, 440), s + Math.round(0.2 * SR), Math.round(0.5 * SR)));
    attackDelayMs.push(m.attackDelaySec(even.mono, SR, s) * 1000);
    attackPrerollMs.push(m.attackDelaySec(even.mono, SR, s, 0.1, 30) * 1000);
  });

  // Velocity sweeps.
  const velocity: AudioQaResult["velocity"] = [];
  for (const key of [40, 52, 60, 67, 76, 88]) {
    const vels = Array.from({ length: 64 }, (_, i) => 1 + i * 2);
    const step = 0.45;
    const ev: ScheduledEvent[] = vels.flatMap((v, i) => [
      { t: i * step, kind: "on" as const, id: `v${v}`, note: key, velocity: v },
      { t: i * step + 0.3, kind: "off" as const, id: `v${v}`, note: key },
    ]);
    const r = await render(grand, ev, vels.length * step + 0.5);
    const k = m.kWeight(r.mono, SR);
    velocity.push({
      key,
      velocities: vels,
      loudnessDb: vels.map((_, i) => m.rmsDb(k, at(i * step) + Math.round(0.005 * SR), at(i * step) + Math.round(0.205 * SR))),
      centroidHz: vels.map((_, i) => m.spectralCentroidHz(r.mono, SR, at(i * step) + Math.round(0.005 * SR), 4096)),
    });
  }

  // Held notes for 10 s (no pedal, so the pedal bloom does not colour the envelope), at the top of the vel-69..100
  // layer where its brightness filter is fully open and the render should follow the recording itself.
  const sustain: AudioQaResult["sustain"] = [];
  const HELD_VELOCITY = 100;
  const loopSeamClickDb: AudioQaResult["loopSeamClickDb"] = [];
  for (const key of [36, 43, 48, 55, 60, 67, 72, 79, 84]) {
    const r = await render(grand, [
      { t: 0, kind: "on", id: "s", note: key, velocity: HELD_VELOCITY },
      { t: 10, kind: "off", id: "s", note: key },
    ], 10.6);
    sustain.push({ key, velocity: HELD_VELOCITY, envelopeDb: m.envelopeDb(r.mono.subarray(at(0)), SR, 0.05), windowSec: 0.05 });
    const pack = grand.pack!;
    const zone = pack.manifest.zones.find((z) => z.trigger === "attack" && z.lokey <= key && key <= z.hikey && z.lovel <= HELD_VELOCITY && HELD_VELOCITY <= z.hivel);
    if (zone && zone.loop_start != null && zone.loop_end != null) {
      const asset = pack.manifest.assets[zone.asset]!;
      const rate = 2 ** ((key - zone.root - zone.cents / 100) / 12) * (asset.sample_rate / SR);
      const loopLen = (zone.loop_end - zone.loop_start) / rate;
      for (let w = zone.loop_end / rate; w < 9.8 * SR; w += loopLen) {
        loopSeamClickDb.push({ key, db: m.clickScoreDb(r.mono, SR, at(0) + Math.round(w)) });
      }
    }
  }

  // Digital clicks on release and voice stealing, on a pure sine with no recorded release noise.
  const sine = await readyEngine(sinePack(), NO_REVERB);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0xffffffff);
  const relEvents: ScheduledEvent[] = [];
  const offTimes: number[] = [];
  let t = 0;
  for (let i = 0; i < 24; i++) {
    const key = 48 + Math.floor(rnd() * 25);
    const hold = 0.1 + rnd() * 0.5;
    relEvents.push({ t, kind: "on", id: `r${i}`, note: key, velocity: 60 + Math.floor(rnd() * 60) });
    relEvents.push({ t: t + hold, kind: "off", id: `r${i}`, note: key });
    offTimes.push(t + hold);
    t += hold + 0.9;
  }
  const rel = await render(sine, relEvents, t + 0.5);
  // Scan from key-up through the end of the release fade, where the source is finally stopped.
  const releaseClickDb = offTimes.map((time) => {
    let worst = Number.NEGATIVE_INFINITY;
    for (let dt = 0; dt <= 0.8; dt += 0.004) worst = Math.max(worst, m.clickScoreDb(rel.mono, SR, at(time + dt)));
    return worst;
  });

  // Voice stealing with a one-voice cap: a sounding key is stolen by a silent key, so the output is exactly the
  // stolen voice and its fade. Steal times vary so the fade starts at different waveform phases.
  const stealClickDb: number[] = [];
  let steals = 0;
  for (let i = 0; i < 6; i++) {
    const time = 0.8 + i * 0.0137;
    const r = await render(sine, [
      { t: 0, kind: "on", id: "victim", note: 57 + i * 3, velocity: 90 },
      { t: time, kind: "on", id: "silent", note: 90 + i, velocity: 90 },
    ], 1.2, 1);
    steals += r.engine.allocator.steals;
    let worst = Number.NEGATIVE_INFINITY;
    for (let dt = 0; dt <= 0.07; dt += 0.002) worst = Math.max(worst, m.clickScoreDb(r.mono, SR, at(time + dt)));
    stealClickDb.push(worst);
  }

  // Headroom: dense forte chords with the default hall reverb and pedal.
  const hall = await readyEngine(packUrl, { ...DEFAULT_EFFECTS });
  const loud: ScheduledEvent[] = [{ t: 0, kind: "pedal", down: true }];
  [36, 40, 43, 48, 52, 55, 60, 64, 67, 72].forEach((key, i) => loud.push({ t: 0.05, kind: "on", id: `c${i}`, note: key, velocity: 127 }));
  for (let i = 0; i < 30; i++) loud.push({ t: 0.6 + i * 0.1, kind: "on", id: `a${i}`, note: 60 + (i % 25), velocity: 120 });
  loud.push({ t: 4.5, kind: "pedal", down: false });
  const big = await render(hall, loud, 6);
  const headroomPeak = Math.max(m.peakAbs(big.left), m.peakAbs(big.right));

  // Re-striking one key with the pedal down should not pile up energy.
  const single = await render(grand, [
    { t: 0, kind: "pedal", down: true },
    { t: 3.75, kind: "on", id: "one", note: 60, velocity: 90 },
    { t: 3.85, kind: "off", id: "one", note: 60 },
  ], 4.8);
  const repeatEvents: ScheduledEvent[] = [{ t: 0, kind: "pedal", down: true }];
  for (let i = 0; i < 16; i++) {
    repeatEvents.push({ t: i * 0.25, kind: "on", id: `p${i}`, note: 60, velocity: 90 });
    repeatEvents.push({ t: i * 0.25 + 0.1, kind: "off", id: `p${i}`, note: 60 });
  }
  const repeated = await render(grand, repeatEvents, 4.8);
  const win: [number, number] = [at(3.75 + 0.3), at(3.75 + 0.7)];
  const repeatBuildupDb = m.rmsDb(repeated.mono, ...win) - m.rmsDb(single.mono, ...win);

  return {
    keys,
    loudnessDb,
    tuningCents,
    attackDelayMs,
    attackPrerollMs,
    velocity,
    sustain,
    releaseClickDb,
    stealClickDb,
    loopSeamClickDb,
    headroomPeak,
    repeatBuildupDb,
    steals,
  };
}
