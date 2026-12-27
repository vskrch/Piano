import type { HeardEvent, NoteDetector } from "./detector";

export type MicState = "off" | "asking" | "on" | "denied" | "unsupported" | "error";

export class MicError extends Error {
  constructor(
    readonly state: "denied" | "unsupported" | "error",
    message: string,
  ) {
    super(message);
    this.name = "MicError";
  }
}

/** The slice of the Web Audio graph the listener needs, so tests can pass fakes. */
export interface AudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}
export interface AnalyserLike extends AudioNodeLike {
  fftSize: number;
  smoothingTimeConstant: number;
  getFloatTimeDomainData(array: Float32Array<ArrayBuffer>): void;
}
export interface GainLike extends AudioNodeLike {
  gain: { value: number };
}
export interface AudioContextLike {
  readonly sampleRate: number;
  readonly currentTime: number;
  readonly destination: unknown;
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createAnalyser(): AnalyserLike;
  createGain(): GainLike;
}

/** iOS Safari's `navigator.audioSession`: capture needs "play-and-record", the engine plays under "playback". */
export interface AudioSessionLike {
  type: string;
}

export interface MicDeps {
  mediaDevices?: Pick<MediaDevices, "getUserMedia">;
  /** Pass `null` to say there is none; omitted means `navigator.audioSession` when it exists. */
  audioSession?: AudioSessionLike | null;
}

/** "unmuted" follows a "muted" when the system gives the input back. */
export type MicLoss = "ended" | "muted" | "unmuted";

export interface MicHandle {
  readonly sampleRate: number;
  readonly fftSize: number;
  /** Copies the newest `fftSize` samples, oldest first, into `into`. */
  read(into: Float32Array): void;
  /** Audio-clock time (s) of the newest sample. */
  time(): number;
  stop(): void;
  /**
   * Calls `cb` when the input stops delivering sound before `stop()`: "ended" when the device or permission is gone,
   * "muted" when the system took the input away (an iOS interruption such as a call), "unmuted" when it gives it back.
   * Always present on `openMic` handles.
   */
  onEnded?(cb: (reason: MicLoss) => void): void;
}

const CONSTRAINTS = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
const FFT_SIZE = 8192;
const CAPTURE_SESSION = "play-and-record";

function classify(error: unknown): MicError {
  const name = error instanceof Error ? error.name : typeof error === "object" && error !== null ? String((error as { name?: unknown }).name) : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "NotAllowedError" || name === "SecurityError") return new MicError("denied", message);
  return new MicError("error", message);
}

/** Open captures per audio session, so overlapping captures restore the type that was there before the first. */
const sessionHolds = new WeakMap<AudioSessionLike, { users: number; previous: string }>();

/** Switches the session to capture and returns the function that gives it back; only the last release restores. */
function holdSession(session: AudioSessionLike): () => void {
  const hold = sessionHolds.get(session) ?? { users: 0, previous: session.type };
  if (hold.users === 0) hold.previous = session.type;
  session.type = CAPTURE_SESSION;
  hold.users++;
  sessionHolds.set(session, hold);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    hold.users--;
    if (hold.users === 0) session.type = hold.previous;
  };
}

function defaultSession(): AudioSessionLike | undefined {
  return typeof navigator !== "undefined" ? (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession : undefined;
}

export async function openMic(ctx: AudioContextLike, deps: MicDeps = {}): Promise<MicHandle> {
  const devices = deps.mediaDevices ?? (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);
  if (!devices || typeof devices.getUserMedia !== "function") throw new MicError("unsupported", "This browser has no microphone access.");

  const session = deps.audioSession === undefined ? defaultSession() : (deps.audioSession ?? undefined);
  let restoreSession = (): void => undefined;
  let stream: MediaStream;
  try {
    if (session) restoreSession = holdSession(session);
    stream = await devices.getUserMedia(CONSTRAINTS);
  } catch (error) {
    restoreSession();
    throw classify(error);
  }

  let nodes: AudioNodeLike[];
  let analyser: AnalyserLike;
  try {
    const source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0;
    // Older WebKit only pulls an analyser that is wired to the destination, so route it through a muted gain.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(analyser);
    analyser.connect(mute);
    mute.connect(ctx.destination);
    nodes = [source, analyser, mute];
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    restoreSession();
    throw classify(error);
  }

  let stopped = false;
  const lossListeners: ((reason: MicLoss) => void)[] = [];
  const lost = (reason: MicLoss) => () => {
    if (!stopped) for (const cb of lossListeners) cb(reason);
  };
  for (const track of stream.getTracks()) {
    track.addEventListener?.("ended", lost("ended"));
    track.addEventListener?.("mute", lost("muted"));
    track.addEventListener?.("unmute", lost("unmuted"));
  }
  return {
    sampleRate: ctx.sampleRate,
    fftSize: analyser.fftSize,
    read: (into) => analyser.getFloatTimeDomainData(into as Float32Array<ArrayBuffer>),
    time: () => ctx.currentTime,
    stop() {
      if (stopped) return;
      stopped = true;
      for (const track of stream.getTracks()) track.stop();
      for (const node of nodes) node.disconnect();
      restoreSession();
    },
    onEnded: (cb) => {
      lossListeners.push(cb);
    },
  };
}

export interface Scheduler {
  raf: (cb: () => void) => number;
  cancel: (id: number) => void;
}

const browserScheduler: Scheduler = {
  raf: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

/**
 * Polls the microphone once per frame and feeds the detector. Returns the function that stops the loop.
 * A frame that throws goes to `onError` and the loop keeps polling; with no `onError` the loop stops and the error is
 * rethrown once.
 */
export function startListenLoop(
  handle: MicHandle,
  detector: NoteDetector,
  onEvent: (e: HeardEvent) => void,
  onLevel?: (db: number) => void,
  schedule: Scheduler = browserScheduler,
  onError?: (error: unknown) => void,
): () => void {
  const buffer = new Float32Array(handle.fftSize);
  let running = true;
  let frame = 0;
  const tick = (): void => {
    if (!running) return;
    frame = schedule.raf(tick);
    try {
      handle.read(buffer);
      const event = detector.update(buffer, handle.time());
      onLevel?.(detector.level);
      if (event) onEvent(event);
    } catch (error) {
      if (onError) return onError(error);
      running = false;
      schedule.cancel(frame);
      throw error;
    }
  };
  frame = schedule.raf(tick);
  return () => {
    running = false;
    schedule.cancel(frame);
  };
}
