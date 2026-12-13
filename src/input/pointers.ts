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
  private static readonly TRACE_LIMIT = 2048;

  private recordTrace(trace: PointerTrace): void {
    if (this.traces.length >= PointerRouter.TRACE_LIMIT) this.traces.splice(0, PointerRouter.TRACE_LIMIT / 2);
    this.traces.push(trace);
  }

  constructor(
    private sink: PointerSink,
    private hit: (x: number, y: number) => number | null,
    private velocity: (x: number, y: number) => number,
  ) {}

  heldMidis(): number[] {
    return [...new Set([...this.active.values()].map((a) => a.midi))];
  }

  down(pointerId: number, x: number, y: number): void {
    if (this.last.has(pointerId)) this.up(pointerId);
    const midi = this.hit(x, y);
    this.last.set(pointerId, { x, y });
    this.recordTrace({ type: "down", pointerId, midi });
    if (midi == null) return;
    const tokenId = `p${pointerId}-${++this.seq}`;
    this.active.set(pointerId, { tokenId, midi });
    this.sink.down(tokenId, midi, this.velocity(x, y), pointerId);
  }

  move(pointerId: number, x: number, y: number): void {
    const prev = this.last.get(pointerId);
    if (!prev || (prev.x === x && prev.y === y)) return;
    this.last.set(pointerId, { x, y });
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
    if ((cur?.midi ?? null) === midi) return;
    this.recordTrace({ type: "move", pointerId, midi });
    if (cur) {
      this.sink.up(cur.tokenId, pointerId);
      this.active.delete(pointerId);
    }
    if (midi != null) {
      const tokenId = `p${pointerId}-${++this.seq}`;
      this.active.set(pointerId, { tokenId, midi });
      this.sink.down(tokenId, midi, this.velocity(x, y), pointerId);
    }
  }

  up(pointerId: number): void {
    const cur = this.active.get(pointerId);
    const trace: PointerTrace = { type: "up", pointerId, midi: cur?.midi ?? null };
    if (cur?.tokenId) trace.tokenId = cur.tokenId;
    this.recordTrace(trace);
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
    this.traces.length = 0;
  }
}
