export interface VoiceHandle {
  id: number;
  tokenId: string;
  part: string;
  startedAt: number;
  releasing: boolean;
  gain: number;
}

export type StealReason = "quiet-releasing" | "quiet-latched" | "oldest-held";

export class PolyphonyAllocator {
  readonly max: number;
  private nextId = 1;
  private voices = new Map<number, VoiceHandle>();
  steals = 0;

  constructor(max = 48) {
    this.max = max;
  }

  get count(): number {
    return this.voices.size;
  }

  list(): VoiceHandle[] {
    return [...this.voices.values()];
  }

  allocate(tokenId: string, part: string, gain: number, now: number): { handle: VoiceHandle; stolen?: VoiceHandle; reason?: StealReason } {
    let stolen: VoiceHandle | undefined;
    let reason: StealReason | undefined;
    if (this.voices.size >= this.max) {
      const victim = this.pickVictim();
      stolen = victim.handle;
      reason = victim.reason;
      this.voices.delete(victim.handle.id);
      this.steals += 1;
    }
    const handle: VoiceHandle = {
      id: this.nextId++,
      tokenId,
      part,
      startedAt: now,
      releasing: false,
      gain,
    };
    this.voices.set(handle.id, handle);
    if (stolen && reason) return { handle, stolen, reason };
    return { handle };
  }

  markReleasing(id: number): void {
    const v = this.voices.get(id);
    if (v) v.releasing = true;
  }

  release(id: number): void {
    this.voices.delete(id);
  }

  clear(): void {
    this.voices.clear();
  }

  private pickVictim(): { handle: VoiceHandle; reason: StealReason } {
    const all = [...this.voices.values()];
    const releasing = all.filter((v) => v.releasing).sort((a, b) => a.gain - b.gain || a.startedAt - b.startedAt);
    if (releasing[0]) return { handle: releasing[0], reason: "quiet-releasing" };
    const quiet = [...all].sort((a, b) => a.gain - b.gain || a.startedAt - b.startedAt);
    const oldest = [...all].sort((a, b) => a.startedAt - b.startedAt || a.id - b.id);
    if (quiet[0] && quiet[0].gain < (oldest[0]?.gain ?? 1)) {
      return { handle: quiet[0], reason: "quiet-latched" };
    }
    return { handle: oldest[0]!, reason: "oldest-held" };
  }
}
