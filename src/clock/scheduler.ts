import { clicksInWindow, type ClickEvent, type MetronomeConfig } from "./metronome";

export class AudioScheduler {
  generation = 0;
  horizonSec = 0.1;
  private lastClickTime = -1;
  scheduled: ClickEvent[] = [];

  bump(): number {
    this.generation += 1;
    this.lastClickTime = -1;
    this.scheduled = [];
    return this.generation;
  }

  replenish(cfg: MetronomeConfig, origin: number, now: number, runningGen: number): ClickEvent[] {
    if (runningGen !== this.generation) return [];
    const from = Math.max(now, this.lastClickTime + 1e-9);
    const to = now + this.horizonSec;
    const clicks = clicksInWindow(cfg, origin, from, to, true);
    const fresh: ClickEvent[] = [];
    for (const c of clicks) {
      if (c.time <= this.lastClickTime) continue;
      this.scheduled.push(c);
      this.lastClickTime = c.time;
      fresh.push(c);
    }
    return fresh;
  }
}
