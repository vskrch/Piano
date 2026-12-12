import type { WavPcm } from "../engine/decode";
import { applyEffects, peak, type EffectSettings } from "../engine/dsp";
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
