export function estimateHz(samples: Float32Array, sampleRate: number, minHz = 20, maxHz = 5000): number | null {
  const crossed = estimateHzZeroCross(samples, sampleRate, minHz, maxHz);
  if (crossed != null) return crossed;
  return estimateHzAutocorr(samples, sampleRate, minHz, maxHz);
}

function estimateHzZeroCross(samples: Float32Array, sampleRate: number, minHz: number, maxHz: number): number | null {
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    if (a <= 0 && b > 0) {
      const frac = a === b ? 0 : -a / (b - a);
      const t = i - 1 + frac;
      if (first < 0) first = t;
      last = t;
      count += 1;
    }
  }
  if (count < 4 || last <= first) return null;
  const hz = ((count - 1) * sampleRate) / (last - first);
  if (hz < minHz || hz > maxHz) return null;
  return hz;
}

function estimateHzAutocorr(samples: Float32Array, sampleRate: number, minHz: number, maxHz: number): number | null {
  if (samples.length < 64) return null;
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(samples.length - 2, Math.floor(sampleRate / minHz));
  const scores: number[] = [];
  let bestLag = -1;
  let best = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let n1 = 0;
    let n2 = 0;
    const n = samples.length - lag;
    for (let i = 0; i < n; i++) {
      const a = samples[i]!;
      const b = samples[i + lag]!;
      corr += a * b;
      n1 += a * a;
      n2 += b * b;
    }
    const score = corr / Math.sqrt((n1 || 1) * (n2 || 1));
    scores[lag] = score;
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || best < 0.3) return null;
  const prev = scores[bestLag - 1] ?? best;
  const next = scores[bestLag + 1] ?? best;
  const denom = prev - 2 * best + next;
  const delta = denom === 0 ? 0 : 0.5 * (prev - next) / denom;
  return sampleRate / (bestLag + delta);
}

export function centsOff(measured: number, expected: number): number {
  return 1200 * Math.log2(measured / expected);
}
