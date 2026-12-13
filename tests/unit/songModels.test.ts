import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { conv2d, conv2dTranspose, depthToSpace, tensor4d } from "@tensorflow/tfjs";
import { PITCH_PATH, SEPARATOR_PATH } from "../../src/learn/modelTranscription";
import { createSeparator, polyphaseKernel, separateVocals, vocalMask } from "../../src/learn/separate";
import { createPitchModel, decodePitchPath, MAX_REGION_FRAMES, pitchActivations, resample, trackPitch } from "../../src/learn/vocalPitch";
import { decodeWeights, halfToFloat } from "../../src/learn/weights";
import { readWeights, useWasm } from "../songModels";

beforeAll(useWasm);

/** Same deterministic spectrogram as tools/export_song_models.py parity_input_spleeter. */
function parityMagnitude(frames: number, bins: number): Float32Array {
  const out = new Float32Array(frames * bins);
  for (let t = 0; t < frames; t++) {
    for (let f = 0; f < bins; f++) {
      out[t * bins + f] = 6 * Math.abs(Math.sin(0.37 * t + 0.011 * f ** 1.3)) * Math.exp(-f / 180) + 0.2 * Math.abs(Math.cos((0.05 * t * f) / 64));
    }
  }
  return out;
}

describe("Song Lab model weights", () => {
  it("decodes IEEE half precision exactly", () => {
    const halves = new Uint16Array([0x3c00, 0xc000, 0x0000, 0x8000, 0x7bff, 0x0001, 0x3555, 0x7c00, 0xfc00]);
    const f = halfToFloat(halves);
    expect(Array.from(f.slice(0, 6))).toEqual([1, -2, 0, -0, 65504, 2 ** -24]);
    expect(f[6]).toBeCloseTo(0.333251953125, 12);
    expect(f[7]).toBe(Number.POSITIVE_INFINITY);
    expect(f[8]).toBe(Number.NEGATIVE_INFINITY);
    expect(Number.isNaN(halfToFloat(new Uint16Array([0x7e00]))[0])).toBe(true);
  });

  it("rejects malformed, truncated, corrupted or out-of-range weight files", async () => {
    const bytes = new Uint16Array([0x3c00, 0x4000]).buffer;
    const good = { format: 1, dtype: "float16", bytes: 4, sha256: "", tensors: { a: { shape: [2], offset: 0 } } };
    await expect(decodeWeights({ ...good, format: 2 }, bytes)).rejects.toThrow("Unsupported");
    await expect(decodeWeights(null, bytes)).rejects.toThrow("Unsupported");
    await expect(decodeWeights({ ...good, bytes: 6 }, bytes)).rejects.toThrow("incomplete");
    await expect(decodeWeights({ ...good, sha256: "00" }, bytes)).rejects.toThrow("corrupted");
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
    await expect(decodeWeights({ ...good, sha256: digest, tensors: { a: { shape: [3], offset: 0 } } }, bytes)).rejects.toThrow("out of range");
    const ok = await decodeWeights({ ...good, sha256: digest }, bytes);
    expect(Array.from(ok.get("a")!.data)).toEqual([1, 2]);
  });

  it("ships both vocal models with intact checksums and the expected tensors", async () => {
    const separator = await readWeights(SEPARATOR_PATH);
    const pitch = await readWeights(PITCH_PATH);
    expect(separator.get("enc0.kernel")!.shape).toEqual([5, 5, 2, 16]);
    expect(separator.get("dec5.kernel")!.shape).toEqual([5, 5, 1, 32]);
    expect(pitch.get("conv1.kernel")!.shape).toEqual([512, 1, 1, 128]);
    expect(pitch.get("dense.kernel")!.shape).toEqual([256, 360]);
    for (const folder of [SEPARATOR_PATH, PITCH_PATH]) {
      expect(readFileSync(`public${folder}/LICENSE`, "utf8")).toContain("MIT");
    }
  });
});

describe("vocal separation", () => {
  it("rewrites a stride-2 transposed convolution as an exact polyphase convolution", () => {
    const [inC, outC, h, w] = [3, 4, 5, 6];
    const k = Float32Array.from({ length: 25 * outC * inC }, (_, i) => Math.sin(i * 0.7) * 0.5);
    const x = tensor4d(Float32Array.from({ length: h * w * inC }, (_, i) => Math.cos(i * 0.3)), [1, h, w, inC]);
    const reference = conv2dTranspose(x, tensor4d(k, [5, 5, outC, inC]), [1, 2 * h, 2 * w, outC], 2, "same").dataSync();
    const poly = depthToSpace(conv2d(x, tensor4d(polyphaseKernel(k, outC, inC), [3, 3, inC, 4 * outC]), 1, "same"), 2).dataSync();
    expect(poly.length).toBe(reference.length);
    let worst = 0;
    for (let i = 0; i < poly.length; i++) worst = Math.max(worst, Math.abs(poly[i]! - reference[i]!));
    expect(worst).toBeLessThan(1e-5);
  });

  it("matches TensorFlow's Spleeter vocal mask on the parity spectrogram", async () => {
    const fixture = JSON.parse(readFileSync("tests/fixtures/spleeter-vocals-parity.json", "utf8")) as {
      frames: number; bins: number; meanMask: number; samples: Array<[number, number, number]>;
    };
    const sep = createSeparator(await readWeights(SEPARATOR_PATH));
    try {
      const mask = vocalMask(sep, parityMagnitude(fixture.frames, fixture.bins), fixture.frames);
      const mean = mask.reduce((a, b) => a + b, 0) / mask.length;
      expect(Math.abs(mean - fixture.meanMask)).toBeLessThan(1e-4);
      for (const [t, f, value] of fixture.samples) expect(Math.abs(mask[t * fixture.bins + f]! - value)).toBeLessThan(2e-3);
    } finally {
      sep.dispose();
    }
  });

  it("returns silence for silence and a sample-aligned stem for any length", async () => {
    const sep = createSeparator(await readWeights(SEPARATOR_PATH));
    try {
      const progress: number[] = [];
      expect(separateVocals(sep, new Float32Array(3000), (p) => progress.push(p)).every((v) => v === 0)).toBe(true);
      expect(progress.at(-1)).toBe(1);
      const tone = Float32Array.from({ length: 5000 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 22_050));
      const out = separateVocals(sep, tone);
      expect(out.length).toBe(tone.length);
      expect(out.every(Number.isFinite)).toBe(true);
    } finally {
      sep.dispose();
    }
  });
});

describe("sung pitch", () => {
  it("matches PyTorch CREPE tiny on the parity frames", async () => {
    const fixture = JSON.parse(readFileSync("tests/fixtures/crepe-tiny-parity.json", "utf8")) as { hz: number[]; activations: number[][] };
    const model = createPitchModel(await readWeights(PITCH_PATH));
    try {
      const frames = new Float32Array(fixture.hz.length * 1024);
      fixture.hz.forEach((hz, k) => {
        const x = Array.from({ length: 1024 }, (_, i) => {
          let s = 0;
          for (let h = 0; h < 6; h++) s += 0.8 ** h * Math.sin(2 * Math.PI * hz * (h + 1) * (i / 16_000) + 0.3 * h);
          return s;
        });
        const mean = x.reduce((a, b) => a + b, 0) / 1024;
        const sd = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / 1023);
        x.forEach((v, i) => { frames[k * 1024 + i] = (v - mean) / sd; });
      });
      const acts = pitchActivations(model, frames, fixture.hz.length);
      fixture.activations.forEach((row, k) => {
        let worst = 0;
        row.forEach((v, b) => { worst = Math.max(worst, Math.abs(acts[k * 360 + b]! - v)); });
        expect(worst).toBeLessThan(2e-3);
      });
    } finally {
      model.dispose();
    }
  });

  it("resamples without changing pitch or level", () => {
    const input = Float32Array.from({ length: 22_050 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 22_050));
    const out = resample(input, 22_050, 16_000);
    expect(out.length).toBe(16_000);
    let err = 0;
    for (let j = 200; j < out.length - 200; j++) err = Math.max(err, Math.abs(out[j]! - Math.sin((2 * Math.PI * 1000 * j) / 16_000)));
    expect(err).toBeLessThan(0.01);
    expect(resample(input, 22_050, 22_050)).toEqual(input);
  });

  it("decodes a continuous line, rests in silence and refuses lone octave spikes", () => {
    const n = 60;
    const acts = new Float32Array(n * 360);
    const bump = (t: number, centre: number, height = 0.9) => {
      for (let b = Math.max(0, centre - 6); b <= Math.min(359, centre + 6); b++) acts[t * 360 + b] = height * Math.exp(-(((b - centre) / 2) ** 2));
    };
    for (let t = 0; t < 20; t++) bump(t, 150);
    bump(10, 210, 0.95); // a one-frame octave error
    for (let t = 30; t < 60; t++) bump(t, 160 + Math.floor((t - 30) / 10));
    const path = decodePitchPath(acts, n);
    expect(Array.from(path.slice(0, 20))).toEqual(new Array(20).fill(150));
    expect(Array.from(path.slice(22, 28)).every((b) => b === -1)).toBe(true);
    expect(path[45]).toBe(161);
    expect(decodePitchPath(acts, 0).length).toBe(0);
  });

  it("tracks a sung-like tone at the right pitch and leaves silence unvoiced", async () => {
    const model = createPitchModel(await readWeights(PITCH_PATH));
    try {
      const rate = 22_050;
      const hz = 220;
      const audio = new Float32Array(rate * 2);
      let phase = 0;
      for (let i = rate / 2; i < rate * 1.5; i++) {
        // +-30 cent vibrato at 5.5 Hz, integrated as phase so it is a real frequency modulation.
        phase += (2 * Math.PI * hz * 2 ** ((30 / 1200) * Math.sin((2 * Math.PI * 5.5 * i) / rate))) / rate;
        let s = 0;
        for (let h = 1; h <= 8; h++) s += Math.sin(h * phase) / h;
        audio[i] = 0.2 * s;
      }
      const progress: number[] = [];
      const track = trackPitch(model, audio, rate, (p) => progress.push(p));
      const voiced = Array.from(track.midi).filter((m, t) => Number.isFinite(m) && track.confidence[t]! > 0.5);
      expect(voiced.length).toBeGreaterThan(80);
      const median = voiced.sort((a, b) => a - b)[Math.floor(voiced.length / 2)]!;
      expect(Math.abs(median - 57)).toBeLessThan(0.3);
      expect(Number.isNaN(track.midi[10]!)).toBe(true);
      expect(progress.at(-1)).toBe(1);
    } finally {
      model.dispose();
    }
  });

  it("tracks a voiced stretch longer than one Viterbi region without a gap at the boundary", async () => {
    const model = createPitchModel(await readWeights(PITCH_PATH));
    try {
      const rate = 22_050;
      const audio = new Float32Array(Math.round(rate * (MAX_REGION_FRAMES + 150) * 0.01));
      for (let i = 0; i < audio.length; i++) {
        let s = 0;
        for (let h = 1; h <= 8; h++) s += Math.sin((2 * Math.PI * h * 220 * i) / rate) / h;
        audio[i] = 0.2 * s;
      }
      const progress: number[] = [];
      const track = trackPitch(model, audio, rate, (p) => progress.push(p));
      // Two regions (the cap, then the remainder) plus the closing report.
      expect(progress).toHaveLength(3);
      expect(progress[0]! * track.midi.length).toBeCloseTo(MAX_REGION_FRAMES, 5);
      expect(track.midi.length).toBeGreaterThan(MAX_REGION_FRAMES + 100);
      for (let t = MAX_REGION_FRAMES - 10; t < MAX_REGION_FRAMES + 10; t++) {
        expect(Math.abs(track.midi[t]! - 57)).toBeLessThan(0.5);
      }
    } finally {
      model.dispose();
    }
  }, 120_000);
});
