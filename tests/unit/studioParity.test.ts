import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { crepeFullActivations, separateVocalsStudio, studioStft } from "../../src/learn/studioSeparate";
import { normalizedFrame } from "../../src/learn/vocalPitch";
import {
  crepeAudio, nodeRuntime, parityInput, readCrepeFixture, readCrepeModel, readModelBytes, readParityFixture, readStereoFixture, snrDb, stereoInput,
} from "./studioHelpers";

const rmsOf = (v: ArrayLike<number>) => Math.sqrt(Array.from(v).reduce((sum, x) => sum + x * x, 0) / v.length);
const sampled = (vocals: Float32Array, stride: number, count: number) => Float32Array.from({ length: count }, (_, i) => vocals[i * stride]!);

/** The spectrogram picks: relative error 1e-3, with a 1e-3 floor on the reference so float32 noise on near-zero bins is not counted. */
function worstSpecError(re: Float32Array, im: Float32Array, frames: number, picks: [number, number, number, number][]): number {
  let worst = 0;
  for (const [channel, bin, frame, value] of picks) {
    const plane = channel % 2 === 0 ? re : im;
    worst = Math.max(worst, Math.abs(plane[bin * frames + frame]! - value) / Math.max(Math.abs(value), 1e-3));
  }
  return worst;
}

describe("Studio separation against the PyTorch reference (mono clip sent as two equal channels)", () => {
  const fixture = readParityFixture();
  const input = parityInput(fixture);

  it("computes the same spectrogram as HTDemucs._spec on 200 picks", () => {
    const { re, im, frames } = studioStft(input.subarray(0, 343_980));
    expect(frames).toBe(fixture.spec.shape[2]);
    expect(worstSpecError(re, im, frames, fixture.spec.picks)).toBeLessThan(1e-3);
  });

  it("separates the 20 s fixture to the reference vocals (SNR >= 35 dB, rms within 1%)", async () => {
    const runtime = nodeRuntime(readModelBytes());
    const steps: number[] = [];
    const t0 = performance.now();
    const vocals = await separateVocalsStudio(runtime, input, input, (fraction) => steps.push(fraction));
    const seconds = (performance.now() - t0) / 1000;
    const got = sampled(vocals, fixture.reference.sampleStride, fixture.reference.vocalsMono.length);
    const snr = snrDb(fixture.reference.vocalsMono, got);
    console.log(`studio mono parity: snr ${snr.toFixed(1)} dB, rms ${rmsOf(vocals).toFixed(5)} vs ${fixture.reference.rms}, ${seconds.toFixed(1)} s for ${steps.length} segments`);
    expect(vocals.length).toBe(input.length);
    expect(steps).toEqual([0.25, 0.5, 0.75, 1]);
    expect(snr).toBeGreaterThanOrEqual(35);
    expect(Math.abs(rmsOf(vocals) / fixture.reference.rms - 1)).toBeLessThan(0.01);
    expect(runtime.status.engine).toBe("webgpu");
    expect(runtime.model).toBeNull();
  }, 180_000);
});

describe("Studio separation against the PyTorch reference (true stereo)", () => {
  const fixture = readStereoFixture();
  const { left, right } = stereoInput(fixture);
  const model = readModelBytes();

  it("computes the same spectrogram as HTDemucs._spec for both channels, in the order left re, left im, right re, right im", () => {
    const l = studioStft(left.subarray(0, 343_980));
    const r = studioStft(right.subarray(0, 343_980));
    const frames = l.frames;
    const worst = (re: Float32Array, im: Float32Array, picks: typeof fixture.spec.picks) => worstSpecError(re, im, frames, picks);
    const own = fixture.spec.picks.filter(([c]) => c < 2);
    const rightPicks = fixture.spec.picks.filter(([c]) => c >= 2).map(([c, f, t, v]) => [c - 2, f, t, v] as [number, number, number, number]);
    expect(rightPicks.length).toBeGreaterThan(20);
    expect(worst(l.re, l.im, own)).toBeLessThan(1e-3);
    expect(worst(r.re, r.im, rightPicks)).toBeLessThan(1e-3);
    // the two channels really differ, so a swap would be caught
    expect(worst(r.re, r.im, own)).toBeGreaterThan(0.1);
  });

  it("separates the 12 s stereo fixture to the reference vocals (SNR >= 35 dB, rms within 1%)", async () => {
    const vocals = await separateVocalsStudio(nodeRuntime(model.slice()), left, right, () => undefined);
    const snr = snrDb(fixture.reference.vocalsMono, sampled(vocals, fixture.reference.sampleStride, fixture.reference.vocalsMono.length));
    console.log(`studio stereo parity: snr ${snr.toFixed(1)} dB, rms ${rmsOf(vocals).toFixed(5)} vs ${fixture.reference.rms}`);
    expect(vocals.length).toBe(left.length);
    expect(snr).toBeGreaterThanOrEqual(35);
    expect(Math.abs(rmsOf(vocals) / fixture.reference.rms - 1)).toBeLessThan(0.01);
  }, 180_000);

  it("changes its answer when left and right are swapped: the port is not symmetric by accident", async () => {
    const normal = await separateVocalsStudio(nodeRuntime(model.slice()), left, right, () => undefined);
    const swapped = await separateVocalsStudio(nodeRuntime(model.slice()), right, left, () => undefined);
    const stride = fixture.reference.sampleStride;
    const wrong = snrDb(fixture.reference.vocalsMono, sampled(swapped, stride, fixture.reference.vocalsMono.length));
    const same = snrDb(sampled(normal, stride, 4000), sampled(swapped, stride, 4000));
    console.log(`studio stereo swap: swapped vs reference ${wrong.toFixed(1)} dB, swapped vs normal ${same.toFixed(1)} dB`);
    expect(wrong).toBeLessThan(35); // a swapped input must fail the 35 dB parity bar the real order passes at 66 dB
    expect(same).toBeLessThan(40);
  }, 180_000);
});

describe("CREPE full on ONNX against the PyTorch reference", () => {
  const fixture = readCrepeFixture();
  const audio = crepeAudio(fixture.input.samples);
  const frames = new Float32Array(fixture.input.frames * 1024);
  fixture.input.frameIndices.forEach((index, i) => normalizedFrame(audio, index, frames.subarray(i * 1024, (i + 1) * 1024)));
  const sha = (data: Float32Array) => createHash("sha256").update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest("hex");

  it("rebuilds the fixture's audio and model input exactly (SHA-256 of both)", () => {
    expect(sha(audio)).toBe(fixture.input.audioSha256);
    expect(sha(frames)).toBe(fixture.input.framesSha256);
  });

  it("gives the reference activations (SNR >= 35 dB) and the same pitch bin wherever the peak is at least 0.5", async () => {
    const crepe = await crepeFullActivations(nodeRuntime(null, readCrepeModel()));
    const got = await crepe.activations(frames, fixture.input.frames);
    await crepe.release();
    const want = fixture.reference.activations.flat();
    expect(got.length).toBe(want.length);
    const snr = snrDb(want, got);
    let strong = 0;
    let agree = 0;
    for (let i = 0; i < fixture.input.frames; i++) {
      const row = got.subarray(i * 360, (i + 1) * 360);
      if (Math.max(...fixture.reference.activations[i]!) < 0.5) continue;
      strong++;
      if (row.indexOf(Math.max(...row)) === fixture.reference.argmax[i]) agree++;
    }
    console.log(`crepe full parity: snr ${snr.toFixed(1)} dB, argmax ${agree}/${strong}`);
    expect(snr).toBeGreaterThanOrEqual(35);
    expect(strong).toBeGreaterThan(20);
    expect(agree).toBe(strong);
  }, 60_000);
});
