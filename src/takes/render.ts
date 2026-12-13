import type { WavPcm } from "../engine/decode";
import { applyEffects, peak, type EffectSettings } from "../engine/dsp";
import type { PianoEngine } from "../engine/engine";
import { OFFLINE_LEAD_IN_SEC, renderOffline, type ScheduledEvent } from "../engine/offline";
import { renderVoice } from "../engine/pcm";
import { soundingMidi } from "../music/pitch";
import { resolveAttack, type PackManifest } from "../packs/manifest";
import { encodeWav } from "../engine/wav";
import type { TakeEvent } from "./journal";

export type ExportPolicy = "allow" | "deny";

export function wavPolicy(packId: string, developmentOnly: boolean): ExportPolicy {
  if (packId.startsWith("ref-") || packId.includes("yamaha")) return "deny";
  if (developmentOnly) return "allow";
  return "deny";
}

/** Seconds of release and reverb tail rendered after a take's last event. */
export const EXPORT_TAIL_SEC = 3;

export function takeToSchedule(events: readonly TakeEvent[]): { events: ScheduledEvent[]; seconds: number } {
  const out: ScheduledEvent[] = [];
  let end = 0;
  for (const ev of events) {
    const t = Math.max(0, ev.t / 1000);
    end = Math.max(end, t);
    const id = ev.tokenId ?? `serial-${ev.serial}`;
    if (ev.kind === "on" && ev.note != null) out.push({ t, kind: "on", id, note: ev.note, velocity: ev.velocity ?? 96 });
    else if (ev.kind === "off") out.push({ t, kind: "off", id, note: ev.note ?? 0 });
    else if (ev.kind === "pedal") out.push({ t, kind: "pedal", down: (ev.value ?? 0) >= 64 });
  }
  return { events: out, seconds: end + EXPORT_TAIL_SEC };
}

/** Renders a take through the same engine graph the player hears, then encodes 16-bit stereo WAV. */
export async function exportTakeWav(engine: PianoEngine, events: readonly TakeEvent[], maxBytes: number): Promise<ArrayBuffer> {
  const manifest = engine.pack?.manifest;
  if (!manifest || engine.state !== "ready") throw new Error("Start the piano before exporting.");
  if (wavPolicy(manifest.pack_id, manifest.development_only) === "deny") throw new Error("WAV export denied for this provider");
  if (!events.some((e) => e.kind === "on")) throw new Error("Record a take before exporting.");
  const { events: schedule, seconds } = takeToSchedule(events);
  const sampleRate = engine.context?.sampleRate ?? 48000;
  if (44 + Math.ceil(seconds * sampleRate) * 4 > maxBytes) throw new Error("wav exceeds size check");
  const rendered = await renderOffline(engine, schedule, { sampleRate, seconds });
  const lead = Math.round(OFFLINE_LEAD_IN_SEC * sampleRate);
  return encodeWav(rendered.getChannelData(0).subarray(lead), rendered.getChannelData(1).subarray(lead), sampleRate);
}

export function renderTakeOffline(opts: {
  manifest: PackManifest;
  samples: Map<string, WavPcm>;
  events: TakeEvent[];
  sampleRate: number;
  master: number;
  a4Hz: number;
  transpose: number;
  effects: EffectSettings;
  maxBytes: number;
}): { wav: ArrayBuffer; peak: number; durationSec: number; clipped: number } {
  if (wavPolicy(opts.manifest.pack_id, opts.manifest.development_only) === "deny") {
    throw new Error("WAV export denied for this provider");
  }
  const ons = opts.events.filter((e) => e.kind === "on" && e.note != null);
  const offs = new Map<string, TakeEvent>();
  for (const e of opts.events) if (e.kind === "off" && e.tokenId) offs.set(e.tokenId, e);
  let endMs = 0;
  for (const e of opts.events) endMs = Math.max(endMs, e.t);
  const tailSec = 0.4;
  const total = Math.max(1, Math.ceil((endMs / 1000 + tailSec) * opts.sampleRate));
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (const on of ons) {
    const off = on.tokenId ? offs.get(on.tokenId) : undefined;
    const holdMs = Math.max(40, (off?.t ?? on.t + 400) - on.t);
    const holdFrames = Math.max(1, Math.round((holdMs / 1000) * opts.sampleRate));
    const vel = on.velocity ?? 96;
    const zone = resolveAttack(opts.manifest, on.note!, vel);
    const pcm = opts.samples.get(zone.asset);
    if (!pcm) throw new Error(`missing sample ${zone.asset}`);
    const sounding = soundingMidi(on.note!, opts.transpose, 0);
    const rendered = renderVoice({
      sample: pcm,
      zone,
      sounding,
      velocity: vel,
      a4Hz: opts.a4Hz,
      holdFrames,
      outRate: opts.sampleRate,
    });
    const start = Math.max(0, Math.round((on.t / 1000) * opts.sampleRate));
    for (let i = 0; i < rendered.left.length && start + i < total; i++) {
      left[start + i]! += rendered.left[i]! * opts.master;
      right[start + i]! += rendered.right[i]! * opts.master;
    }
  }
  const fx = applyEffects(left, right, opts.effects, opts.sampleRate);
  const p = Math.max(peak(fx.left), peak(fx.right));
  let clipped = 0;
  if (p > 1) {
    const g = 1 / p;
    for (let i = 0; i < fx.left.length; i++) {
      fx.left[i]! *= g;
      fx.right[i]! *= g;
      clipped += 1;
    }
  }
  const wav = encodeWav(fx.left, fx.right, opts.sampleRate);
  if (wav.byteLength > opts.maxBytes) throw new Error("wav exceeds size check");
  return { wav, peak: Math.min(1, p), durationSec: fx.left.length / opts.sampleRate, clipped };
}
