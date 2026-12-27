import { beforeAll, describe, expect, it } from "vitest";
import { PITCH_PATH } from "../../src/learn/modelTranscription";
import { createPitchModel, MAX_REGION_FRAMES, pitchActivations, trackPitch, trackPitchWith } from "../../src/learn/vocalPitch";
import { readWeights, useWasm } from "../songModels";

beforeAll(useWasm);

const RATE = 22_050;
/** Half a second of silence, a second of a harmonic 220 Hz tone, then silence: one gated region. */
function tone(seconds = 2): Float32Array {
  const audio = new Float32Array(RATE * seconds);
  for (let i = RATE / 2; i < RATE * 1.5; i++) {
    let s = 0;
    for (let h = 1; h <= 8; h++) s += Math.sin((2 * Math.PI * h * 220 * i) / RATE) / h;
    audio[i] = 0.2 * s;
  }
  return audio;
}

describe("trackPitchWith", () => {
  it("returns the track trackPitch returns when the activations come from the same network, whatever the batch size", async () => {
    const model = createPitchModel(await readWeights(PITCH_PATH));
    try {
      const audio = tone();
      const reference = trackPitch(model, audio, RATE);
      const batches: number[] = [];
      for (const batchSize of [7, 64, 256]) {
        const progress: number[] = [];
        const track = await trackPitchWith(async (frames, n) => {
          batches.push(n);
          expect(n).toBeLessThanOrEqual(batchSize);
          return pitchActivations(model, frames, n);
        }, audio, RATE, (p) => progress.push(p), batchSize);
        expect(Array.from(track.midi)).toEqual(Array.from(reference.midi));
        expect(Array.from(track.confidence)).toEqual(Array.from(reference.confidence));
        expect(Array.from(track.levelDb)).toEqual(Array.from(reference.levelDb));
        expect(progress.at(-1)).toBe(1);
      }
      expect(batches.length).toBeGreaterThan(3);
    } finally {
      model.dispose();
    }
  }, 20_000); // runs the CREPE model at several batch sizes: about 5 s idle, more on a loaded CI runner

  it("asks the network only for the voiced frames, and reports done", async () => {
    let asked = 0;
    const progress: number[] = [];
    const track = await trackPitchWith(async (_frames, n) => { asked += n; return new Float32Array(n * 360); }, tone(), RATE, (p) => progress.push(p));
    expect(asked).toBeGreaterThan(50);
    expect(asked).toBeLessThan(track.midi.length * 0.7); // half the clip is silence
    expect(progress.at(-1)).toBe(1);
  });

  it("passes on a failure of the network instead of swallowing it", async () => {
    await expect(trackPitchWith(async () => { throw new Error("the GPU was reset"); }, tone(), RATE)).rejects.toThrow("the GPU was reset");
  });

  it("splits a long voiced stretch into regions and decodes each from its own activations", async () => {
    const regions: number[] = [];
    const audio = new Float32Array(Math.round(RATE * (MAX_REGION_FRAMES + 50) * 0.01)).fill(0).map((_, i) => 0.2 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    let seen = 0;
    await trackPitchWith(async (_frames, n) => {
      seen += n;
      const out = new Float32Array(n * 360);
      for (let k = 0; k < n; k++) out[k * 360 + 100] = 1;
      return out;
    }, audio, RATE, (p) => regions.push(p), 256);
    expect(seen).toBeGreaterThan(MAX_REGION_FRAMES);
    expect(regions).toHaveLength(3);
  });
});
