export function beatDurationSec(bpm: number, denominator: number): number {
  if (bpm < 11 || bpm > 280) throw new Error(`bpm ${bpm} out of range`);
  if (![2, 4, 8, 16].includes(denominator)) throw new Error(`bad denominator ${denominator}`);
  return (60 / bpm) * (4 / denominator);
}

export function beatFrame(index: number, bpm: number, denominator: number, sampleRate: number): number {
  return Math.round(index * beatDurationSec(bpm, denominator) * sampleRate);
}

export class Transport {
  generation = 0;
  running = false;
  bpm = 120;
  numerator = 4;
  denominator = 4;
  originTime = 0;

  start(now: number): void {
    this.generation += 1;
    this.running = true;
    this.originTime = now;
  }

  stop(): void {
    this.generation += 1;
    this.running = false;
  }

  setTempo(bpm: number, now: number, sampleRate: number): void {
    if (!this.running) {
      this.bpm = bpm;
      return;
    }
    const elapsed = now - this.originTime;
    const beats = elapsed / beatDurationSec(this.bpm, this.denominator);
    this.bpm = bpm;
    this.originTime = now - beats * beatDurationSec(this.bpm, this.denominator);
    void sampleRate;
  }
}
