import { impulseSamples, type ChorusId, type EffectSettings, type EqId, type ReverbId } from "./dsp";

export type { ChorusId, EffectSettings, EqId, ReverbId };

export function makeImpulse(ctx: BaseAudioContext, kind: ReverbId): AudioBuffer {
  const ir = impulseSamples(kind, ctx.sampleRate);
  const buf = ctx.createBuffer(2, ir.left.length, ctx.sampleRate);
  buf.copyToChannel(new Float32Array(ir.left), 0);
  buf.copyToChannel(new Float32Array(ir.right), 1);
  return buf;
}

export interface EffectBus {
  input: GainNode;
  dry: GainNode;
  wet: GainNode;
  setBypass(bypass: boolean): void;
  setReverb(amount: number): void;
  setChorus(amount: number): void;
  setReverbType(kind: ReverbId): void;
  setEq(eq: EqId): void;
  apply(settings: EffectSettings): void;
}

export function buildEffects(ctx: AudioContext, dest: AudioNode): EffectBus {
  const input = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const reverbSend = ctx.createGain();
  const chorusSend = ctx.createGain();
  const low = ctx.createBiquadFilter();
  const high = ctx.createBiquadFilter();
  low.type = "lowshelf";
  high.type = "highshelf";
  low.frequency.value = 180;
  high.frequency.value = 3500;
  dry.gain.value = 1;
  wet.gain.value = 1;
  reverbSend.gain.value = 0.22;
  chorusSend.gain.value = 0;
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx, "hall");
  const delay = ctx.createDelay(0.05);
  delay.delayTime.value = 0.018;
  const chorusGain = ctx.createGain();
  chorusGain.gain.value = 0.45;
  input.connect(dry);
  input.connect(reverbSend);
  input.connect(chorusSend);
  reverbSend.connect(convolver);
  chorusSend.connect(delay);
  delay.connect(chorusGain);
  dry.connect(low);
  convolver.connect(wet);
  chorusGain.connect(wet);
  wet.connect(low);
  low.connect(high);
  high.connect(dest);
  const bus: EffectBus = {
    input,
    dry,
    wet,
    setBypass(bypass: boolean) {
      const now = ctx.currentTime;
      dry.gain.setTargetAtTime(1, now, 0.01);
      wet.gain.setTargetAtTime(bypass ? 0 : 1, now, 0.01);
    },
    setReverb(amount: number) {
      reverbSend.gain.setTargetAtTime(Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.02);
    },
    setChorus(amount: number) {
      chorusSend.gain.setTargetAtTime(Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.02);
    },
    setReverbType(kind: ReverbId) {
      convolver.buffer = makeImpulse(ctx, kind === "off" ? "room" : kind);
    },
    setEq(eq: EqId) {
      if (eq === "flat") {
        low.gain.value = 0;
        high.gain.value = 0;
      } else if (eq === "bright") {
        low.gain.value = -1;
        high.gain.value = 3.5;
      } else if (eq === "warm") {
        low.gain.value = 2.5;
        high.gain.value = -2;
      } else if (eq === "bass") {
        low.gain.value = 4;
        high.gain.value = -3;
      } else {
        low.gain.value = 0.6;
        high.gain.value = 1.2;
      }
    },
    apply(settings: EffectSettings) {
      bus.setBypass(settings.bypass);
      bus.setReverbType(settings.reverb);
      bus.setReverb(settings.reverb === "off" ? 0 : settings.reverbDepth);
      bus.setChorus(settings.chorus === "off" ? 0 : settings.chorusDepth);
      bus.setEq(settings.eq);
    },
  };
  bus.apply({
    reverb: "hall",
    reverbDepth: 0.22,
    chorus: "off",
    chorusDepth: 0,
    eq: "piano",
    bypass: false,
  });
  return bus;
}
