/** Band-limited resampling (Hann-windowed sinc, 16 taps a side, cut-off 0.9 x the lower Nyquist). */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  const cutoff = (0.45 * Math.min(fromRate, toRate)) / fromRate;
  const half = 16 * Math.max(1, ratio);
  for (let j = 0; j < out.length; j++) {
    const pos = j * ratio;
    const first = Math.max(0, Math.ceil(pos - half));
    const last = Math.min(input.length - 1, Math.floor(pos + half));
    let sum = 0;
    let weight = 0;
    for (let i = first; i <= last; i++) {
      const x = i - pos;
      const arg = 2 * cutoff * x;
      const sinc = arg === 0 ? 1 : Math.sin(Math.PI * arg) / (Math.PI * arg);
      const w = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / half));
      sum += input[i]! * w;
      weight += w;
    }
    out[j] = weight > 0 ? sum / weight : 0;
  }
  return out;
}
