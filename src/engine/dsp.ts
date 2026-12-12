export type ReverbId = "off" | "room" | "hall" | "plate";
export type ChorusId = "off" | "chorus1" | "chorus2";
export type EqId = "flat" | "bright" | "warm" | "piano" | "bass";

export interface EffectSettings {
  reverb: ReverbId;
  reverbDepth: number;
  chorus: ChorusId;
  chorusDepth: number;
  eq: EqId;
  bypass: boolean;
}

export const DEFAULT_EFFECTS: EffectSettings = {
  reverb: "hall",
  reverbDepth: 0.22,
  chorus: "off",
  chorusDepth: 0,
  eq: "piano",
  bypass: false,
};

export function impulseSamples(kind: ReverbId, sampleRate: number): { left: Float32Array; right: Float32Array } {
  const seconds = kind === "room" ? 0.7 : kind === "plate" ? 1.1 : kind === "hall" ? 1.8 : 0.01;
  const decay = kind === "plate" ? 1.6 : kind === "room" ? 2.8 : 2.2;
  const n = Math.max(8, Math.floor(sampleRate * seconds));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const env = (1 - i / n) ** decay;
    left[i] = rnd() * env;
    right[i] = rnd() * env * (kind === "plate" ? 0.92 : 1);
  }
  left[0] = 1;
  right[0] = 1;
  return { left, right };
}

function mix(dryL: Float32Array, dryR: Float32Array, wetL: Float32Array, wetR: Float32Array, depth: number): void {
  const d = Math.max(0, Math.min(1, depth));
  for (let i = 0; i < dryL.length; i++) {
    dryL[i] = dryL[i]! * (1 - d * 0.35) + (wetL[i] ?? 0) * d;
    dryR[i] = dryR[i]! * (1 - d * 0.35) + (wetR[i] ?? 0) * d;
  }
}

function convolve(src: Float32Array, ir: Float32Array): Float32Array {
  const out = new Float32Array(src.length + ir.length - 1);
  for (let i = 0; i < src.length; i++) {
    const s = src[i]!;
    if (s === 0) continue;
    for (let j = 0; j < ir.length; j++) out[i + j]! += s * ir[j]!;
  }
  return out;
}

function chorus(src: Float32Array, sampleRate: number, depth: number, rateHz: number): Float32Array {
  const out = new Float32Array(src.length);
  const base = Math.floor(0.018 * sampleRate);
  const span = Math.floor(0.006 * sampleRate);
  for (let i = 0; i < src.length; i++) {
    const mod = 0.5 + 0.5 * Math.sin((2 * Math.PI * rateHz * i) / sampleRate);
    const delay = base + Math.floor(span * mod);
    const delayed = i >= delay ? src[i - delay]! : 0;
    out[i] = src[i]! * (1 - depth * 0.4) + delayed * depth;
  }
  return out;
}

function onePole(src: Float32Array, coeff: number): Float32Array {
  const out = new Float32Array(src.length);
  let y = 0;
  for (let i = 0; i < src.length; i++) {
    y += coeff * (src[i]! - y);
    out[i] = y;
  }
  return out;
}

export function applyEq(left: Float32Array, right: Float32Array, eq: EqId, sampleRate: number): void {
  if (eq === "flat") return;
  const lowC = Math.min(0.2, 180 / sampleRate);
  const highC = Math.min(0.45, 3500 / sampleRate);
  const lowL = onePole(left, lowC);
  const lowR = onePole(right, lowC);
  const highL = onePole(left, highC);
  const highR = onePole(right, highC);
  for (let i = 0; i < left.length; i++) {
    const hl = left[i]! - highL[i]!;
    const hr = right[i]! - highR[i]!;
    if (eq === "bright") {
      left[i] = left[i]! + hl * 0.35;
      right[i] = right[i]! + hr * 0.35;
    } else if (eq === "warm") {
      left[i] = lowL[i]! * 0.55 + left[i]! * 0.7;
      right[i] = lowR[i]! * 0.55 + right[i]! * 0.7;
    } else if (eq === "bass") {
      left[i] = lowL[i]! * 0.8 + left[i]! * 0.55;
      right[i] = lowR[i]! * 0.8 + right[i]! * 0.55;
    } else {
      left[i] = left[i]! + hl * 0.12 + (lowL[i]! - left[i]!) * -0.04;
      right[i] = right[i]! + hr * 0.12 + (lowR[i]! - right[i]!) * -0.04;
    }
  }
}

export function applyEffects(
  left: Float32Array,
  right: Float32Array,
  settings: EffectSettings,
  sampleRate: number,
): { left: Float32Array; right: Float32Array } {
  const dryL = new Float32Array(left);
  const dryR = new Float32Array(right);
  if (settings.bypass) return { left: dryL, right: dryR };
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  if (settings.chorus !== "off" && settings.chorusDepth > 0) {
    const rate = settings.chorus === "chorus2" ? 0.8 : 0.4;
    const cL = chorus(outL, sampleRate, settings.chorusDepth, rate);
    const cR = chorus(outR, sampleRate, settings.chorusDepth, rate * 1.07);
    outL.set(cL);
    outR.set(cR);
  }
  if (settings.reverb !== "off" && settings.reverbDepth > 0) {
    const ir = impulseSamples(settings.reverb, sampleRate);
    const wL = convolve(outL, ir.left);
    const wR = convolve(outR, ir.right);
    const mixedL = new Float32Array(wL.length);
    const mixedR = new Float32Array(wR.length);
    mixedL.set(outL);
    mixedR.set(outR);
    mix(mixedL, mixedR, wL, wR, settings.reverbDepth);
    applyEq(mixedL, mixedR, settings.eq, sampleRate);
    return { left: mixedL, right: mixedR };
  }
  applyEq(outL, outR, settings.eq, sampleRate);
  return { left: outL, right: outR };
}

export function peak(buf: Float32Array): number {
  let p = 0;
  for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]!));
  return p;
}

export function energy(buf: Float32Array): number {
  let e = 0;
  for (let i = 0; i < buf.length; i++) e += buf[i]! * buf[i]!;
  return e;
}
