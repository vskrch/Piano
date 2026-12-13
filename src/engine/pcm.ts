import { playbackRate } from "../music/pitch";
import type { PackZone } from "../packs/manifest";
import { velocityBrightnessHz } from "./dsp";

/** Position of a velocity inside a zone's velocity range, 0 at lovel and 1 at hivel. */
function layerPosition(zone: PackZone, velocity: number): number {
  return Math.max(0, Math.min(1, (velocity - zone.lovel) / Math.max(1, zone.hivel - zone.lovel)));
}

/** Linear interpolation in a table whose entries are equally spaced over [0, 1]. */
export function tableAt(table: readonly number[], x: number): number {
  if (table.length === 1) return table[0]!;
  const p = Math.max(0, Math.min(1, x)) * (table.length - 1);
  const i = Math.min(table.length - 2, Math.floor(p));
  return table[i]! + (table[i + 1]! - table[i]!) * (p - i);
}

/** Cuts shallower than this are inaudible, so the voice skips the filter. */
export const SHELF_OPEN_DB = -0.05;

/**
 * Voice timbre filter for a strike. Calibrated packs give a high-shelf cut per velocity (0 dB = the recording
 * itself); other packs use the generic velocity lowpass. Null when no filtering is needed.
 */
export function zoneTimbre(
  zone: PackZone,
  velocity: number,
  sounding: number,
): { type: "highshelf"; hz: number; gainDb: number } | { type: "lowpass"; hz: number } | null {
  if (zone.shelf_hz != null && zone.shelf_db?.length) {
    const gainDb = tableAt(zone.shelf_db, layerPosition(zone, velocity));
    return gainDb < SHELF_OPEN_DB ? { type: "highshelf", hz: zone.shelf_hz, gainDb } : null;
  }
  return { type: "lowpass", hz: velocityBrightnessHz(velocity, sounding) };
}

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

/** Attack gain for a zone. Calibrated packs give dB at equally spaced velocities from lovel to hivel. */
export function zoneVelocityGain(zone: PackZone, velocity: number): number {
  const v = Math.max(1, Math.min(127, velocity));
  if (zone.vel_db?.length) return dbToGain(zone.gain_db + tableAt(zone.vel_db, layerPosition(zone, v)));
  return dbToGain(zone.gain_db) * velocityGain(v, zone.amp_veltrack);
}

/** Release-noise gain: SFZ rt_decay lowers the damper sound by dB per second the note was held. */
export function releaseNoiseGain(zone: PackZone, velocity: number, heldSec: number): number {
  const decayDb = Math.max(0, zone.rt_decay) * Math.max(0, heldSec);
  return dbToGain(zone.gain_db - decayDb) * velocityGain(velocity, zone.amp_veltrack);
}

const tauFor = (dbPerSec: number) => 20 / (Math.LN10 * dbPerSec);

/**
 * Looped-tail timing for a voice, in seconds after note-on: when the imposed decay starts and its time constant,
 * the optional second (slower) stage, and when the tail has fallen `belowDb` under the loop level. Source-time
 * values are scaled by the playback rate. Null when the zone has no modeled tail.
 */
export function tailTiming(
  zone: PackZone,
  bufferRate: number,
  playback: number,
  belowDb = 90,
): { startSec: number; tau: number; knee: { atSec: number; tau: number } | null; silentSec: number } | null {
  if (zone.tail_start == null || zone.tail_db_per_sec == null || zone.loop_start == null || zone.loop_end == null) return null;
  const rate = Math.max(1e-6, playback);
  const startSec = Math.max(0, zone.tail_start - zone.offset) / (bufferRate * rate);
  const d1 = Math.max(0.1, zone.tail_db_per_sec) * rate;
  if (zone.tail_knee_sec == null || zone.tail_db_per_sec_2 == null) {
    return { startSec, tau: tauFor(d1), knee: null, silentSec: startSec + belowDb / d1 };
  }
  const kneeSec = zone.tail_knee_sec / rate;
  const d2 = Math.max(0.1, zone.tail_db_per_sec_2) * rate;
  const firstDrop = d1 * kneeSec;
  const silentSec = firstDrop >= belowDb ? startSec + belowDb / d1 : startSec + kneeSec + (belowDb - firstDrop) / d2;
  return { startSec, tau: tauFor(d1), knee: { atSec: startSec + kneeSec, tau: tauFor(d2) }, silentSec };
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
