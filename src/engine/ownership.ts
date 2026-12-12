export interface Strike {
  tokenId: string;
  note: number;
  part: string;
  held: boolean;
  latched: boolean;
}

export class Ownership {
  private strikes = new Map<string, Strike>();
  private pedal = new Map<string, boolean>();
  panelSustain = false;

  pedalDown(owner: string): void {
    this.pedal.set(owner, true);
  }

  pedalUp(owner: string): string[] {
    this.pedal.set(owner, false);
    if (this.anyPedal()) return [];
    const released: string[] = [];
    for (const s of this.strikes.values()) {
      if (s.latched && !s.held) {
        released.push(s.tokenId);
      }
    }
    for (const id of released) this.strikes.delete(id);
    return released;
  }

  anyPedal(): boolean {
    if (this.panelSustain) return true;
    for (const down of this.pedal.values()) if (down) return true;
    return false;
  }

  attack(tokenId: string, note: number, part: string): void {
    this.strikes.set(tokenId, { tokenId, note, part, held: true, latched: false });
  }

  release(tokenId: string): "stopped" | "latched" | "missing" {
    const s = this.strikes.get(tokenId);
    if (!s) return "missing";
    s.held = false;
    if (this.anyPedal()) {
      s.latched = true;
      return "latched";
    }
    this.strikes.delete(tokenId);
    return "stopped";
  }

  panic(): void {
    this.strikes.clear();
    this.pedal.clear();
    this.panelSustain = false;
  }

  active(): Strike[] {
    return [...this.strikes.values()];
  }
}
