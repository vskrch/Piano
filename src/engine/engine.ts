import type { AttackToken, PartId, PrepState, SettingsSnapshot } from "../../contracts/engine";
import { frequencyHz, playbackRate, soundingMidi } from "../music/pitch";
import { buildZoneIndex, resolveAttackIndexed, resolveReleaseIndexed, type ZoneIndex } from "../packs/manifest";
import type { LoadedPack } from "../packs/loader";
import { releaseNoiseGain, tailTiming, zoneTimbre, zoneVelocityGain } from "./pcm";
import { Ownership } from "./ownership";
import { PolyphonyAllocator } from "./polyphony";
import { buildEffects, type EffectBus } from "./effects";
import { DEFAULT_EFFECTS, damperReleaseSec, type EffectSettings } from "./dsp";

export interface VoiceRuntime {
  handleId: number;
  token: AttackToken;
  part: PartId;
  sounding: number;
  a4Hz: number;
  velocity: number;
  startedAt: number;
  sources: AudioBufferSourceNode[];
  gain: GainNode;
  filter: BiquadFilterNode | null;
  releaseSec: number;
  /** Grand pianos have no dampers from F6 up; those strings ring out after the key is released. */
  undamped: boolean;
  /** Context time when a looped tail is inaudible; the source is already scheduled to stop then. */
  silentAt: number;
}

/** Lowest MIDI note without a damper on a concert grand. */
export const UNDAMPED_FROM = 89;
const RELEASE_NOISE_LEVEL = 0.72;
// Fade time constants and stop delays: every stop lands at least ~85 dB down, so no fade ends in a click.
const RESTRIKE_TAU = 0.07;
const RESTRIKE_STOP = 0.75;
const STEAL_TAU = 0.005;
const STEAL_STOP = 0.05;
const PANIC_TAU = 0.006;
const PANIC_STOP = 0.07;
const RELEASE_STOP_TAUS = 10.4;

const defaultSettings = (): SettingsSnapshot => ({
  version: 1,
  transpose: 0,
  a4Hz: 440,
  master: 0.8,
  partGain: { main: 1, dual: 0.7, split: 0.8 },
  partOctave: { main: 0, dual: 0, split: 0 },
  splitPoint: 54,
  dualEnabled: false,
  splitEnabled: false,
  sustainPanel: false,
});

function isLive(ctx: BaseAudioContext): ctx is AudioContext {
  return typeof AudioContext !== "undefined" && ctx instanceof AudioContext;
}

export class PianoEngine {
  state: PrepState = "locked";
  settings: SettingsSnapshot = defaultSettings();
  pack: LoadedPack | null = null;
  readonly ownership = new Ownership();
  readonly allocator: PolyphonyAllocator;
  context: BaseAudioContext | null = null;
  fetchDuringPlay = 0;
  decodeDuringPlay = 0;
  private master: GainNode | null = null;
  private partGains: Record<PartId, GainNode> | null = null;
  private capture: GainNode | null = null;
  private dry: GainNode | null = null;
  effects: EffectBus | null = null;
  effectSettings: EffectSettings = { ...DEFAULT_EFFECTS };
  bypassEffects = false;
  private clicks = new Map<OscillatorNode, "metro" | "count">();
  private voices = new Map<string, VoiceRuntime[]>();
  /** Damper-noise sources outlive their note and are not in `voices`, so Panic still has to reach them. */
  private releaseNoises = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();
  private startLock = false;
  private generation = 0;
  private buffers = new Map<string, AudioBuffer>();
  private zoneIndex: ZoneIndex | null = null;
  onAudioStateChange: ((state: string) => void) | undefined;

  /** `polyphony` caps simultaneous voices (48 on qualified devices); further notes steal the quietest or oldest. */
  constructor(opts: { polyphony?: number } = {}) {
    this.allocator = new PolyphonyAllocator(Math.max(1, Math.floor(opts.polyphony ?? 48)));
  }

  snapshot(): SettingsSnapshot {
    return {
      ...this.settings,
      partGain: { ...this.settings.partGain },
      partOctave: { ...this.settings.partOctave },
      version: this.settings.version,
    };
  }

  unlockFromGesture(): AudioContext {
    const current = this.context;
    if (current && isLive(current) && current.state !== "closed") {
      if (current.state !== "running") void current.resume().catch(() => undefined);
      return current;
    }
    // iOS mutes Web Audio in silent mode unless the page declares itself a playback app.
    const session = typeof navigator !== "undefined" ? (navigator as Navigator & { audioSession?: { type: string } }).audioSession : undefined;
    if (session) session.type = "playback";
    const ctx = new AudioContext({ latencyHint: "interactive" });
    ctx.onstatechange = () => {
      if (this.context !== ctx || this.state !== "ready") return;
      this.onAudioStateChange?.(ctx.state === "running" ? "running" : ctx.state);
    };
    this.attach(ctx);
    return ctx;
  }

  /** Builds the voice graph on a context. Offline contexts render exports and audio QA through this same path. */
  attach(ctx: BaseAudioContext): void {
    this.context = ctx;
    this.buildGraph(ctx);
  }

  /** Shares another engine's decoded buffers so an offline render needs no second decode. */
  adopt(source: PianoEngine): void {
    if (source.state !== "ready" || !source.pack || !source.zoneIndex) throw new Error("source engine is not ready");
    this.pack = source.pack;
    this.buffers = source.buffers;
    this.zoneIndex = source.zoneIndex;
    this.state = "ready";
    this.setSettings({ ...source.snapshot() });
    this.setEffects(source.effectSettings);
  }

  /** Device output latency (ms) the browser reports for the live context, when it reports one. */
  outputLatencyMs(): number | null {
    const ctx = this.context;
    if (!ctx || !isLive(ctx)) return null;
    const total = (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
    return total > 0 ? total * 1000 : null;
  }

  private buildGraph(ctx: BaseAudioContext): void {
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.master;
    this.capture = ctx.createGain();
    this.dry = ctx.createGain();
    this.dry.gain.value = 1;
    this.partGains = {
      main: ctx.createGain(),
      dual: ctx.createGain(),
      split: ctx.createGain(),
    };
    for (const part of ["main", "dual", "split"] as PartId[]) {
      const g = this.partGains[part];
      g.gain.value = this.settings.partGain[part];
      g.connect(this.dry);
    }
    this.effects = buildEffects(ctx, this.master);
    this.dry.connect(this.effects.input);
    this.master.connect(ctx.destination);
    this.master.connect(this.capture);
  }

  setEffectBypass(bypass: boolean): void {
    this.effectSettings = { ...this.effectSettings, bypass };
    this.bypassEffects = bypass;
    this.effects?.apply(this.effectSettings);
  }

  setEffects(patch: Partial<EffectSettings>): void {
    this.effectSettings = { ...this.effectSettings, ...patch };
    this.bypassEffects = this.effectSettings.bypass;
    this.effects?.apply(this.effectSettings);
  }

  stopClicks(group?: "metro" | "count"): void {
    for (const [osc, owner] of this.clicks) {
      if (group && group !== owner) continue;
      osc.stop();
      this.clicks.delete(osc);
    }
  }

  click(accent: boolean, when?: number, level = 0.2, group: "metro" | "count" = "metro"): void {
    if (!this.context || !this.master) return;
    const osc = this.context.createOscillator();
    const g = this.context.createGain();
    osc.type = "triangle";
    osc.frequency.value = accent ? 1320 : 880;
    g.gain.value = 0.0001;
    osc.connect(g);
    g.connect(this.master);
    const t = when ?? this.context.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
    osc.onended = () => {
      this.clicks.delete(osc);
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    osc.start(t);
    osc.stop(t + 0.045);
    this.clicks.set(osc, group);
  }

  async switchPack(pack: LoadedPack): Promise<void> {
    const previous = this.pack;
    const previousBuffers = this.buffers;
    const previousIndex = this.zoneIndex;
    try {
      await this.prepare(pack);
      if (this.state !== "ready") {
        this.pack = previous;
        this.buffers = previousBuffers;
        this.zoneIndex = previousIndex;
        throw new Error("pack switch did not become ready");
      }
    } catch (e) {
      this.pack = previous;
      this.buffers = previousBuffers;
      this.zoneIndex = previousIndex;
      if (previous) this.state = "ready";
      throw e;
    }
  }

  prepareProgress = 0;

  /**
   * Copies the pack's PCM into AudioBuffers, then drops the decoded copies. The drop happens only
   * after the ready commit so an interrupted prepare leaves the pack reusable for a retry.
   */
  async prepare(pack: LoadedPack, onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.startLock) return;
    const previousState = this.state;
    this.startLock = true;
    this.state = "preparing";
    this.prepareProgress = 0;
    const gen = ++this.generation;
    try {
      const ctx = this.context;
      if (!ctx) throw new Error("audio locked");
      const buffers = new Map<string, AudioBuffer>();
      const names = [...pack.samples.keys()];
      if (!names.length) throw new Error("pack preparation incomplete");
      let done = 0;
      for (const name of names) {
        const pcm = pack.samples.get(name)!;
        if (gen !== this.generation) {
          this.state = previousState;
          throw new Error("pack preparation interrupted");
        }
        const buf = ctx.createBuffer(pcm.channels.length, pcm.frames, pcm.sampleRate);
        for (let c = 0; c < pcm.channels.length; c++) buf.copyToChannel(pcm.channels[c]!, c);
        buffers.set(name, buf);
        done += 1;
        this.prepareProgress = done / Math.max(1, names.length);
        onProgress?.(done, names.length);
      }
      if (gen !== this.generation) {
        this.state = previousState;
        throw new Error("pack preparation interrupted");
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        this.state = "interrupted";
        return;
      }
      // A retried prepare must never commit an empty shell: this catches a second pass over a
      // pack whose samples were already released by a previous successful prepare.
      if (buffers.size < names.length) {
        this.state = previousState;
        throw new Error("pack preparation incomplete");
      }
      this.pack = pack;
      this.buffers = buffers;
      this.zoneIndex = buildZoneIndex(pack.manifest);
      this.state = "ready";
      for (const name of names) pack.samples.delete(name);
      if (pack.loadDeferred) void this.loadDeferred(pack, gen);
    } catch (e) {
      if (this.state === "preparing") this.state = previousState;
      throw e;
    } finally {
      this.startLock = false;
    }
  }

  /** Decodes release tails after the instrument is playable; a late note-off simply has no damper sample yet. */
  private async loadDeferred(pack: LoadedPack, generation: number): Promise<void> {
    const loader = pack.loadDeferred;
    if (!loader) return;
    let samples: Awaited<ReturnType<typeof loader>>;
    try {
      samples = await loader();
    } catch {
      return;
    }
    if (this.pack !== pack || this.generation !== generation || this.state !== "ready" || !this.context) return;
    try {
      const buffers = new Map(this.buffers);
      for (const [name, pcm] of samples) {
        if (buffers.has(name)) continue;
        const buf = this.context.createBuffer(pcm.channels.length, pcm.frames, pcm.sampleRate);
        for (let c = 0; c < pcm.channels.length; c++) buf.copyToChannel(pcm.channels[c]!, c);
        buffers.set(name, buf);
      }
      this.buffers = buffers;
    } catch {
      /* the attack layer remains playable even if a release asset cannot be decoded */
    }
  }

  setSettings(patch: Partial<SettingsSnapshot>): void {
    this.settings = {
      ...this.settings,
      ...patch,
      version: this.settings.version + 1,
      partGain: { ...this.settings.partGain, ...(patch.partGain ?? {}) },
      partOctave: { ...this.settings.partOctave, ...(patch.partOctave ?? {}) },
    };
    this.ownership.panelSustain = this.settings.sustainPanel;
    const now = this.context?.currentTime ?? 0;
    this.master?.gain.setTargetAtTime(this.settings.master, now, 0.015);
    if (this.partGains) {
      for (const part of ["main", "dual", "split"] as PartId[]) {
        this.partGains[part].gain.setTargetAtTime(this.settings.partGain[part], now, 0.015);
      }
    }
  }

  partsFor(physical: number): PartId[] {
    const parts: PartId[] = [];
    if (this.settings.splitEnabled && physical <= this.settings.splitPoint) {
      parts.push("split");
      return parts;
    }
    parts.push("main");
    if (this.settings.dualEnabled) parts.push("dual");
    return parts;
  }

  /** The pitches (MIDI) the speakers sound for a key: one per part that plays it, after Transpose and part octaves. */
  soundingNotes(physical: number): number[] {
    const pitches = this.partsFor(physical).map((part) => soundingMidi(physical, this.settings.transpose, this.settings.partOctave[part]));
    return [...new Set(pitches)];
  }

  /** Samples are chosen by the pitch that sounds, clamped to the pack, so transposed notes keep their timbre. */
  private zoneKey(sounding: number): number {
    const [lo, hi] = this.pack?.manifest.key_range ?? [sounding, sounding];
    return Math.max(lo, Math.min(hi, sounding));
  }

  noteOn(token: AttackToken, velocity: number, when?: number, recordingCents?: number): void {
    if (this.state !== "ready" || !this.context || !this.pack || !this.partGains || !this.zoneIndex) return;
    const ctx = this.context;
    // Non-blocking recovery if OS suspended/interrupted audio after backgrounding or headphone change
    if (isLive(ctx) && ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => undefined);
    }
    const now = when ?? ctx.currentTime;
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    // A token id struck again before it was stopped (keyboard keys, pedal-latched notes) must not orphan voices.
    const previous = this.voices.get(token.id);
    if (previous) {
      for (const v of previous) this.fadeVoice(v, now, RESTRIKE_TAU, RESTRIKE_STOP);
      this.voices.delete(token.id);
    }
    this.ownership.attack(token.id, token.note, "live");
    const started: VoiceRuntime[] = [];
    for (const part of this.partsFor(token.note)) {
      const sounding = soundingMidi(token.note, this.settings.transpose, this.settings.partOctave[part]);
      let zone;
      try {
        zone = resolveAttackIndexed(this.zoneIndex, this.zoneKey(sounding), vel);
      } catch {
        continue;
      }
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      this.dampSameNote(sounding, part, now);
      const targetGain = zoneVelocityGain(zone, vel);
      const alloc = this.allocator.allocate(token.id, part, targetGain, now);
      if (alloc.stolen) this.stopHandle(alloc.stolen.id, now);

      const gain = ctx.createGain();
      // 1 ms onset ramp prevents a digital click if a sample starts mid-waveform, without audible latency
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain), now + 0.001);

      const a4Hz = recordingCents != null && Number.isFinite(recordingCents) && Math.abs(recordingCents) <= 50
        ? 440 * 2 ** (recordingCents / 1200) : this.settings.a4Hz;
      const rate = playbackRate({ sounding, root: zone.root, cents: zone.cents, a4Hz });
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      let silentAt = Number.POSITIVE_INFINITY;
      if (zone.loop_start != null && zone.loop_end != null && zone.loop_end > zone.loop_start) {
        src.loop = true;
        src.loopStart = zone.loop_start / buffer.sampleRate;
        src.loopEnd = zone.loop_end / buffer.sampleRate;
        const tail = tailTiming(zone, buffer.sampleRate, rate);
        if (tail) {
          gain.gain.setTargetAtTime(0, now + tail.startSec, tail.tau);
          if (tail.knee) gain.gain.setTargetAtTime(0, now + tail.knee.atSec, tail.knee.tau);
          silentAt = now + tail.silentSec;
        }
      }

      // A lowpass that close to Nyquist only adds its resonance bump, so open voices skip the filter entirely.
      const timbre = this.bypassEffects ? null : zoneTimbre(zone, vel, sounding);
      let filter: BiquadFilterNode | null = null;
      if (timbre && (timbre.type === "highshelf" || timbre.hz < ctx.sampleRate * 0.45)) {
        filter = ctx.createBiquadFilter();
        filter.type = timbre.type;
        filter.frequency.value = timbre.hz;
        if (timbre.type === "highshelf") filter.gain.value = timbre.gainDb;
        else filter.Q.value = 0.7;
        src.connect(filter);
        filter.connect(gain);
      } else {
        src.connect(gain);
      }
      gain.connect(this.partGains[part]);

      const runtime: VoiceRuntime = {
        handleId: alloc.handle.id,
        token,
        part,
        sounding,
        a4Hz,
        velocity: vel,
        startedAt: now,
        sources: [src],
        gain,
        filter,
        releaseSec: damperReleaseSec(sounding, zone.release_sec),
        undamped: sounding >= UNDAMPED_FROM,
        silentAt,
      };
      src.onended = () => {
        this.allocator.release(runtime.handleId);
        // The tail can end before note-off; drop the runtime from either map entry
        // so a late release cannot try to fade a source that already finished.
        for (const key of [token.id, `ring:${runtime.handleId}`]) {
          const list = this.voices.get(key);
          if (!list) continue;
          const keep = list.filter((v) => v !== runtime);
          if (keep.length) this.voices.set(key, keep);
          else this.voices.delete(key);
        }
        try {
          src.disconnect();
          filter?.disconnect();
          gain.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      src.start(now);
      if (Number.isFinite(silentAt)) src.stop(silentAt);
      started.push(runtime);
    }
    this.voices.set(token.id, started);
    if (this.ownership.anyPedal()) {
      this.effects?.setPedalResonance(true, this.allocator.count);
    }
  }

  noteOff(token: AttackToken, when?: number): void {
    const result = this.ownership.release(token.id);
    // The lookahead player may stop a note before its scheduled release.
    if (result === "missing" && this.voices.get(token.id)?.[0]?.token === token) {
      this.stopToken(token.id, true, when);
      return;
    }
    if (result !== "stopped") return;
    this.stopToken(token.id, false, when);
  }

  /** Silences a note at once with no damper sound, even under the pedal or scheduled for later. */
  cancelNote(token: AttackToken, when?: number): void {
    this.ownership.release(token.id);
    this.stopToken(token.id, true, when);
  }

  pedal(owner: string, down: boolean, when?: number): void {
    if (down) {
      this.ownership.pedalDown(owner);
      this.effects?.setPedalResonance(true, this.allocator.count);
    } else {
      const released = this.ownership.pedalUp(owner);
      for (const id of released) this.stopToken(id, false, when);
      this.effects?.setPedalResonance(this.ownership.anyPedal(), this.allocator.count);
    }
  }

  panic(): void {
    this.stopClicks();
    // Do not bump the pack generation here: a deferred release-tail load started after `prepare`
    // would be discarded forever, and pressing Stop is not a reason to cancel pack loading.
    this.ownership.panic();
    for (const id of [...this.voices.keys()]) this.stopToken(id, true);
    const now = this.context?.currentTime ?? 0;
    for (const noise of [...this.releaseNoises]) {
      noise.gain.gain.cancelScheduledValues(now);
      noise.gain.gain.setTargetAtTime(0, now, PANIC_TAU);
      try {
        noise.src.stop(now + PANIC_STOP);
      } catch {
        /* already stopped by its own onended */
      }
      this.releaseNoises.delete(noise);
    }
    this.allocator.clear();
    this.effects?.setPedalResonance(false, 0);
  }

  liveVoiceCount(): number {
    return this.allocator.count;
  }

  private fadeVoice(v: VoiceRuntime, now: number, tau: number, stopAfter: number): void {
    this.allocator.markReleasing(v.handleId);
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0, now, tau);
    const stopAt = now < v.startedAt ? now : Math.min(v.silentAt, now + stopAfter);
    for (const src of v.sources) {
      try {
        src.stop(stopAt);
      } catch {
        this.allocator.release(v.handleId);
      }
    }
  }

  /** Re-striking a ringing string damps its earlier vibration instead of stacking another voice on it. */
  private dampSameNote(sounding: number, part: PartId, now: number): void {
    for (const [key, list] of this.voices) {
      if (!list.some((v) => v.sounding === sounding && v.part === part)) continue;
      const keep: VoiceRuntime[] = [];
      for (const v of list) {
        if (v.sounding === sounding && v.part === part) this.fadeVoice(v, now, RESTRIKE_TAU, RESTRIKE_STOP);
        else keep.push(v);
      }
      if (keep.length) this.voices.set(key, keep);
      else this.voices.delete(key);
    }
  }

  private stopToken(tokenId: string, immediate = false, when?: number): void {
    const list = this.voices.get(tokenId);
    if (!list) return;
    const now = when ?? this.context?.currentTime ?? 0;
    // Keep scheduled voices reachable by Stop and Panic until the source ends.
    const scheduled = !immediate && now > (this.context?.currentTime ?? 0) && list[0]?.token.sourceId !== "offline";
    if (!scheduled) this.voices.delete(tokenId);
    let damped: VoiceRuntime | undefined;
    for (const v of list) {
      if (immediate) {
        this.fadeVoice(v, now, PANIC_TAU, PANIC_STOP);
        continue;
      }
      const ringsOut = v.undamped && (Number.isFinite(v.silentAt) || !v.sources.some((s) => s.loop));
      if (ringsOut) {
        this.allocator.markReleasing(v.handleId);
        if (!scheduled) this.voices.set(`ring:${v.handleId}`, [v]);
        continue;
      }
      const tau = Math.max(0.008, v.releaseSec / 4.2);
      this.fadeVoice(v, now, tau, tau * RELEASE_STOP_TAUS);
      damped ??= v;
    }
    if (damped) this.spawnRelease(damped, now);
  }

  private spawnRelease(voice: VoiceRuntime, now: number): void {
    if (!this.context || !this.pack || !this.partGains || !this.zoneIndex) return;
    const ctx = this.context;
    const heldSec = Math.max(0, now - voice.startedAt);
    const zones = resolveReleaseIndexed(this.zoneIndex, this.zoneKey(voice.sounding), voice.velocity);
    for (const zone of zones) {
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      const gain = ctx.createGain();
      gain.gain.value = releaseNoiseGain(zone, voice.velocity, heldSec) * RELEASE_NOISE_LEVEL;
      gain.connect(this.partGains[voice.part]);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate({
        sounding: voice.sounding,
        root: zone.root,
        cents: zone.cents,
        a4Hz: voice.a4Hz,
      });
      const noise = { src, gain };
      src.onended = () => {
        this.releaseNoises.delete(noise);
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      src.connect(gain);
      this.releaseNoises.add(noise);
      if (now > ctx.currentTime) voice.sources.push(src);
      src.start(now);
    }
  }

  private stopHandle(id: number, now: number): void {
    for (const [key, list] of this.voices) {
      const gone = list.filter((v) => v.handleId === id);
      if (!gone.length) continue;
      for (const v of gone) this.fadeVoice(v, now, STEAL_TAU, STEAL_STOP);
      const keep = list.filter((v) => v.handleId !== id);
      if (keep.length) this.voices.set(key, keep);
      else this.voices.delete(key);
    }
    this.allocator.release(id);
  }
}

export { frequencyHz };
