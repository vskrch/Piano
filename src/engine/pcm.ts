import { playbackRate } from "../music/pitch";
import type { PackZone } from "../packs/manifest";

export interface DecodedSample {
  channels: Float32Array[];
  sampleRate: number;
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function velocityGain(velocity: number, ampVeltrack: number): number {
  const x = Math.max(1, Math.min(127, velocity)) / 127;
  const track = Math.max(0, Math.min(100, ampVeltrack)) / 100;
  return (1 - track) + track * x;
}

export function renderVoice(opts: {
  sample: DecodedSample;
  zone: PackZone;
  sounding: number;
  velocity: number;
  a4Hz: number;
  holdFrames: number;
  outRate: number;
}): { left: Float32Array; right: Float32Array } {
  const rate =
    playbackRate({
      sounding: opts.sounding,
      root: opts.zone.root,
      cents: opts.zone.cents,
      a4Hz: opts.a4Hz,
    }) * (opts.sample.sampleRate / opts.outRate) * (opts.zone.pitch_keytrack / 100 || 0);
  const srcL = opts.sample.channels[0]!;
  const srcR = opts.sample.channels[1] ?? srcL;
  const releaseFrames = Math.max(1, Math.round(opts.zone.release_sec * opts.outRate));
  const total = opts.holdFrames + releaseFrames;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const gain = dbToGain(opts.zone.gain_db) * velocityGain(opts.velocity, opts.zone.amp_veltrack);
  const start = opts.zone.offset;
  for (let i = 0; i < total; i++) {
    const pos = start + i * rate;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    if (i0 + 1 >= srcL.length) break;
    const l = srcL[i0]! + (srcL[i0 + 1]! - srcL[i0]!) * frac;
    const r = srcR[i0]! + (srcR[i0 + 1]! - srcR[i0]!) * frac;
    let env = 1;
    if (i >= opts.holdFrames) {
      env = 1 - (i - opts.holdFrames) / releaseFrames;
    }
    left[i] = l * gain * env;
    right[i] = r * gain * env;
  }
  return { left, right };
}

export function peakAbs(buf: Float32Array): number {
  let p = 0;
  for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]!));
  return p;
}
