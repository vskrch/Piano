import { expect, it } from "vitest";
import { estimateSa, estimateSaFromAudio } from "../../src/learn/sa";
import type { DetectedTone } from "../../src/learn/tone";

const note = (midi: number, durationMs: number): DetectedTone => ({ midi, durationMs, startMs: 0, endMs: durationMs, note: "", hz: 0, velocity: 80, confidence: 0.9 });

it("estimates Sa only when a dominant low sustained pitch is supported by the sung line", () => {
  const voice = [note(62, 600), note(66, 300), note(69, 300)];
  expect(estimateSa([note(38, 4000), note(45, 1000)], voice)).toBe(2);
  expect(estimateSa([note(38, 1000)], voice)).toBeUndefined();
  expect(estimateSa([note(38, 4000), note(45, 4000)], voice)).toBeUndefined();
  expect(estimateSa([note(38, 4000)], [note(64, 1000)])).toBeUndefined();
  expect(estimateSa([note(38, 2000)], [note(62, 12000)])).toBeUndefined();
  expect(estimateSa([note(38, 4000)], [{ ...note(62, 1000), confidence: 0.2 }])).toBeUndefined();
});

it("finds a persistent tonic-fifth drone but abstains on silence, single tones and chords", () => {
  const sr = 22050;
  const render = (midis: number[]) => Float32Array.from({ length: sr * 4 }, (_, i) =>
    midis.reduce((sum, midi) => sum + 0.08 * Math.sin(2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * i / sr), 0));
  const voice = [note(62, 600), note(66, 300), note(69, 300)];
  expect(estimateSaFromAudio(render([50, 57]), sr, voice, 0)).toBe(2);
  expect(estimateSaFromAudio(render([]), sr, voice, 0)).toBeUndefined();
  expect(estimateSaFromAudio(render([50]), sr, voice, 0)).toBeUndefined();
  expect(estimateSaFromAudio(render([50, 54, 57]), sr, voice, 0)).toBeUndefined();
  expect(estimateSaFromAudio(render([50, 57, 66]), sr, voice, 0)).toBeUndefined();
  expect(estimateSaFromAudio(render([50, 57]), sr, [note(64, 1000)], 0)).toBeUndefined();
  expect(estimateSaFromAudio(new Float32Array(16384), 1000, voice, 0)).toBeUndefined();
  const gVoice = [note(67, 600), note(71, 300), note(74, 300)];
  expect(estimateSaFromAudio(render([67, 50]), sr, gVoice, 0)).toBe(7);
  expect(estimateSaFromAudio(render([67, 62]), sr, gVoice, 0)).toBe(7);
  expect(estimateSaFromAudio(render([48, 67]), sr, [note(60, 1000)], 0)).toBeUndefined();
});
