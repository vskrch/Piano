import { readFileSync } from "node:fs";
import * as nodeOrt from "onnxruntime-node";
import type { OrtLike, OrtTensorLike, StudioRuntime } from "../../src/learn/studioSeparate";

const PACK = "public/models/demucs-vocals-1";

export interface ParityFixture {
  input: { samples: number; params: { f0: number; vibratoHz: number; vibratoDepth: number; voiceGain: number; envHz: number; instruments: [number, number][]; noiseGain: number } };
  reference: { rms: number; sampleStride: number; vocalsMono: number[] };
  spec: { shape: number[]; picks: [number, number, number, number][] };
}

export const readParityFixture = (): ParityFixture => JSON.parse(readFileSync("tests/fixtures/demucs-vocals-parity.json", "utf8")) as ParityFixture;

/** The fixture's closed-form input (formula in the fixture and in tools/export_song_models.py), float64 maths then Float32. */
export function parityInput(fixture: ParityFixture): Float32Array {
  const { samples, params: p } = fixture.input;
  const out = new Float32Array(samples);
  let state = 12345;
  for (let n = 0; n < samples; n++) {
    const t = n / 44_100;
    const phase = 2 * Math.PI * p.f0 * t - ((p.f0 * p.vibratoDepth) / p.vibratoHz) * Math.cos(2 * Math.PI * p.vibratoHz * t) + (p.f0 * p.vibratoDepth) / p.vibratoHz;
    const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * p.envHz * t);
    let voice = 0;
    for (let k = 1; k <= 8; k++) voice += 0.75 ** (k - 1) * Math.sin(k * phase + 0.3 * (k - 1));
    let inst = 0;
    for (const [f, a] of p.instruments) for (let k = 1; k <= 4; k++) inst += a * 0.6 ** (k - 1) * Math.sin(2 * Math.PI * f * k * t + 0.7 * k);
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    out[n] = p.voiceGain * env * voice + inst + p.noiseGain * (2 * (state / 2 ** 32) - 1);
  }
  return out;
}

/** model.onnx, reassembled from the shipped parts. */
export function readModelBytes(): Uint8Array {
  const manifest = JSON.parse(readFileSync(`${PACK}/manifest.json`, "utf8")) as { parts: { name: string }[] };
  return new Uint8Array(Buffer.concat(manifest.parts.map((part) => readFileSync(`${PACK}/${part.name}`))));
}

/** A one-shot runtime on onnxruntime-node's CPU: a session takes `model` (and `pitchModel`) once. */
export const nodeRuntime = (model: Uint8Array | null, pitchModel: Uint8Array | null = null): StudioRuntime => ({
  ort: nodeOrt as unknown as OrtLike,
  model,
  pitchModel,
  executionProviders: ["cpu"],
  status: { engine: null, notes: [] },
});

export interface StereoFixture {
  input: { samples: number; params: { f0: number; vibratoHz: number; vibratoDepth: number; voiceGain: [number, number]; envHz: number; instruments: [number, number, number, number][]; noiseGain: number } };
  reference: { rms: number; sampleStride: number; vocalsMono: number[] };
  spec: { shape: number[]; picks: [number, number, number, number][] };
}

export const readStereoFixture = (): StereoFixture => JSON.parse(readFileSync("tests/fixtures/demucs-vocals-parity-stereo.json", "utf8")) as StereoFixture;

/** The stereo fixture's closed-form input (formula in the fixture): the voice is half as loud on the right, the instruments are panned. */
export function stereoInput(fixture: StereoFixture): { left: Float32Array; right: Float32Array } {
  const { samples, params: p } = fixture.input;
  const channels = [new Float32Array(samples), new Float32Array(samples)] as const;
  let state = 12345;
  for (let n = 0; n < samples; n++) {
    const t = n / 44_100;
    const phase = 2 * Math.PI * p.f0 * t - ((p.f0 * p.vibratoDepth) / p.vibratoHz) * Math.cos(2 * Math.PI * p.vibratoHz * t) + (p.f0 * p.vibratoDepth) / p.vibratoHz;
    const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * p.envHz * t);
    let harmonic = 0;
    for (let k = 1; k <= 8; k++) harmonic += 0.75 ** (k - 1) * Math.sin(k * phase + 0.3 * (k - 1));
    for (let c = 0; c < 2; c++) {
      let inst = 0;
      for (const [f, a, ...pan] of p.instruments) for (let k = 1; k <= 4; k++) inst += a * pan[c]! * 0.6 ** (k - 1) * Math.sin(2 * Math.PI * f * k * t + 0.7 * k);
      state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0; // update, then use
      channels[c]![n] = p.voiceGain[c]! * env * harmonic + inst + p.noiseGain * (2 * (state / 2 ** 32) - 1);
    }
  }
  return { left: channels[0], right: channels[1] };
}

export interface CrepeFixture {
  input: { samples: number; frameIndices: number[]; frames: number; audioSha256: string; framesSha256: string };
  reference: { argmax: number[]; activations: number[][] };
}

export const readCrepeFixture = (): CrepeFixture => {
  const fixture = JSON.parse(readFileSync("tests/fixtures/crepe-full-parity.json", "utf8")) as CrepeFixture & { input: CrepeFixture["input"] & { audioSha256?: string } };
  return fixture;
};

/** The CREPE fixture's closed-form 16 kHz audio (formula in the fixture), float64 maths then Float32. */
export function crepeAudio(samples: number): Float32Array {
  const audio = new Float32Array(samples);
  let state = 12345;
  for (let n = 0; n < samples; n++) {
    const t = n / 16_000;
    const ph = 2 * Math.PI * (110 * t + 75.1953125 * t * t);
    const env = 0.6 + 0.4 * Math.sin(2 * Math.PI * 1.7 * t);
    let voice = 0;
    let a = 1;
    for (let k = 1; k <= 6; k++) {
      voice += a * Math.sin(k * ph + 0.3 * (k - 1));
      a *= 0.7;
    }
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    audio[n] = env * voice + 0.02 * (2 * (state / 2 ** 32) - 1);
  }
  return audio;
}

export const readCrepeModel = (): Uint8Array => new Uint8Array(readFileSync("public/models/crepe-full-1/model.onnx"));

export const snrDb = (reference: ArrayLike<number>, test: ArrayLike<number>): number => {
  let signal = 0;
  let noise = 0;
  for (let i = 0; i < reference.length; i++) {
    signal += reference[i]! ** 2;
    noise += (reference[i]! - test[i]!) ** 2;
  }
  return 10 * Math.log10(signal / noise);
};

/**
 * A fake ORT Tensor that refuses what the real one refuses: data whose length is not the product of its dims. A
 * test double that took any buffer would let an oversized or short feed through that onnxruntime rejects.
 */
export class CheckedTensor implements OrtTensorLike {
  constructor(readonly type: string, readonly data: Float32Array, readonly dims: readonly number[]) {
    const size = dims.reduce((product, dim) => product * dim, 1);
    if (data.length !== size) throw new Error(`Tensor data length ${data.length} does not match dims [${dims.join(", ")}] (${size} values)`);
  }
  dispose(): void {}
}
