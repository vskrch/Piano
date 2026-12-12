import type { AttackToken, PartId, PrepState, SettingsSnapshot } from "../../contracts/engine";
import { frequencyHz, playbackRate, soundingMidi } from "../music/pitch";
import { resolveAttack, resolveRelease } from "../packs/manifest";
import type { LoadedPack } from "../packs/loader";
import { dbToGain, velocityGain } from "./pcm";
import { Ownership } from "./ownership";
import { PolyphonyAllocator } from "./polyphony";
import { buildEffects, type EffectBus } from "./effects";
import { DEFAULT_EFFECTS, type EffectSettings } from "./dsp";

export interface VoiceRuntime {
  handleId: number;
  token: AttackToken;
  part: PartId;
  sources: AudioBufferSourceNode[];
  gain: GainNode;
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

  snapshot(): SettingsSnapshot {
    return { ...this.settings, partGain: { ...this.settings.partGain }, partOctave: { ...this.settings.partOctave }, version: this.settings.version };
  }

  unlockFromGesture(): AudioContext {
    if (this.context && this.context.state !== "closed") {
      if (this.context.state === "suspended") void this.context.resume();
      return this.context;
    }
    this.context = new AudioContext();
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
    osc.frequency.value = accent ? 1320 : 880;
    g.gain.value = 0.0001;
    osc.connect(g);
    g.connect(this.master);
    const t = when ?? this.context.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    osc.start(t);
    osc.stop(t + 0.05);
  }

  async switchPack(pack: LoadedPack): Promise<void> {
    const previous = this.pack;
    const previousBuffers = this.buffers;
    try {
      await this.prepare(pack);
      if (this.state !== "ready") {
        this.pack = previous;
        this.buffers = previousBuffers;
        throw new Error("pack switch did not become ready");
      }
    } catch (e) {
      this.pack = previous;
      this.buffers = previousBuffers;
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
          const copy = new Float32Array(src.length);
          copy.set(src);
          buf.copyToChannel(copy, c);
        }
        buffers.set(name, buf);
        done += 1;
        this.prepareProgress = done / names.length;
        onProgress?.(done, names.length);
      }
      if (gen !== this.generation || document.visibilityState === "hidden") {
        this.state = "interrupted";
        return;
      }
      this.pack = pack;
      this.buffers = buffers;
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
    if (this.state !== "ready" || !this.context || !this.pack || !this.partGains) return;
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    this.ownership.attack(token.id, token.note, "live");
    const started: VoiceRuntime[] = [];
    for (const part of this.partsFor(token.note)) {
      const sounding = soundingMidi(token.note, this.settings.transpose, this.settings.partOctave[part]);
      const zone = resolveAttack(this.pack.manifest, token.note, vel);
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      const alloc = this.allocator.allocate(token.id, part, velocityGain(vel, zone.amp_veltrack), this.context.currentTime);
      if (alloc.stolen) this.stopHandle(alloc.stolen.id);
      const gain = this.context.createGain();
      const g = dbToGain(zone.gain_db) * velocityGain(vel, zone.amp_veltrack);
      gain.gain.value = g;
      gain.connect(this.partGains[part]);
      const src = this.context.createBufferSource();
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
      src.connect(gain);
      src.start();
      const runtime: VoiceRuntime = { handleId: alloc.handle.id, token, part, sources: [src], gain };
      src.onended = () => {
        this.allocator.release(runtime.handleId);
      };
      started.push(runtime);
    }
    this.voices.set(token.id, started);
  }

  noteOff(token: AttackToken): void {
    const result = this.ownership.release(token.id);
    if (result !== "stopped") return;
    this.stopToken(token.id);
  }

  pedal(owner: string, down: boolean): void {
    if (down) this.ownership.pedalDown(owner);
    else {
      const released = this.ownership.pedalUp(owner);
      for (const id of released) this.stopToken(id);
    }
  }

  panic(): void {
    this.generation += 1;
    this.ownership.panic();
    for (const id of [...this.voices.keys()]) this.stopToken(id);
    this.allocator.clear();
  }

  liveVoiceCount(): number {
    return this.allocator.count;
  }

  private stopToken(tokenId: string): void {
    const list = this.voices.get(tokenId);
    if (!list) return;
    const ctx = this.context;
    const now = ctx?.currentTime ?? 0;
    for (const v of list) {
      this.allocator.markReleasing(v.handleId);
      v.gain.gain.setTargetAtTime(0, now, 0.02);
      for (const src of v.sources) {
        try {
          src.stop(now + 0.08);
        } catch {
          /* already stopped */
        }
      }
      window.setTimeout(() => this.allocator.release(v.handleId), 120);
    }
    const last = list[0];
    this.voices.delete(tokenId);
    if (last) this.spawnRelease(last.token.note, 64);
  }

  private spawnRelease(note: number, velocity: number): void {
    if (!this.context || !this.pack || !this.partGains) return;
    const zones = resolveRelease(this.pack.manifest, note, velocity);
    for (const zone of zones) {
      const buffer = this.buffers.get(zone.asset);
      if (!buffer) continue;
      const gain = this.context.createGain();
      gain.gain.value = dbToGain(zone.gain_db) * velocityGain(velocity, zone.amp_veltrack);
      gain.connect(this.partGains.main);
      const src = this.context.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = playbackRate({
        sounding: note,
        root: zone.root,
        cents: zone.cents,
        a4Hz: this.settings.a4Hz,
      });
      src.connect(gain);
      src.start();
    }
  }

  private stopHandle(id: number): void {
    for (const [tokenId, list] of this.voices) {
      const keep = list.filter((v) => v.handleId !== id);
      const gone = list.filter((v) => v.handleId === id);
      for (const v of gone) {
        for (const src of v.sources) {
          try {
            src.stop();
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
