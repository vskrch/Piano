export interface TakeEvent {
  serial: number;
  t: number;
  kind: "on" | "off" | "pedal" | "control";
  tokenId?: string;
  note?: number;
  velocity?: number;
  value?: number;
}

export interface JournalChunk {
  takeId: string;
  index: number;
  events: TakeEvent[];
  committed: boolean;
}

export class TakeJournal {
  private serial = 0;
  events: TakeEvent[] = [];
  recording = false;
  takeId = "";
  originMs = 0;
  private pending: TakeEvent[] = [];
  chunks: JournalChunk[] = [];
  chunkSize = 16;

  start(takeId = `take-${Date.now()}`, originMs = 0): void {
    this.recording = true;
    this.events = [];
    this.pending = [];
    this.chunks = [];
    this.serial = 0;
    this.takeId = takeId;
    this.originMs = originMs;
  }

  append(ev: Omit<TakeEvent, "serial">): JournalChunk | null {
    if (!this.recording) return null;
    const full: TakeEvent = { ...ev, t: ev.t - this.originMs, serial: ++this.serial };
    this.events.push(full);
    this.pending.push(full);
    if (this.pending.length >= this.chunkSize) return this.flush();
    return null;
  }

  flush(): JournalChunk | null {
    if (this.pending.length === 0) return null;
    const chunk: JournalChunk = {
      takeId: this.takeId,
      index: this.chunks.length,
      events: [...this.pending],
      committed: true,
    };
    this.chunks.push(chunk);
    this.pending = [];
    return chunk;
  }

  stop(): TakeEvent[] {
    this.flush();
    this.recording = false;
    return [...this.events];
  }

  recover(chunks: JournalChunk[]): TakeEvent[] {
    const committed = chunks.filter((c) => c.committed).sort((a, b) => a.index - b.index);
    const events = committed.flatMap((c) => c.events);
    this.events = events;
    this.chunks = committed;
    this.serial = events.reduce((m, e) => Math.max(m, e.serial), 0);
    return events;
  }
}

export function writeSmf(events: TakeEvent[], bpm = 120, opts?: { program?: number | null; bankMsb?: number; bankLsb?: number }): Uint8Array {
  const ticksPerQuarter = 480;
  const usPerQuarter = Math.round(60_000_000 / bpm);
  const bytes: number[] = [];
  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const push32 = (n: number) => {
    bytes.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  };
  const push16 = (n: number) => {
    bytes.push((n >>> 8) & 255, n & 255);
  };
  const track: number[] = [];
  const varLen = (n: number) => {
    const buf = [n & 0x7f];
    n >>= 7;
    while (n > 0) {
      buf.unshift((n & 0x7f) | 0x80);
      n >>= 7;
    }
    return buf;
  };
  track.push(...varLen(0), 0xff, 0x51, 0x03, (usPerQuarter >> 16) & 255, (usPerQuarter >> 8) & 255, usPerQuarter & 255);
  track.push(...varLen(0), 0xff, 0x58, 0x04, 4, 2, 24, 8);
  if (opts?.program != null) {
    if (opts.bankMsb != null) track.push(...varLen(0), 0xb0, 0, opts.bankMsb);
    if (opts.bankLsb != null) track.push(...varLen(0), 0xb0, 32, opts.bankLsb);
    track.push(...varLen(0), 0xc0, opts.program);
  }
  let lastTick = 0;
  const sorted = [...events].sort((a, b) => a.t - b.t || a.serial - b.serial);
  for (const ev of sorted) {
    const tick = Math.round((ev.t / 1000) * (bpm / 60) * ticksPerQuarter);
    const delta = Math.max(0, tick - lastTick);
    lastTick = tick;
    if (ev.kind === "on" && ev.note != null) {
      track.push(...varLen(delta), 0x90, ev.note, ev.velocity ?? 96);
    } else if (ev.kind === "off" && ev.note != null) {
      track.push(...varLen(delta), 0x80, ev.note, 0);
    } else if (ev.kind === "pedal") {
      track.push(...varLen(delta), 0xb0, 64, (ev.value ?? 0) >= 64 ? 127 : 0);
    }
  }
  track.push(...varLen(0), 0xff, 0x2f, 0x00);
  pushStr("MThd");
  push32(6);
  push16(0);
  push16(1);
  push16(ticksPerQuarter);
  pushStr("MTrk");
  push32(track.length);
  // A long take can produce more bytes than the JS argument limit allows in a spread push.
  for (const byte of track) bytes.push(byte);
  return new Uint8Array(bytes);
}

export function smfLossWarnings(opts: { certified: boolean; dual: boolean; split: boolean; a4Hz: number }): string[] {
  const w: string[] = [];
  if (!opts.certified) w.push("Non-addressable or uncertified preset cannot be written as Yamaha 001.");
  if (opts.dual || opts.split) w.push("Dual/split layers are not fully representable as a single MIDI channel.");
  if (opts.a4Hz !== 440) w.push("Master tune is not stored as a standard SMF controller.");
  w.push("MIDI preserves performance instructions, not rendered timbre.");
  return w;
}
