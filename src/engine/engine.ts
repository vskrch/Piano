import type { AttackToken, PartId, PrepState, SettingsSnapshot } from "../../contracts/engine";
import { frequencyHz, playbackRate, soundingMidi } from "../music/pitch";
import {
  buildZoneIndex,
  resolveAttackIndexed,
  resolveReleaseIndexed,
  type ZoneIndex,
} from "../packs/manifest";
import type { LoadedPack } from "../packs/loader";
import { dbToGain, velocityGain } from "./pcm";
import { Ownership } from "./ownership";
import { PolyphonyAllocator } from "./polyphony";
import { buildEffects, type EffectBus } from "./effects";
import {
  DEFAULT_EFFECTS,
  damperReleaseSec,
  velocityBrightnessHz,
  type EffectSettings,
} from "./dsp";

export interface VoiceRuntime {
  handleId: number;
  token: AttackToken;
  part: PartId;
  sources: AudioBufferSourceNode[];
  gain: GainNode;
  filter: BiquadFilterNode | null;
  releaseSec: number;
}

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

export class PianoEngine {
  state: PrepState = "locked";
  settings: SettingsSnapshot = defaultSettings();
  pack: LoadedPack | null = null;
  readonly ownership = new Ownership();
  readonly allocator = new PolyphonyAllocator(48);
  context: AudioContext | null = null;
  fetchDuringPlay = 0;
  decodeDuringPlay = 0;
  private master: GainNode | null = null;
  private partGains: Record<PartId, GainNode> | null = null;
  private capture: GainNode | null = null;
  private dry: GainNode | null = null;
  effects: EffectBus | null = null;
  effectSettings: EffectSettings = { ...DEFAULT_EFFECTS };
  bypassEffects = false;
  private voices = new Map<string, VoiceRuntime[]>();
  private startLock = false;
  private generation = 0;
  private buffers = new Map<string, AudioBuffer>();
  private zoneIndex: ZoneIndex | null = null;
  onAudioStateChange: ((state: string) => void) | undefined;

  snapshot(): SettingsSnapshot {
    return {
      ...this.settings,
      partGain: { ...this.settings.partGain },
      partOctave: { ...this.settings.partOctave },
      version: this.settings.version,
    };
  }

  unlockFromGesture(): AudioContext {
    if (this.context && this.context.state !== "closed") {
      if (this.context.state !== "running") void this.context.resume().catch(() => undefined);
      return this.context;
    }
    this.context = new AudioContext({ latencyHint: "interactive" });
    this.context.onstatechange = () => {
      if (!this.context) return;
      if (this.context.state !== "running" && this.state === "ready") {
        this.onAudioStateChange?.(this.context.state);
      } else if (this.context.state === "running" && this.state === "ready") {
        this.onAudioStateChange?.("running");
      }
    };
    this.buildGraph(this.context);
    return this.context;
  }

  private buildGraph(ctx: AudioContext): void {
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

  click(accent: boolean, when?: number, level = 0.2): void {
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
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    osc.start(t);
    osc.stop(t + 0.045);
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

  async prepare(pack: LoadedPack, onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.startLock) return;
    this.startLock = true;
    this.state = "preparing";
    this.prepareProgress = 0;
    const gen = ++this.generation;
    try {
      const ctx = this.context;
      if (!ctx) throw new Error("audio locked");
      const buffers = new Map<string, AudioBuffer>();
      const names = [...pack.samples.keys()];
      let done = 0;
      for (const name of names) {
        const pcm = pack.samples.get(name)!;
        if (gen !== this.generation) return;
        const buf = ctx.createBuffer(pcm.channels.length, pcm.frames, pcm.sampleRate);
        for (let c = 0; c < pcm.channels.length; c++) {
          const src = pcm.channels[c]!;
          buf.copyToChannel(new Float32Array(src), c);
        }
        buffers.set(name, buf);
        done += 1;
        this.prepareProgress = done / Math.max(1, names.length);
        onProgress?.(done, names.length);
      }
      if (gen !== this.generation || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
        this.state = "interrupted";
        return;
      }
      this.pack = pack;
      this.buffers = buffers;
      this.zoneIndex = buildZoneIndex(pack.manifest);
      this.state = "ready";
    } finally {
      this.startLock = false;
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

  noteOn(token: AttackToken, velocity: number): void {
    if (this.state !== "ready" || !this.context || !this.pack || !this.partGains || !this.zoneIndex) return;
    const ctx = this.context;
    // Non-blocking recovery if OS suspended/interrupted audio after backgrounding or headphone change
    if (ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    this.ownership.attack(token.id, token.note, "live");
    const started: VoiceRuntime[] = [];
    for (const part of this.partsFor(token.note)) {
      const sounding = soundingMidi(token.note, this.settings.transpose, this.settings.partOctave[part]);
      let zone;
      try {
        zone = resolveAttackIndexed(this.zoneIndex, token.note, vel);
      } catch {
        continue;
      }
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      const alloc = this.allocator.allocate(token.id, part, velocityGain(vel, zone.amp_veltrack), now);
      if (alloc.stolen) this.stopHandle(alloc.stolen.id);

      const gain = ctx.createGain();
      const targetGain = dbToGain(zone.gain_db) * velocityGain(vel, zone.amp_veltrack);
      // 1.5 ms smooth onset ramp prevents digital click without adding perceptible latency
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain), now + 0.0015);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate({
        sounding,
        root: zone.root,
        cents: zone.cents,
        a4Hz: this.settings.a4Hz,
      });
      if (zone.loop_start != null && zone.loop_end != null && zone.loop_end > zone.loop_start) {
        src.loop = true;
        src.loopStart = zone.loop_start / buffer.sampleRate;
        src.loopEnd = zone.loop_end / buffer.sampleRate;
      }

      let filter: BiquadFilterNode | null = null;
      if (!this.bypassEffects) {
        filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = velocityBrightnessHz(vel, sounding);
        filter.Q.value = 0.7;
        src.connect(filter);
        filter.connect(gain);
      } else {
        src.connect(gain);
      }
      gain.connect(this.partGains[part]);

      const relSec = damperReleaseSec(sounding, zone.release_sec);
      const runtime: VoiceRuntime = {
        handleId: alloc.handle.id,
        token,
        part,
        sources: [src],
        gain,
        filter,
        releaseSec: relSec,
      };
      src.onended = () => {
        this.allocator.release(runtime.handleId);
        try {
          src.disconnect();
          filter?.disconnect();
          gain.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      src.start(now);
      started.push(runtime);
    }
    this.voices.set(token.id, started);
    if (this.ownership.anyPedal()) {
      this.effects?.setPedalResonance(true, this.allocator.count);
    }
  }

  noteOff(token: AttackToken): void {
    const result = this.ownership.release(token.id);
    if (result !== "stopped") return;
    this.stopToken(token.id);
  }

  pedal(owner: string, down: boolean): void {
    if (down) {
      this.ownership.pedalDown(owner);
      this.effects?.setPedalResonance(true, this.allocator.count);
    } else {
      const released = this.ownership.pedalUp(owner);
      for (const id of released) this.stopToken(id);
      this.effects?.setPedalResonance(this.ownership.anyPedal(), this.allocator.count);
    }
  }

  panic(): void {
    this.generation += 1;
    this.ownership.panic();
    for (const id of [...this.voices.keys()]) this.stopToken(id, true);
    this.allocator.clear();
    this.effects?.setPedalResonance(false, 0);
  }

  liveVoiceCount(): number {
    return this.allocator.count;
  }

  private stopToken(tokenId: string, immediate = false): void {
    const list = this.voices.get(tokenId);
    if (!list) return;
    const ctx = this.context;
    const now = ctx?.currentTime ?? 0;
    for (const v of list) {
      this.allocator.markReleasing(v.handleId);
      const rel = immediate ? 0.025 : v.releaseSec;
      const tau = Math.max(0.008, rel / 4.2);
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0.00001, now, tau);
      for (const src of v.sources) {
        try {
          src.stop(now + rel + 0.02);
        } catch {
          this.allocator.release(v.handleId);
        }
      }
    }
    const last = list[0];
    this.voices.delete(tokenId);
    if (last && !immediate) this.spawnRelease(last.token.note, 64);
  }

  private spawnRelease(note: number, velocity: number): void {
    if (!this.context || !this.pack || !this.partGains || !this.zoneIndex) return;
    const ctx = this.context;
    const now = ctx.currentTime;
    const zones = resolveReleaseIndexed(this.zoneIndex, note, velocity);
    for (const zone of zones) {
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(zone.gain_db) * velocityGain(velocity, zone.amp_veltrack) * 0.72;
      gain.connect(this.partGains.main);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate({
        sounding: note,
        root: zone.root,
        cents: zone.cents,
        a4Hz: this.settings.a4Hz,
      });
      src.onended = () => {
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      src.connect(gain);
      src.start(now);
    }
  }

  private stopHandle(id: number): void {
    const now = this.context?.currentTime ?? 0;
    for (const [tokenId, list] of this.voices) {
      const keep = list.filter((v) => v.handleId !== id);
      const gone = list.filter((v) => v.handleId === id);
      for (const v of gone) {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setTargetAtTime(0.00001, now, 0.006);
        for (const src of v.sources) {
          try {
            src.stop(now + 0.02);
          } catch {
            /* noop */
          }
        }
      }
      if (keep.length) this.voices.set(tokenId, keep);
      else this.voices.delete(tokenId);
    }
    this.allocator.release(id);
  }
}

export { frequencyHz };
