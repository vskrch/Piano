import { PianoEngine } from "./engine";

export type ScheduledEvent =
  | { t: number; kind: "on"; id: string; note: number; velocity: number }
  | { t: number; kind: "off"; id: string; note: number }
  | { t: number; kind: "pedal"; down: boolean };

/** Effect parameters glide for ~0.1 s after attach, so offline material starts after this lead-in. */
export const OFFLINE_LEAD_IN_SEC = 0.25;

export function scheduleEvents(engine: PianoEngine, events: readonly ScheduledEvent[], offsetSec = OFFLINE_LEAD_IN_SEC): void {
  const ordered = [...events].sort((a, b) => a.t - b.t);
  for (const ev of ordered) {
    const when = offsetSec + ev.t;
    if (ev.kind === "on") {
      engine.noteOn({ id: ev.id, origin: "playback", sourceId: "offline", note: ev.note }, ev.velocity, when);
    } else if (ev.kind === "off") {
      engine.noteOff({ id: ev.id, origin: "playback", sourceId: "offline", note: ev.note }, when);
    } else {
      engine.pedal("offline", ev.down, when);
    }
  }
}

/** Renders events through the live engine graph (same samples, gains, filters and effects) into a buffer. */
export async function renderOffline(
  source: PianoEngine,
  events: readonly ScheduledEvent[],
  opts: { sampleRate: number; seconds: number },
): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.ceil((opts.seconds + OFFLINE_LEAD_IN_SEC) * opts.sampleRate));
  const ctx = new OfflineAudioContext(2, frames, opts.sampleRate);
  const engine = new PianoEngine();
  engine.attach(ctx);
  engine.adopt(source);
  scheduleEvents(engine, events);
  return ctx.startRendering();
}
