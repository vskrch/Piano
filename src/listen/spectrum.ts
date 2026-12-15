/** Hann window and a radix-2 FFT with preallocated buffers: no allocation after construction. */

export function hannWindow(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** Windowed magnitude spectrum of a real block of `n` samples (power of two), bins 0..n/2. */
export class SpectrumAnalyzer {
  readonly size: number;
  readonly window: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;
  /** Divides raw magnitudes so a full-scale sine reads about 1. */
  private readonly norm: number;

  constructor(size: number) {
    if (size < 8 || (size & (size - 1)) !== 0) throw new RangeError(`FFT size ${size} is not a power of two`);
    this.size = size;
    this.window = hannWindow(size);
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.cos = new Float32Array(size / 2);
    this.sin = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
    this.rev = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    let sum = 0;
    for (let i = 0; i < size; i++) sum += this.window[i]!;
    this.norm = 2 / sum;
  }

  /** `input` has `size` samples starting at `offset`; `out` receives size/2+1 magnitudes. */
  magnitude(input: Float32Array, out: Float32Array, offset = 0): void {
    const n = this.size;
    const { re, im, rev, window } = this;
    for (let i = 0; i < n; i++) {
      re[rev[i]!] = input[offset + i]! * window[i]!;
      im[i] = 0;
    }
    for (let half = 1, step = n >> 1; half < n; half <<= 1, step >>= 1) {
      for (let start = 0; start < n; start += half << 1) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = start + k;
          const b = a + half;
          const wr = this.cos[t]!;
          const wi = this.sin[t]!;
          const xr = re[b]! * wr - im[b]! * wi;
          const xi = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - xr;
          im[b] = im[a]! - xi;
          re[a] = re[a]! + xr;
          im[a] = im[a]! + xi;
        }
      }
    }
    const norm = this.norm;
    for (let i = 0; i <= n / 2; i++) out[i] = Math.hypot(re[i]!, im[i]!) * norm;
  }
}
