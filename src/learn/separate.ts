import { add, concat, conv2d, depthToSpace, leakyRelu, mean, mul, relu, sigmoid, tensor1d, tensor4d, tidy, type Tensor, type Tensor1D, type Tensor4D } from "@tensorflow/tfjs";
import { fftRadix2 } from "./transcribe";
import { tensorOf, type Weights } from "./weights";

/**
 * Vocal separation with Spleeter's 2-stems vocal U-Net (Deezer, MIT). At 22.05 kHz a 2048/512 STFT has exactly
 * the bin frequencies and frame times of Spleeter's 4096/1024 STFT at 44.1 kHz. Only bins below 5.5 kHz are
 * separated: they hold every sung fundamental and the harmonics a pitch tracker needs, at half the cost.
 */
export const SEPARATION_RATE = 22_050;
const N_FFT = 2048;
const HOP = 512;
const BINS = 512;
/** Frames per U-Net pass (11.9 s), the length Spleeter was trained on. */
const SEGMENT = 512;
/** A 2048-point frame at 22.05 kHz has half the magnitude of Spleeter's 4096-point frame at 44.1 kHz. */
const INPUT_GAIN = 2;

interface Layer {
  kernel: Tensor4D;
  bias: Tensor1D;
  scale?: Tensor1D;
  shift?: Tensor1D;
}

export interface Separator {
  readonly enc: readonly Layer[];
  readonly dec: readonly Layer[];
  readonly out: Layer;
  dispose(): void;
}

/** Output-phase taps of a 5-tap, stride-2 "same" transposed convolution, for input offsets -1, 0, +1. */
const PHASE_TAPS = [[3, 1, -1], [4, 2, 0]] as const;

/**
 * Rewrites a stride-2, 5x5, "same" transposed convolution (TF kernel [5, 5, out, in]) as one 3x3 convolution
 * with 4*out channels followed by depthToSpace(2). The WebAssembly backend runs ordinary convolutions through
 * XNNPACK but transposed ones on a slow reference path; the result is identical.
 */
export function polyphaseKernel(kernel: Float32Array, outC: number, inC: number): Float32Array {
  const poly = new Float32Array(9 * inC * 4 * outC);
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const phase = py * 2 + px;
      for (let ty = 0; ty < 3; ty++) {
        for (let tx = 0; tx < 3; tx++) {
          const a = PHASE_TAPS[py]![ty]!;
          const b = PHASE_TAPS[px]![tx]!;
          if (a < 0 || b < 0) continue;
          for (let c = 0; c < inC; c++) {
            for (let o = 0; o < outC; o++) {
              poly[((ty * 3 + tx) * inC + c) * 4 * outC + phase * outC + o] = kernel[((a * 5 + b) * outC + o) * inC + c]!;
            }
          }
        }
      }
    }
  }
  return poly;
}

export function createSeparator(weights: Weights): Separator {
  const vec = (name: string) => tensor1d(tensorOf(weights, name).data);
  const enc: Layer[] = [];
  for (let l = 0; l < 6; l++) {
    const k = tensorOf(weights, `enc${l}.kernel`);
    let [kh, kw, inC, outC] = k.shape as [number, number, number, number];
    let data = k.data;
    if (l === 0) {
      // Both input channels carry the same mono spectrogram, so one channel with the summed kernel is exact.
      data = new Float32Array(kh * kw * outC);
      for (let i = 0; i < kh * kw; i++) {
        for (let o = 0; o < outC; o++) data[i * outC + o] = k.data[(i * inC) * outC + o]! + k.data[(i * inC + 1) * outC + o]!;
      }
      inC = 1;
    }
    enc.push({
      kernel: tensor4d(data, [kh, kw, inC, outC]),
      bias: vec(`enc${l}.bias`),
      ...(l < 5 ? { scale: vec(`enc${l}.scale`), shift: vec(`enc${l}.shift`) } : {}),
    });
  }
  const dec: Layer[] = [];
  for (let l = 0; l < 6; l++) {
    const k = tensorOf(weights, `dec${l}.kernel`);
    const [, , outC, inC] = k.shape as [number, number, number, number];
    const bias = tensorOf(weights, `dec${l}.bias`).data;
    const tiled = new Float32Array(4 * outC);
    for (let p = 0; p < 4; p++) tiled.set(bias, p * outC);
    dec.push({
      kernel: tensor4d(polyphaseKernel(k.data, outC, inC), [3, 3, inC, 4 * outC]),
      bias: tensor1d(tiled),
      scale: vec(`dec${l}.scale`),
      shift: vec(`dec${l}.shift`),
    });
  }
  const outK = tensorOf(weights, "out.kernel");
  const out: Layer = { kernel: tensor4d(outK.data, outK.shape as [number, number, number, number]), bias: vec("out.bias") };
  const all = [...enc, ...dec, out];
  return {
    enc, dec, out,
    dispose: () => {
      for (const layer of all) for (const t of [layer.kernel, layer.bias, layer.scale, layer.shift]) t?.dispose();
    },
  };
}

/** Soft vocal mask for one [SEGMENT x BINS] magnitude block, from the U-Net's sigmoid output. */
export function vocalMask(sep: Separator, magnitude: Float32Array, frames = SEGMENT): Float32Array {
  return tidy(() => {
    const skips: Tensor4D[] = [];
    let h: Tensor4D = tensor4d(magnitude, [1, frames, BINS, 1]);
    sep.enc.forEach((layer) => {
      const c = add<Tensor4D>(conv2d(h, layer.kernel, 2, "same"), layer.bias);
      skips.push(c);
      if (layer.scale && layer.shift) h = leakyRelu(add<Tensor4D>(mul<Tensor4D>(c, layer.scale), layer.shift), 0.2);
    });
    // The decoder starts from the last convolution before its batch norm, as in Spleeter's graph.
    h = skips[5]!;
    sep.dec.forEach((layer, i) => {
      const up = relu(depthToSpace(add<Tensor4D>(conv2d(h, layer.kernel, 1, "same"), layer.bias), 2));
      h = add<Tensor4D>(mul<Tensor4D>(up, layer.scale!), layer.shift!);
      if (i < 5) h = concat([skips[4 - i]!, h], 3);
    });
    const masks: Tensor = sigmoid(add(conv2d(h, sep.out.kernel, 1, "same", "NHWC", 2), sep.out.bias));
    return mean(masks, 3).dataSync() as Float32Array;
  });
}

let hannCache: Float32Array | null = null;
function hann(): Float32Array {
  if (!hannCache) hannCache = Float32Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT));
  return hannCache;
}

/**
 * The separated singing voice, sample-aligned with the input (22.05 kHz mono). The STFT runs one U-Net segment at
 * a time, so memory stays bounded for long recordings.
 */
export function separateVocals(sep: Separator, pcm: Float32Array, onProgress: (fraction: number) => void = () => undefined): Float32Array {
  const win = hann();
  const frames = 1 + Math.ceil(pcm.length / HOP);
  const vocals = new Float32Array(pcm.length);
  const re = new Float32Array(N_FFT);
  const im = new Float32Array(N_FFT);
  const spectrum = new Float32Array(SEGMENT * BINS * 2);
  const magnitude = new Float32Array(SEGMENT * BINS);
  for (let seg = 0; seg < frames; seg += SEGMENT) {
    onProgress(seg / frames);
    const count = Math.min(SEGMENT, frames - seg);
    magnitude.fill(0);
    for (let t = 0; t < count; t++) {
      const start = (seg + t) * HOP;
      for (let i = 0; i < N_FFT; i++) {
        re[i] = (pcm[start + i] ?? 0) * win[i]!;
        im[i] = 0;
      }
      fftRadix2(re, im);
      for (let f = 0; f < BINS; f++) {
        spectrum[(t * BINS + f) * 2] = re[f]!;
        spectrum[(t * BINS + f) * 2 + 1] = im[f]!;
        magnitude[t * BINS + f] = Math.hypot(re[f]!, im[f]!) * INPUT_GAIN;
      }
    }
    const mask = vocalMask(sep, magnitude);
    for (let t = 0; t < count; t++) {
      // Inverse FFT of the masked, Hermitian spectrum via conj(FFT(conj(X))) / N; bins from 5.5 kHz up stay silent.
      re.fill(0);
      im.fill(0);
      for (let f = 0; f < BINS; f++) {
        const m = mask[t * BINS + f]!;
        const r = spectrum[(t * BINS + f) * 2]! * m;
        const i = spectrum[(t * BINS + f) * 2 + 1]! * m;
        re[f] = r;
        im[f] = -i;
        if (f > 0) {
          re[N_FFT - f] = r;
          im[N_FFT - f] = i;
        }
      }
      fftRadix2(re, im);
      const start = (seg + t) * HOP;
      const end = Math.min(N_FFT, pcm.length - start);
      for (let i = 0; i < end; i++) vocals[start + i] = vocals[start + i]! + (re[i]! / N_FFT) * win[i]!;
    }
  }
  // Weighted overlap-add: a periodic Hann at 75 % overlap sums w^2 to 1.5 wherever four frames cover a sample.
  for (let s = 0; s < vocals.length; s++) {
    let norm = 1.5;
    if (s < N_FFT - HOP) {
      norm = 0;
      for (let start = s - (s % HOP); start >= 0 && s - start < N_FFT; start -= HOP) norm += win[s - start]! ** 2;
    }
    vocals[s] = norm > 1e-6 ? vocals[s]! / norm : 0;
  }
  onProgress(1);
  return vocals;
}
