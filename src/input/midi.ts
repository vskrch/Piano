export interface MidiHandlers {
  noteOn(note: number, velocity: number, channel: number, portId: string): void;
  noteOff(note: number, channel: number, portId: string): void;
  pedal(value: number, channel: number, portId: string): void;
  /** CC120 All Sound Off / CC123 All Notes Off: hardware can request silence without a disconnect. */
  allNotesOff?(portId: string): void;
  disconnected(portId: string): void;
}

export function parseMidiMessage(data: Uint8Array, portId: string, handlers: MidiHandlers): void {
  if (data.length < 3 || data[1]! > 127 || data[2]! > 127) return;
  const status = data[0]!;
  const cmd = status & 0xf0;
  const channel = status & 0x0f;
  const a = data[1]!;
  const b = data[2] ?? 0;
  if (cmd === 0x90 && b === 0) {
    handlers.noteOff(a, channel, portId);
    return;
  }
  if (cmd === 0x90) handlers.noteOn(a, b, channel, portId);
  else if (cmd === 0x80) handlers.noteOff(a, channel, portId);
  else if (cmd === 0xb0 && a === 64) handlers.pedal(b, channel, portId);
  else if (cmd === 0xb0 && (a === 120 || a === 123)) handlers.allNotesOff?.(portId);
}

export class MidiFifo {
  private seq = 0;
  private queues = new Map<string, string[]>();

  key(portId: string, channel: number, note: number): string {
    return `${portId}:${channel}:${note}`;
  }

  attack(portId: string, channel: number, note: number): string {
    const token = `midi-${portId}-${channel}-${note}-${++this.seq}`;
    const k = this.key(portId, channel, note);
    const q = this.queues.get(k) ?? [];
    q.push(token);
    this.queues.set(k, q);
    return token;
  }

  release(portId: string, channel: number, note: number): string | null {
    const k = this.key(portId, channel, note);
    const q = this.queues.get(k);
    if (!q || q.length === 0) return null;
    const token = q.shift()!;
    if (q.length === 0) this.queues.delete(k);
    else this.queues.set(k, q);
    return token;
  }

  /** Drops queued note-ons for one disconnected port without touching the other ports. */
  clearPort(portId: string): string[] {
    const ids: string[] = [];
    for (const [key, queue] of this.queues) {
      if (key.slice(0, key.lastIndexOf(":", key.lastIndexOf(":") - 1)) !== portId) continue;
      ids.push(...queue);
      this.queues.delete(key);
    }
    return ids;
  }

  clear(): string[] {
    const ids: string[] = [];
    for (const q of this.queues.values()) ids.push(...q);
    this.queues.clear();
    return ids;
  }
}

export type MidiAccessResult = "ok" | "denied" | "unsupported";

export async function requestMidi(handlers: MidiHandlers): Promise<MidiAccessResult> {
  if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") return "unsupported";
  try {
    const access = await navigator.requestMIDIAccess({ sysex: false });
    const bind = () => {
      for (const input of access.inputs.values()) {
        const portId = input.id;
        input.onmidimessage = (ev) => {
          if (ev.data) parseMidiMessage(ev.data, portId, handlers);
        };
      }
    };
    bind();
    access.onstatechange = (ev) => {
      bind();
      const port = ev.port;
      if (port?.type === "input" && port.state === "disconnected") handlers.disconnected(port.id);
    };
    return "ok";
  } catch {
    return "denied";
  }
}
