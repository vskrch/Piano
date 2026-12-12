export function rms(buf: Float32Array, start = 0, end = buf.length): number {
  let s = 0;
  const a = Math.max(0, start);
  const b = Math.min(buf.length, end);
  if (b <= a) return 0;
  for (let i = a; i < b; i++) s += buf[i]! * buf[i]!;
  return Math.sqrt(s / (b - a));
}

export function seamDeltaDb(leftRms: number, rightRms: number): number {
  const a = Math.max(leftRms, 1e-12);
  const b = Math.max(rightRms, 1e-12);
  return 20 * Math.log10(b / a);
}
