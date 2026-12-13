import type { TakeEvent } from "./journal";

export type ReplayState = "stopped" | "playing" | "paused";

export class ReplayEngine {
  state: ReplayState = "stopped";
  cursor = 0;
  generation = 0;
  highlighted = new Set<number>();
  /** Playback token key -> MIDI, so an interrupted take cannot leave a note sounding. */
  active = new Map<string, number>();

  start(_events: TakeEvent[]): void {
    this.generation += 1;
    this.state = "playing";
    this.cursor = 0;
    this.highlighted.clear();
    this.active.clear();
  }

  pause(): void {
    if (this.state === "playing") this.state = "paused";
    this.generation += 1;
  }

  resume(): void {
    if (this.state === "paused") this.state = "playing";
  }

  stop(): void {
    this.state = "stopped";
    this.generation += 1;
    this.highlighted.clear();
    this.active.clear();
    this.cursor = 0;
  }

  /** Removes and returns notes whose note-off never arrived, for a clean external release. */
  drainActive(): Array<[string, number]> {
    const open = [...this.active.entries()];
    this.active.clear();
    return open;
  }

  advance(events: TakeEvent[], until: number, from: number): TakeEvent[] {
    if (this.state !== "playing") return [];
    const due: TakeEvent[] = [];
    while (this.cursor < events.length) {
      const ev = events[this.cursor]!;
      if (ev.t < from) {
        this.cursor += 1;
        continue;
      }
      if (ev.t > until) break;
      due.push(ev);
      const key = ev.tokenId ?? String(ev.serial);
      if (ev.kind === "on" && ev.note != null) {
        this.highlighted.add(ev.note);
        this.active.set(key, ev.note);
      }
      if (ev.kind === "off") {
        const note = this.active.get(key) ?? ev.note;
        this.active.delete(key);
        if (note != null && ![...this.active.values()].includes(note)) this.highlighted.delete(note);
      }
      this.cursor += 1;
    }
    return due;
  }
}

export function reconstructAt(events: TakeEvent[], time: number): { held: Set<number>; pedal: boolean } {
  const held = new Set<number>();
  const owners = new Map<string, number>();
  let pedal = false;
  const sorted = [...events].sort((a, b) => a.t - b.t || a.serial - b.serial);
  for (const ev of sorted) {
    if (ev.t > time) break;
    if (ev.kind === "on" && ev.tokenId && ev.note != null) {
      owners.set(ev.tokenId, ev.note);
      held.add(ev.note);
    } else if (ev.kind === "off" && ev.tokenId) {
      const note = owners.get(ev.tokenId);
      owners.delete(ev.tokenId);
      if (note != null && ![...owners.values()].includes(note)) held.delete(note);
    } else if (ev.kind === "pedal") {
      pedal = (ev.value ?? 0) >= 64;
    }
  }
  return { held, pedal };
}
