export type VelocityMode = "manual" | "position" | "pressure" | "estimated";
export type ResponseCurve = "off" | "soft" | "medium" | "hard";

export function clampVel(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(1, Math.min(127, Math.round(v)));
}

export function applyCurve(norm: number, curve: ResponseCurve): number {
  const x = Math.max(0, Math.min(1, norm));
  if (curve === "soft") return x ** 0.7;
  if (curve === "hard") return x ** 1.5;
  return x;
}

export function velocityFromPosition(y: number, height: number, curve: ResponseCurve): number {
  const n = height <= 0 ? 0.5 : Math.max(0, Math.min(1, y / height));
  return clampVel(1 + applyCurve(n, curve) * 126);
}

export function rejectConstantPressure(samples: number[]): boolean {
  if (samples.length < 3) return true;
  const first = samples[0]!;
  return samples.every((s) => Math.abs(s - first) < 1e-6 && Math.abs(s - 0.5) < 1e-6);
}

export function manualVelocity(value: number): number {
  return clampVel(value);
}
