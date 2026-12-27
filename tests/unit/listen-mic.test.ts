import { describe, expect, it } from "vitest";
import { NoteDetector } from "../../src/listen/detector";
import type { HeardEvent } from "../../src/listen/detector";
import { MicError, openMic, startListenLoop } from "../../src/listen/mic";
import type { AudioContextLike, AudioSessionLike, MicHandle } from "../../src/listen/mic";

class FakeNode {
  outputs: unknown[] = [];
  disconnected = 0;
  connect(destination: unknown): unknown {
    this.outputs.push(destination);
    return destination;
  }
  disconnect(): void {
    this.disconnected++;
  }
}
class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  filled: Float32Array | null = null;
  getFloatTimeDomainData(array: Float32Array): void {
    this.filled = array;
    array.fill(0.25);
  }
}
class FakeGain extends FakeNode {
  gain = { value: 1 };
}
class FakeTrack {
  stopped = 0;
  readonly listeners = new Map<string, (() => void)[]>();
  stop(): void {
    this.stopped++;
  }
  addEventListener(type: string, cb: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  fire(type: string): void {
    for (const cb of this.listeners.get(type) ?? []) cb();
  }
}

function fakeContext() {
  const source = new FakeNode();
  const analyser = new FakeAnalyser();
  const gain = new FakeGain();
  const destination = { name: "destination" };
  const streams: unknown[] = [];
  const ctx = {
    sampleRate: 48000,
    currentTime: 12.5,
    destination,
    createMediaStreamSource: (s: unknown) => {
      streams.push(s);
      return source;
    },
    createAnalyser: () => analyser,
    createGain: () => gain,
  };
  return { ctx: ctx as unknown as AudioContextLike, raw: ctx, source, analyser, gain, destination, streams };
}

function fakeDevices(outcome: "ok" | { name: string } | "plain") {
  const tracks = [new FakeTrack(), new FakeTrack()];
  const calls: unknown[] = [];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  const devices = {
    getUserMedia: async (constraints: unknown) => {
      calls.push(constraints);
      if (outcome === "ok") return stream;
      if (outcome === "plain") throw "boom";
      const e = new Error("nope");
      e.name = outcome.name;
      throw e;
    },
  } as unknown as Pick<MediaDevices, "getUserMedia">;
  return { devices, tracks, calls, stream };
}

describe("openMic", () => {
  it("asks for raw audio and wires source -> analyser -> muted gain -> destination", async () => {
    const f = fakeContext();
    const d = fakeDevices("ok");
    const handle = await openMic(f.ctx, { mediaDevices: d.devices, audioSession: null });
    expect(d.calls).toEqual([{ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }]);
    expect(f.streams).toEqual([d.stream]);
    expect(f.analyser.fftSize).toBe(8192);
    expect(f.analyser.smoothingTimeConstant).toBe(0);
    expect(f.gain.gain.value).toBe(0);
    expect(f.source.outputs).toEqual([f.analyser]);
    expect(f.analyser.outputs).toEqual([f.gain]);
    expect(f.gain.outputs).toEqual([f.destination]);
    expect(handle.sampleRate).toBe(48000);
    expect(handle.fftSize).toBe(8192);
  });

  it("reads the analyser's time-domain data and the context clock", async () => {
    const f = fakeContext();
    const handle = await openMic(f.ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: null });
    const into = new Float32Array(8192);
    handle.read(into);
    expect(f.analyser.filled).toBe(into);
    expect(into[100]).toBe(0.25);
    expect(handle.time()).toBe(12.5);
    f.raw.currentTime = 13;
    expect(handle.time()).toBe(13);
  });

  it("stops every track and disconnects every node, once", async () => {
    const f = fakeContext();
    const d = fakeDevices("ok");
    const handle = await openMic(f.ctx, { mediaDevices: d.devices, audioSession: null });
    handle.stop();
    handle.stop();
    expect(d.tracks.map((t) => t.stopped)).toEqual([1, 1]);
    expect(f.source.disconnected).toBe(1);
    expect(f.analyser.disconnected).toBe(1);
    expect(f.gain.disconnected).toBe(1);
  });

  it("maps permission failures to denied", async () => {
    for (const name of ["NotAllowedError", "SecurityError"]) {
      await expect(openMic(fakeContext().ctx, { mediaDevices: fakeDevices({ name }).devices, audioSession: null })).rejects.toMatchObject({
        name: "MicError",
        state: "denied",
      });
    }
  });

  it("maps every other failure to error", async () => {
    for (const outcome of [{ name: "NotFoundError" }, "plain"] as const) {
      const err = await openMic(fakeContext().ctx, { mediaDevices: fakeDevices(outcome).devices, audioSession: null }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MicError);
      expect((err as MicError).state).toBe("error");
    }
  });

  it("reports unsupported when there is no mediaDevices or no getUserMedia", async () => {
    const none = await openMic(fakeContext().ctx, { audioSession: null }).catch((e: unknown) => e);
    expect(none).toMatchObject({ state: "unsupported" });
    const noFn = await openMic(fakeContext().ctx, { mediaDevices: {} as unknown as Pick<MediaDevices, "getUserMedia">, audioSession: null }).catch((e: unknown) => e);
    expect(noFn).toMatchObject({ state: "unsupported" });
  });

  it("stops the tracks and reports error when the graph cannot be built", async () => {
    const f = fakeContext();
    f.raw.createAnalyser = () => {
      throw new Error("no analyser");
    };
    const d = fakeDevices("ok");
    const session: AudioSessionLike = { type: "playback" };
    await expect(openMic(f.ctx, { mediaDevices: d.devices, audioSession: session })).rejects.toMatchObject({ state: "error" });
    expect(d.tracks.map((t) => t.stopped)).toEqual([1, 1]);
    expect(session.type).toBe("playback");
  });
});

describe("iOS audio session", () => {
  it("switches to play-and-record for capture and restores the previous type exactly once on stop", async () => {
    const session: AudioSessionLike = { type: "playback" };
    const writes: string[] = [];
    const watched = new Proxy(session, {
      set(target, key, value) {
        writes.push(String(value));
        return Reflect.set(target, key, value);
      },
    });
    const handle = await openMic(fakeContext().ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: watched });
    expect(session.type).toBe("play-and-record");
    handle.stop();
    handle.stop();
    expect(session.type).toBe("playback");
    expect(writes).toEqual(["play-and-record", "playback"]);
  });

  it("restores the previous type when getUserMedia fails", async () => {
    const session: AudioSessionLike = { type: "auto" };
    await expect(openMic(fakeContext().ctx, { mediaDevices: fakeDevices({ name: "NotAllowedError" }).devices, audioSession: session })).rejects.toMatchObject({ state: "denied" });
    expect(session.type).toBe("auto");
  });

  it("restores the type from before the first of two overlapping captures, after the last one stops", async () => {
    const session: AudioSessionLike = { type: "playback" };
    const [a, b] = await Promise.all([
      openMic(fakeContext().ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: session }),
      openMic(fakeContext().ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: session }),
    ]);
    a.stop();
    expect(session.type).toBe("play-and-record");
    a.stop();
    expect(session.type).toBe("play-and-record");
    b.stop();
    expect(session.type).toBe("playback");
    const c = await openMic(fakeContext().ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: session });
    expect(session.type).toBe("play-and-record");
    c.stop();
    expect(session.type).toBe("playback");
  });

  it("reports error and keeps nothing held when the session refuses the capture type", async () => {
    let type = "playback";
    const session = {
      get type() {
        return type;
      },
      set type(value: string) {
        if (value === "play-and-record") throw new Error("InvalidStateError");
        type = value;
      },
    };
    const d = fakeDevices("ok");
    await expect(openMic(fakeContext().ctx, { mediaDevices: d.devices, audioSession: session })).rejects.toMatchObject({ name: "MicError", state: "error" });
    expect(d.calls).toHaveLength(0);
    expect(session.type).toBe("playback");
  });

  it("works when the browser has no audioSession", async () => {
    const f = fakeContext();
    const handle = await openMic(f.ctx, { mediaDevices: fakeDevices("ok").devices, audioSession: null });
    expect(() => handle.stop()).not.toThrow();
  });

  it("finds navigator.audioSession by default and tolerates its absence", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const session: AudioSessionLike = { type: "playback" };
    try {
      Object.defineProperty(globalThis, "navigator", { value: { audioSession: session, mediaDevices: fakeDevices("ok").devices }, configurable: true });
      const handle = await openMic(fakeContext().ctx);
      expect(session.type).toBe("play-and-record");
      handle.stop();
      expect(session.type).toBe("playback");

      Object.defineProperty(globalThis, "navigator", { value: { mediaDevices: fakeDevices("ok").devices }, configurable: true });
      await expect(openMic(fakeContext().ctx)).resolves.toBeDefined();

      Object.defineProperty(globalThis, "navigator", { value: undefined, configurable: true });
      await expect(openMic(fakeContext().ctx)).rejects.toMatchObject({ state: "unsupported" });
    } finally {
      if (original) Object.defineProperty(globalThis, "navigator", original);
      else delete (globalThis as { navigator?: unknown }).navigator;
    }
  });
});

describe("losing the input", () => {
  it("tells the listener when a track ends or is muted, until stop", async () => {
    const d = fakeDevices("ok");
    const handle = await openMic(fakeContext().ctx, { mediaDevices: d.devices, audioSession: null });
    const lost: string[] = [];
    handle.onEnded?.((reason) => lost.push(reason));
    d.tracks[0]!.fire("mute");
    d.tracks[0]!.fire("unmute");
    d.tracks[1]!.fire("ended");
    handle.stop();
    d.tracks[0]!.fire("ended");
    expect(lost).toEqual(["muted", "unmuted", "ended"]);
  });
});

describe("startListenLoop", () => {
  function fakeHandle(): MicHandle & { reads: number } {
    const h = {
      sampleRate: 48000,
      fftSize: 8192,
      reads: 0,
      read(into: Float32Array) {
        h.reads++;
        into.fill(0);
      },
      time: () => h.reads / 60,
      stop() {},
    };
    return h;
  }
  function manualScheduler() {
    let next = 1;
    const pending = new Map<number, () => void>();
    const cancelled: number[] = [];
    return {
      raf: (cb: () => void) => {
        pending.set(next, cb);
        return next++;
      },
      cancel: (id: number) => {
        cancelled.push(id);
        pending.delete(id);
      },
      frame() {
        const [id, cb] = [...pending][0] ?? [];
        if (id === undefined || !cb) return false;
        pending.delete(id);
        cb();
        return true;
      },
      pending: () => pending.size,
      cancelled,
    };
  }
  const stubDetector = (events: (HeardEvent | null)[], level = -42) => {
    const calls: { length: number; time: number }[] = [];
    return {
      calls,
      detector: {
        update: (latest: Float32Array, time: number) => {
          calls.push({ length: latest.length, time });
          return events[calls.length - 1] ?? null;
        },
        get level() {
          return level;
        },
      } as unknown as NoteDetector,
    };
  };

  it("updates the detector once per frame with the newest samples and the stream time", () => {
    const h = fakeHandle();
    const s = manualScheduler();
    const { detector, calls } = stubDetector([]);
    startListenLoop(h, detector, () => undefined, undefined, s);
    for (let i = 0; i < 5; i++) expect(s.frame()).toBe(true);
    expect(calls).toHaveLength(5);
    expect(calls.every((c) => c.length === 8192)).toBe(true);
    expect(calls.map((c) => c.time)).toEqual([1 / 60, 2 / 60, 3 / 60, 4 / 60, 5 / 60]);
  });

  it("passes events and levels to the callbacks", () => {
    const event: HeardEvent = { onsetTime: 1, analysisTime: 1.2, notes: [60], salience: new Map([[60, 1]]), levelDb: -20 };
    const s = manualScheduler();
    const { detector } = stubDetector([null, event, null], -33);
    const heard: HeardEvent[] = [];
    const levels: number[] = [];
    startListenLoop(fakeHandle(), detector, (e) => heard.push(e), (db) => levels.push(db), s);
    s.frame();
    s.frame();
    s.frame();
    expect(heard).toEqual([event]);
    expect(levels).toEqual([-33, -33, -33]);
  });

  it("stops scheduling once the returned stop function runs", () => {
    const s = manualScheduler();
    const { detector, calls } = stubDetector([]);
    const stop = startListenLoop(fakeHandle(), detector, () => undefined, undefined, s);
    s.frame();
    stop();
    expect(s.cancelled).toHaveLength(1);
    expect(s.pending()).toBe(0);
    expect(s.frame()).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("does not process a frame that was already queued when stop ran", () => {
    let queued: (() => void) | undefined;
    const schedule = { raf: (cb: () => void) => ((queued = cb), 1), cancel: () => undefined };
    const { detector, calls } = stubDetector([]);
    const stop = startListenLoop(fakeHandle(), detector, () => undefined, undefined, schedule);
    stop();
    queued?.();
    expect(calls).toHaveLength(0);
  });

  it("keeps polling after a frame throws and hands the error to onError", () => {
    const s = manualScheduler();
    let calls = 0;
    const detector = {
      update: () => {
        calls++;
        if (calls === 1) throw new Error("bad frame");
        return null;
      },
      level: -50,
    } as unknown as NoteDetector;
    const errors: unknown[] = [];
    const levels: number[] = [];
    startListenLoop(fakeHandle(), detector, () => undefined, (db) => levels.push(db), s, (e) => errors.push(e));
    s.frame();
    s.frame();
    expect(errors).toEqual([new Error("bad frame")]);
    expect(levels).toEqual([-50]);
    expect(s.pending()).toBe(1);
  });

  it("stops and rethrows a frame's error once when there is no onError", () => {
    const s = manualScheduler();
    const thrower = { update: () => null, level: -50 } as unknown as NoteDetector;
    const stop = startListenLoop(fakeHandle(), thrower, () => undefined, () => {
      throw new Error("level meter broke");
    }, s);
    expect(() => s.frame()).toThrow("level meter broke");
    expect(s.pending()).toBe(0);
    expect(s.frame()).toBe(false);
    expect(() => stop()).not.toThrow();
  });

  it("uses requestAnimationFrame when no scheduler is given", () => {
    const g = globalThis as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
    const saved = { raf: g.requestAnimationFrame, cancel: g.cancelAnimationFrame };
    const log: string[] = [];
    g.requestAnimationFrame = (cb: () => void) => {
      log.push("raf");
      void cb;
      return 7;
    };
    g.cancelAnimationFrame = (id: number) => log.push(`cancel ${id}`);
    try {
      const stop = startListenLoop(fakeHandle(), stubDetector([]).detector, () => undefined);
      stop();
      expect(log).toEqual(["raf", "cancel 7"]);
    } finally {
      g.requestAnimationFrame = saved.raf;
      g.cancelAnimationFrame = saved.cancel;
    }
  });
});
