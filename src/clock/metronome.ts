import { beatDurationSec } from "./transport";

export interface MetronomeConfig {
  bpm: number;
  numerator: number;
  denominator: number;
  subdivision: number;
  accent: boolean;
  level: number;
  countInBars: number;
}

export interface ClickEvent {
  time: number;
  accent: boolean;
  beat: number;
  sub: number;
}

export function clampBpm(bpm: number): number {
  return Math.min(280, Math.max(11, bpm));
}

export function medianTap(intervals: number[]): number | null {
  if (intervals.length === 0) return null;
  const s = [...intervals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  if (med <= 0) return null;
  return clampBpm(60 / med);
}

export class TapTempo {
  private times: number[] = [];
  tap(now: number): number | null {
    if (this.times.length && now - this.times[this.times.length - 1]! > 2) this.times = [];
    this.times.push(now);
    if (this.times.length > 5) this.times.shift();
    if (this.times.length < 2) return null;
    const gaps: number[] = [];
    for (let i = 1; i < this.times.length; i++) gaps.push(this.times[i]! - this.times[i - 1]!);
    return medianTap(gaps);
  }
}

export function clicksInWindow(
  cfg: MetronomeConfig,
  origin: number,
  from: number,
  to: number,
  generationOk: boolean,
): ClickEvent[] {
  if (!generationOk || cfg.bpm < 11) return [];
  const beat = beatDurationSec(cfg.bpm, cfg.denominator);
  const step = beat / Math.max(1, cfg.subdivision);
  const out: ClickEvent[] = [];
  const startIndex = Math.max(0, Math.floor((from - origin) / step));
  for (let i = startIndex; ; i++) {
    const time = origin + i * step;
    if (time > to) break;
    if (time + 1e-9 < from) continue;
    const beatIndex = Math.floor(i / Math.max(1, cfg.subdivision));
    const sub = i % Math.max(1, cfg.subdivision);
    const pos = cfg.numerator <= 0 ? 0 : beatIndex % cfg.numerator;
    const accent = cfg.accent && cfg.numerator > 0 && pos === 0 && sub === 0;
    out.push({ time, accent, beat: pos, sub });
  }
  return out;
}

export function countInEnd(cfg: MetronomeConfig, origin: number): number {
  if (cfg.countInBars <= 0) return origin;
  const beats = Math.max(1, cfg.numerator) * cfg.countInBars;
  return origin + beats * beatDurationSec(cfg.bpm, cfg.denominator);
}
