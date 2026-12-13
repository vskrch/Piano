import {
  DEFAULT_EFFECTS,
  impulseSamples,
  softClipCurve,
  sympatheticResonanceGain,
  type ChorusId,
  type EffectSettings,
  type EqId,
  type ReverbId,
} from "./dsp";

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
  setChorusType(kind: ChorusId): void;
  setReverbType(kind: ReverbId): void;
  setEq(eq: EqId): void;
  setPedalResonance(sustainDown: boolean, activeVoices: number): void;
  apply(settings: EffectSettings): void;
}

export function buildEffects(ctx: BaseAudioContext, dest: AudioNode): EffectBus {
  const input = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const reverbSend = ctx.createGain();
  const pedalSend = ctx.createGain();
  const chorusSend = ctx.createGain();

  // 3-band musical piano EQ
  const low = ctx.createBiquadFilter();
  const presence = ctx.createBiquadFilter();
  const high = ctx.createBiquadFilter();
  low.type = "lowshelf";
  low.frequency.value = 160;
  presence.type = "peaking";
  presence.frequency.value = 2400;
  presence.Q.value = 0.85;
  high.type = "highshelf";
  high.frequency.value = 5200;

  dry.gain.value = 1;
  wet.gain.value = 1;
  reverbSend.gain.value = DEFAULT_EFFECTS.reverbDepth;
  pedalSend.gain.value = 0;
  chorusSend.gain.value = 0;

  // Concert Hall / Room / Plate stereo convolver with damped warm reflections
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx, "hall");

  // Subtle sympathetic pedal bloom filter (tuned warm body 220..2200 Hz)
  const pedalFilter = ctx.createBiquadFilter();
  pedalFilter.type = "bandpass";
  pedalFilter.frequency.value = 680;
  pedalFilter.Q.value = 0.55;

  // True LFO-modulated stereo chorus (no static metallic comb)
  const delayL = ctx.createDelay(0.05);
  const delayR = ctx.createDelay(0.05);
  delayL.delayTime.value = 0.015;
  delayR.delayTime.value = 0.019;
  const lfoL = ctx.createOscillator();
  const lfoR = ctx.createOscillator();
  lfoL.type = "sine";
  lfoR.type = "sine";
  lfoL.frequency.value = 0.38;
  lfoR.frequency.value = 0.43;
  const lfoDepthL = ctx.createGain();
  const lfoDepthR = ctx.createGain();
  lfoDepthL.gain.value = 0.0028;
  lfoDepthR.gain.value = 0.0031;
  lfoL.connect(lfoDepthL);
  lfoR.connect(lfoDepthR);
  lfoDepthL.connect(delayL.delayTime);
  lfoDepthR.connect(delayR.delayTime);
  lfoL.start();
  lfoR.start();

  const chorusMerge = ctx.createChannelMerger(2);
  const chorusGain = ctx.createGain();
  chorusGain.gain.value = 0.42;

  // Zero-latency soft clipper: transparent below 0.8, never reaches full scale on dense forte chords + pedal.
  const CLIP_RANGE = 4;
  const clipIn = ctx.createGain();
  clipIn.gain.value = 1 / CLIP_RANGE;
  const clipper = ctx.createWaveShaper();
  clipper.curve = softClipCurve(4096, CLIP_RANGE);
  clipper.oversample = "none";
  const clipOut = ctx.createGain();
  clipOut.gain.value = CLIP_RANGE;

  const bypassOut = ctx.createGain();
  const processedOut = ctx.createGain();
  bypassOut.gain.value = 0;
  processedOut.gain.value = 1;

  // Wire signal graph
  input.connect(dry);
  input.connect(reverbSend);
  input.connect(pedalSend);
  input.connect(chorusSend);

  reverbSend.connect(convolver);
  pedalSend.connect(pedalFilter);
  pedalFilter.connect(convolver);

  chorusSend.connect(delayL);
  chorusSend.connect(delayR);
  delayL.connect(chorusMerge, 0, 0);
  delayR.connect(chorusMerge, 0, 1);
  chorusMerge.connect(chorusGain);

  convolver.connect(wet);
  chorusGain.connect(wet);

  // Processed chain: dry + wet -> 3-band EQ -> soft clipper -> dest
  dry.connect(low);
  wet.connect(low);
  low.connect(presence);
  presence.connect(high);
  high.connect(processedOut);
  processedOut.connect(clipIn);

  // Dry bypass skips EQ and effects but keeps the same clip protection.
  input.connect(bypassOut);
  bypassOut.connect(clipIn);
  clipIn.connect(clipper);
  clipper.connect(clipOut);
  clipOut.connect(dest);

  let lastReverbKind: ReverbId = "hall";
  let isBypassed = false;

  const bus: EffectBus = {
    input,
    dry,
    wet,
    setBypass(bypass: boolean) {
      isBypassed = bypass;
      const now = ctx.currentTime;
      dry.gain.setTargetAtTime(1, now, 0.01);
      wet.gain.setTargetAtTime(bypass ? 0 : 1, now, 0.01);
      processedOut.gain.setTargetAtTime(bypass ? 0 : 1, now, 0.01);
      bypassOut.gain.setTargetAtTime(bypass ? 1 : 0, now, 0.01);
    },
    setReverb(amount: number) {
      reverbSend.gain.setTargetAtTime(Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.02);
    },
    setChorus(amount: number) {
      chorusSend.gain.setTargetAtTime(Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.02);
    },
    setChorusType(kind: ChorusId) {
      const now = ctx.currentTime;
      const fast = kind === "chorus2";
      lfoL.frequency.setTargetAtTime(fast ? 0.78 : 0.38, now, 0.03);
      lfoR.frequency.setTargetAtTime(fast ? 0.87 : 0.43, now, 0.03);
      lfoDepthL.gain.setTargetAtTime(fast ? 0.0042 : 0.0028, now, 0.03);
      lfoDepthR.gain.setTargetAtTime(fast ? 0.0046 : 0.0031, now, 0.03);
    },
    setReverbType(kind: ReverbId) {
      const target = kind === "off" ? "room" : kind;
      if (target === lastReverbKind) return;
      lastReverbKind = target;
      convolver.buffer = makeImpulse(ctx, target);
    },
    setEq(eq: EqId) {
      const now = ctx.currentTime;
      if (eq === "flat") {
        low.gain.setTargetAtTime(0, now, 0.02);
        presence.gain.setTargetAtTime(0, now, 0.02);
        high.gain.setTargetAtTime(0, now, 0.02);
      } else if (eq === "bright") {
        low.gain.setTargetAtTime(-1.2, now, 0.02);
        presence.gain.setTargetAtTime(2.0, now, 0.02);
        high.gain.setTargetAtTime(3.6, now, 0.02);
      } else if (eq === "warm") {
        low.gain.setTargetAtTime(2.6, now, 0.02);
        presence.gain.setTargetAtTime(-0.8, now, 0.02);
        high.gain.setTargetAtTime(-2.2, now, 0.02);
      } else if (eq === "bass") {
        low.gain.setTargetAtTime(4.2, now, 0.02);
        presence.gain.setTargetAtTime(-0.5, now, 0.02);
        high.gain.setTargetAtTime(-2.8, now, 0.02);
      } else {
        // Concert Grand Piano voicing: rich spruce low body + singing clarity + open air
        low.gain.setTargetAtTime(1.1, now, 0.02);
        presence.gain.setTargetAtTime(0.9, now, 0.02);
        high.gain.setTargetAtTime(1.4, now, 0.02);
      }
    },
    setPedalResonance(sustainDown: boolean, activeVoices: number) {
      const g = isBypassed ? 0 : sympatheticResonanceGain(sustainDown, activeVoices);
      pedalSend.gain.setTargetAtTime(g, ctx.currentTime, 0.04);
    },
    apply(settings: EffectSettings) {
      bus.setBypass(settings.bypass);
      bus.setReverbType(settings.reverb);
      bus.setReverb(settings.reverb === "off" ? 0 : settings.reverbDepth);
      bus.setChorusType(settings.chorus);
      bus.setChorus(settings.chorus === "off" ? 0 : settings.chorusDepth);
      bus.setEq(settings.eq);
    },
  };
  bus.apply(DEFAULT_EFFECTS);
  return bus;
}
