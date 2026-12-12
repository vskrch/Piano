export class ReplayClock {
  private origin = 0;
  private pausedAt: number | null = null;

  start(nowSec: number): void {
    this.origin = nowSec;
    this.pausedAt = null;
  }

  pause(nowSec: number): void {
    if (this.pausedAt == null) this.pausedAt = nowSec;
  }

  resume(nowSec: number): void {
    if (this.pausedAt == null) return;
    this.origin += nowSec - this.pausedAt;
    this.pausedAt = null;
  }

  timeMs(nowSec: number): number {
    const t = this.pausedAt ?? nowSec;
    return Math.max(0, (t - this.origin) * 1000);
  }
}
