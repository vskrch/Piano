import { describe, expect, it } from "vitest";
import { leadFromPcm, mixedRecordingLead } from "../../src/learn/leadTrack";
import { noteName } from "../../src/music/pitch";
import type { DetectedTone } from "../../src/learn/transcribe";

const tone = (midi: number, startMs: number, durationMs = 300, confidence = 0.8): DetectedTone => ({
  midi, note: noteName(midi), hz: 0, startMs, endMs: startMs + durationMs, durationMs, velocity: 90, confidence,
});

function sineMelody(midis: number[], sampleRate = 22050): Float32Array {
  const noteSec = 0.35;
  const gapSec = 0.06;
  const total = Math.ceil((midis.length * (noteSec + gapSec) + 0.2) * sampleRate);
  const pcm = new Float32Array(total);
  let cursor = Math.floor(0.05 * sampleRate);
  for (const midi of midis) {
    const hz = 440 * 2 ** ((midi - 69) / 12);
    const len = Math.floor(noteSec * sampleRate);
    for (let i = 0; i < len && cursor + i < total; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 3);
      pcm[cursor + i] = (Math.sin(2 * Math.PI * hz * t) * 0.72 + Math.sin(2 * Math.PI * hz * 2 * t) * 0.22) * env * 0.65;
    }
    cursor += len + Math.floor(gapSec * sampleRate);
  }
  return pcm;
}

describe("recorded lead track", () => {
  it("returns no notes for audio that is too short or has a bad sample rate", () => {
    expect(leadFromPcm(new Float32Array(100), 22050)).toEqual([]);
    expect(leadFromPcm(sineMelody([60, 64, 67]), 0)).toEqual([]);
  });

  it("distinguishes adjacent semitones throughout the lead range and preserves dynamics", () => {
    for (let midi = 55; midi <= 79; midi++) {
      const hz = 440 * 2 ** ((midi - 69) / 12);
      const pcm = Float32Array.from({ length: 22050 }, (_, i) =>
        Math.sin(2 * Math.PI * hz * i / 22050) * (i < 9000 ? 0.1 : i > 13000 ? 0.5 : 0));
      const notes = leadFromPcm(pcm, 22050);
      expect(notes.map(n => n.midi)).toEqual([midi, midi]);
      expect(notes[0]!.velocity).toBeLessThan(notes[1]!.velocity);
    }
  });

  it("follows a clear sung-range melody", () => {
    const expected = [60, 64, 67, 69, 67, 64, 60];
    const lead = leadFromPcm(sineMelody(expected), 22050);
    expect(lead.map((tone) => tone.midi)).toEqual(expected);
    expect(lead.every((tone) => tone.durationMs >= 100)).toBe(true);
  });

  it("uses the recorded lead only when the mix skyline jumps off the tune", () => {
    const stable = [60, 62, 64, 65, 64, 62, 60, 62].flatMap((midi, i) => [tone(midi, i * 400), tone(48, i * 400, 380, 0.6)]);
    const jumping = Array.from({ length: 24 }, (_, i) => tone(i % 2 === 0 ? 74 : 57, i * 180, 160, 0.7));
    const lead = expectedLead();
    expect(mixedRecordingLead(stable, lead)).toBe(false);
    expect(mixedRecordingLead(jumping, lead)).toBe(true);
    expect(mixedRecordingLead(jumping, lead.slice(0, 3))).toBe(false);
    expect(mixedRecordingLead(jumping.slice(0, 10), lead)).toBe(false);
    expect(mixedRecordingLead(jumping, undefined)).toBe(false);
    expect(mixedRecordingLead([], lead)).toBe(false);
  });
});

function expectedLead(): DetectedTone[] {
  return [60, 62, 64, 65, 64, 62, 60, 62].map((midi, i) => tone(midi, i * 400));
}

it("rejects broadband percussion and measures periodicity on a pitched recording", () => {
  let seed = 1234;
  const noise = Float32Array.from({ length: 44100 }, (_, i) => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * Math.exp(-(i % 5000) / 1500);
  });
  expect(leadFromPcm(noise, 22050)).toEqual([]);
  const clear = leadFromPcm(sineMelody([60, 64, 67]), 22050);
  expect(clear.every(n => n.confidence > 0.9)).toBe(true);
});
