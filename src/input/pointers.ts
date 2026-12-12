export interface PointerTrace {
  type: string;
  pointerId: number;
  midi: number | null;
  tokenId?: string;
}

export interface PointerSink {
  down(tokenId: string, midi: number, velocity: number, pointerId: number): void;
  up(tokenId: string, pointerId: number): void;
}

interface Active {
  tokenId: string;
  midi: number;
}

interface Point {
  x: number;
  y: number;
}

export class PointerRouter {
  private active = new Map<number, Active>();
  private last = new Map<number, Point>();
  traces: PointerTrace[] = [];
  private seq = 0;

  constructor(
    private sink: PointerSink,
    private hit: (x: number, y: number) => number | null,
    private velocity: (x: number, y: number) => number,
  ) {}

  heldMidis(): number[] {
    return [...new Set([...this.active.values()].map((a) => a.midi))];
  }

  down(pointerId: number, x: number, y: number): void {
    const midi = this.hit(x, y);
    this.last.set(pointerId, { x, y });
    this.traces.push({ type: "down", pointerId, midi });
    if (midi == null) return;
    const tokenId = `p${pointerId}-${++this.seq}`;
    this.active.set(pointerId, { tokenId, midi });
    this.sink.down(tokenId, midi, this.velocity(x, y), pointerId);
  }

  move(pointerId: number, x: number, y: number): void {
    const prev = this.last.get(pointerId);
    this.last.set(pointerId, { x, y });
    if (!prev) {
      this.applyPoint(pointerId, x, y);
      return;
    }
    const dx = x - prev.x;
    const dy = y - prev.y;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(dist / 2));
    for (let i = 1; i <= steps; i++) {
      this.applyPoint(pointerId, prev.x + (dx * i) / steps, prev.y + (dy * i) / steps);
    }
  }

  private applyPoint(pointerId: number, x: number, y: number): void {
    const cur = this.active.get(pointerId);
    const midi = this.hit(x, y);
    this.traces.push({ type: "move", pointerId, midi });
    if (!cur) {
      if (midi != null) this.down(pointerId, x, y);
      return;
    }
    if (midi == null) {
      this.sink.up(cur.tokenId, pointerId);
      this.active.delete(pointerId);
      return;
    }
    if (midi !== cur.midi) {
      this.sink.up(cur.tokenId, pointerId);
      const tokenId = `p${pointerId}-${++this.seq}`;
      this.active.set(pointerId, { tokenId, midi });
      this.sink.down(tokenId, midi, this.velocity(x, y), pointerId);
    }
  }

  up(pointerId: number): void {
    const cur = this.active.get(pointerId);
    const trace: PointerTrace = { type: "up", pointerId, midi: cur?.midi ?? null };
    if (cur?.tokenId) trace.tokenId = cur.tokenId;
    this.traces.push(trace);
    this.last.delete(pointerId);
    if (!cur) return;
    this.sink.up(cur.tokenId, pointerId);
    this.active.delete(pointerId);
  }

  cancel(pointerId: number): void {
    this.up(pointerId);
  }

  panic(): void {
    for (const id of [...this.active.keys()]) this.up(id);
    this.last.clear();
  }
}
