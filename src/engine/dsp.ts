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
  reverbDepth: 0.28,
  chorus: "off",
  chorusDepth: 0,
  eq: "piano",
  bypass: false,
};

/**
 * Velocity- and register-mapped acoustic piano hammer brilliance cutoff (Hz).
 * Soft touch yields warm felt-hammer rolloff (~1.6 kHz at middle C);
 * forte touch opens cleanly to full harmonic sparkle (~19 kHz).
 */
export function velocityBrightnessHz(velocity: number, midi: number): number {
  const v = Math.max(1, Math.min(127, velocity)) / 127;
  const regShift = Math.max(-0.2, Math.min(0.35, (midi - 60) / 72));
  const curved = v ** 1.35;
  const hz = 1350 + curved * 17650 + regShift * 1800 * (1 - curved * 0.6);
  return Math.max(1100, Math.min(20000, hz));
}

/**
 * Pitch-weighted natural grand piano damper release time (seconds).
 * Bass strings take longer to damp cleanly; upper treble damps briskly,
 * and the top undamped register (MIDI 88+) retains a gentle natural shimmer.
 */
export function damperReleaseSec(midi: number, baseReleaseSec?: number): number {
  const clamped = Math.max(21, Math.min(108, midi));
  if (clamped >= 88) return Math.max(baseReleaseSec ?? 0.22, 0.2);
  const norm = Math.max(0, Math.min(1, (clamped - 36) / 52));
  const acoustic = 0.25 - norm * 0.16;
  if (baseReleaseSec != null && Number.isFinite(baseReleaseSec) && baseReleaseSec > 0.03) {
    return Math.max(0.06, Math.min(0.35, 0.65 * acoustic + 0.35 * baseReleaseSec));
  }
  return acoustic;
}

/**
 * Subtle sympathetic string / soundboard bloom when the sustain pedal is depressed.
 */
export function sympatheticResonanceGain(sustainDown: boolean, activeVoices: number): number {
  if (!sustainDown) return 0;
  const density = Math.min(1, Math.max(0, activeVoices) / 10);
  return 0.055 + density * 0.075;
}

/**
 * Smooth soft-knee saturation for dense chords so speakers stay warm and clip-free.
 */
export function softLimit(sample: number): number {
  const a = Math.abs(sample);
  if (a <= 0.85) return sample;
  const excess = a - 0.85;
  const limited = 0.85 + 0.15 * Math.tanh(excess / 0.15);
  return sample < 0 ? -limited : limited;
}

/** Transparent below `knee`, then bends smoothly toward `ceiling`; never reaches full scale. */
export function softClip(x: number, knee = 0.8, ceiling = 0.98): number {
  const a = Math.abs(x);
  if (a <= knee) return x;
  const room = ceiling - knee;
  const y = knee + room * Math.tanh((a - knee) / room);
  return x < 0 ? -y : y;
}

/**
 * WaveShaper curve for softClip over inputs in ±range. The shaper sees input/range, so callers scale by 1/range
 * before it and by range after it. Zero latency, unlike DynamicsCompressorNode's fixed lookahead.
 */
export function softClipCurve(points = 4096, range = 4): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const u = (i / (points - 1)) * 2 - 1;
    curve[i] = softClip(u * range) / range;
  }
  return curve;
}

/**
 * Deterministic stereo acoustic impulse response with early reflections,
 * pre-delay, and progressive high-frequency air/wood damping (like Yamaha REV-X halls).
 */
export function impulseSamples(kind: ReverbId, sampleRate: number): { left: Float32Array; right: Float32Array } {
  const seconds = kind === "room" ? 0.78 : kind === "plate" ? 1.25 : kind === "hall" ? 2.1 : 0.01;
  const decay = kind === "plate" ? 2.1 : kind === "room" ? 3.2 : 2.55;
  const preDelaySec = kind === "hall" ? 0.018 : kind === "room" ? 0.008 : kind === "plate" ? 0.004 : 0;
  const n = Math.max(16, Math.floor(sampleRate * seconds));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  if (kind === "off") {
    left[0] = 1;
    right[0] = 1;
    return { left, right };
  }

  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Direct reference impulse (scaled modestly so wet tail never clips on convolution)
  left[0] = 0.45;
  right[0] = 0.45;

  // Asymmetric stereo early reflections for authentic wooden stage spatialization
  const reflections: Array<[number, number, number]> =
    kind === "hall"
      ? [
          [0.019, 0.24, 0.16],
          [0.027, 0.15, 0.23],
          [0.038, 0.19, 0.12],
          [0.051, 0.11, 0.18],
          [0.067, 0.14, 0.10],
          [0.084, 0.09, 0.13],
        ]
      : kind === "room"
        ? [
            [0.009, 0.26, 0.18],
            [0.015, 0.17, 0.24],
            [0.023, 0.15, 0.11],
            [0.034, 0.10, 0.14],
          ]
        : [
            [0.005, 0.22, 0.20],
            [0.011, 0.18, 0.19],
            [0.018, 0.16, 0.15],
            [0.029, 0.13, 0.14],
          ];

  for (const [sec, gl, gr] of reflections) {
    const idx = Math.floor(sec * sampleRate);
    if (idx > 0 && idx < n) {
      left[idx]! += gl;
      right[idx]! += gr;
    }
  }

  // Diffuse tail with progressive high-frequency damping (real halls absorb highs faster than lows)
  const start = Math.min(n - 1, Math.max(1, Math.floor(preDelaySec * sampleRate)));
  let lpL = 0;
  let lpR = 0;
  const tailScale = kind === "plate" ? 0.16 : kind === "room" ? 0.15 : 0.14;
  for (let i = start; i < n; i++) {
    const progress = (i - start) / Math.max(1, n - start);
    const env = (1 - progress) ** decay * Math.min(1, (i - start) / Math.max(1, sampleRate * 0.025));
    // Cutoff drops smoothly along tail -> warm, non-hissy concert decay
    const dampCoeff = kind === "plate" ? 0.42 - progress * 0.22 : 0.34 - progress * 0.24;
    const rawL = rnd();
    const rawR = rnd();
    lpL += dampCoeff * (rawL - lpL);
    lpR += dampCoeff * (rawR - lpR);
    left[i]! += lpL * env * tailScale;
    right[i]! += lpR * env * tailScale * (kind === "plate" ? 0.96 : 1);
  }

  return { left, right };
}

function mix(dryL: Float32Array, dryR: Float32Array, wetL: Float32Array, wetR: Float32Array, depth: number): void {
  const d = Math.max(0, Math.min(1, depth));
  for (let i = 0; i < dryL.length; i++) {
    dryL[i] = softLimit(dryL[i]! * (1 - d * 0.28) + (wetL[i] ?? 0) * d * 0.65);
    dryR[i] = softLimit(dryR[i]! * (1 - d * 0.28) + (wetR[i] ?? 0) * d * 0.65);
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

function chorus(src: Float32Array, sampleRate: number, depth: number, rateHz: number, phaseOffset = 0): Float32Array {
  const out = new Float32Array(src.length);
  const base = Math.floor(0.014 * sampleRate);
  const span = Math.floor(0.0045 * sampleRate);
  for (let i = 0; i < src.length; i++) {
    const mod = 0.5 + 0.5 * Math.sin((2 * Math.PI * rateHz * i) / sampleRate + phaseOffset);
    const delayF = base + span * mod;
    const d0 = Math.floor(delayF);
    const frac = delayF - d0;
    const s0 = i >= d0 ? src[i - d0]! : 0;
    const s1 = i >= d0 + 1 ? src[i - d0 - 1]! : 0;
    const delayed = s0 + (s1 - s0) * frac;
    out[i] = src[i]! * (1 - depth * 0.35) + delayed * depth * 0.65;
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
  const lowC = Math.min(0.2, 160 / sampleRate);
  const highC = Math.min(0.45, 3800 / sampleRate);
  const lowL = onePole(left, lowC);
  const lowR = onePole(right, lowC);
  const highL = onePole(left, highC);
  const highR = onePole(right, highC);
  for (let i = 0; i < left.length; i++) {
    const hl = left[i]! - highL[i]!;
    const hr = right[i]! - highR[i]!;
    if (eq === "bright") {
      left[i] = left[i]! + hl * 0.32;
      right[i] = right[i]! + hr * 0.32;
    } else if (eq === "warm") {
      left[i] = lowL[i]! * 0.45 + left[i]! * 0.78;
      right[i] = lowR[i]! * 0.45 + right[i]! * 0.78;
    } else if (eq === "bass") {
      left[i] = lowL[i]! * 0.72 + left[i]! * 0.62;
      right[i] = lowR[i]! * 0.72 + right[i]! * 0.62;
    } else {
      // Balanced concert grand voicing: subtle low body + airy top clarity
      left[i] = left[i]! + hl * 0.14 + (lowL[i]! - left[i]!) * -0.05;
      right[i] = right[i]! + hr * 0.14 + (lowR[i]! - right[i]!) * -0.05;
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
    const rate = settings.chorus === "chorus2" ? 0.78 : 0.38;
    const cL = chorus(outL, sampleRate, settings.chorusDepth, rate, 0);
    const cR = chorus(outR, sampleRate, settings.chorusDepth, rate * 1.09, Math.PI * 0.5);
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
