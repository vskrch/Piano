// Minimal Web Audio stand-in for Node unit tests: records graph wiring and AudioParam automation.

export interface ParamEvent { type: string; value: number; time: number; tau?: number }

export class FakeParam {
  value: number;
  events: ParamEvent[] = [];
  constructor(value: number) {
    this.value = value;
  }
  setValueAtTime(value: number, time: number) { this.events.push({ type: "set", value, time }); return this; }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ type: "linear", value, time }); return this; }
  exponentialRampToValueAtTime(value: number, time: number) { this.events.push({ type: "exp", value, time }); return this; }
  setTargetAtTime(value: number, time: number, tau: number) { this.events.push({ type: "target", value, time, tau }); return this; }
  cancelScheduledValues(time: number) { this.events = this.events.filter((e) => e.time < time); this.events.push({ type: "cancel", value: 0, time }); return this; }
}

export class FakeNode {
  outputs: FakeNode[] = [];
  connect<T>(node: T): T {
    this.outputs.push(node as unknown as FakeNode);
    return node;
  }
  disconnect() { this.outputs = []; }
}

export class FakeGain extends FakeNode { gain = new FakeParam(1); }
export class FakeBiquad extends FakeNode { type = "lowpass"; frequency = new FakeParam(350); Q = new FakeParam(1); gain = new FakeParam(0); }
export class FakeDelay extends FakeNode { delayTime = new FakeParam(0); }
export class FakeConvolver extends FakeNode { buffer: FakeBuffer | null = null; }
export class FakeWaveShaper extends FakeNode { curve: Float32Array | null = null; oversample = "none"; }

export class FakeScheduled extends FakeNode {
  startedAt: number | undefined;
  stoppedAt: number | undefined;
  onended: (() => void) | null = null;
  start(time = 0) { this.startedAt = time; }
  stop(time = 0) {
    if (this.startedAt === undefined) throw new Error("InvalidStateError: stop before start");
    this.stoppedAt = time;
  }
  end() { this.onended?.(); }
}
export class FakeBufferSource extends FakeScheduled {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  playbackRate = new FakeParam(1);
}
export class FakeOscillator extends FakeScheduled { type = "sine"; frequency = new FakeParam(440); }

export class FakeBuffer {
  readonly data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  copyToChannel(src: Float32Array, channel: number) { this.data[channel]!.set(src.subarray(0, this.length)); }
  getChannelData(channel: number) { return this.data[channel]!; }
}

export class FakeContext {
  currentTime = 0;
  destination = new FakeNode();
  sources: FakeBufferSource[] = [];
  filters: FakeBiquad[] = [];
  constructor(readonly sampleRate = 48000) {}
  createGain() { return new FakeGain(); }
  createBiquadFilter() { const f = new FakeBiquad(); this.filters.push(f); return f; }
  createDelay() { return new FakeDelay(); }
  createConvolver() { return new FakeConvolver(); }
  createWaveShaper() { return new FakeWaveShaper(); }
  createChannelMerger() { return new FakeNode(); }
  createOscillator() { return new FakeOscillator(); }
  createBufferSource() { const s = new FakeBufferSource(); this.sources.push(s); return s; }
  createBuffer(channels: number, length: number, sampleRate: number) { return new FakeBuffer(channels, length, sampleRate); }
}

/** Stand-in for AudioContext: a live context with resume() and reported latency. */
export class FakeLiveContext extends FakeContext {
  state = "running";
  baseLatency = 0.005;
  outputLatency = 0.01;
  onstatechange: (() => void) | null = null;
  resumed = 0;
  constructor(_opts?: unknown) { super(48000); }
  resume() { this.resumed += 1; this.state = "running"; return Promise.resolve(); }
}

/** Stand-in for OfflineAudioContext whose render is silence of the requested length. */
export class FakeOfflineContext extends FakeContext {
  constructor(readonly channels: number, readonly length: number, sampleRate: number) { super(sampleRate); }
  startRendering() { return Promise.resolve(new FakeBuffer(this.channels, this.length, this.sampleRate)); }
}
