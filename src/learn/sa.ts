import type { DetectedTone } from "./tone";
import { fftRadix2 } from "./transcribe";

/** A conservative tonic candidate: a sustained low pitch supported by the vocal melody. */
export function estimateSa(instruments: readonly DetectedTone[], voice: readonly DetectedTone[]): number | undefined {
  const drone = new Array<number>(12).fill(0);
  for (const note of instruments) {
    if (note.midi < 60 && note.durationMs >= 2000 && note.confidence >= 0.6) drone[((note.midi % 12) + 12) % 12]! += note.durationMs;
  }
  const ranked = drone.map((duration, pc) => ({ duration, pc })).sort((a, b) => b.duration - a.duration);
  const best = ranked[0]!;
  if (best.duration < 2000 || ranked[1]!.duration > best.duration * 0.5) return undefined;
  if (!voice.length || best.duration < (Math.max(...voice.map(n => n.endMs)) - Math.min(...voice.map(n => n.startMs))) * 0.2) return undefined;
  const total = voice.reduce((sum, note) => sum + note.durationMs, 0);
  const support = voice.filter(note => note.confidence >= 0.6 && ((note.midi % 12) + 12) % 12 === best.pc).reduce((sum, note) => sum + note.durationMs, 0);
  return total > 0 && support / total >= 0.2 ? best.pc : undefined;
}

/** Find persistent tonic and fifth pitches only when other pitch classes do not dominate. */
export function estimateSaFromAudio(pcm: Float32Array, rate: number, voice: readonly DetectedTone[], tuningCents: number): number | undefined {
  const size = 16384;
  if (!Number.isFinite(rate) || rate <= 0 || pcm.length < rate * 3 || pcm.length < size || !voice.length) return undefined;
  const count = Math.min(24, Math.floor(pcm.length / size));
  if (count < 2) return undefined;
  const low = Math.max(2, Math.ceil(80 * size / rate));
  const high = Math.min(size / 2 - 1, Math.floor(540 * size / rate));
  const bins = Array.from({ length: high + 2 }, () => [] as number[]);
  for (let frame = 0; frame < count; frame++) {
    const start = Math.round(frame * (pcm.length - size) / (count - 1));
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    for (let i = 0; i < size; i++) re[i] = pcm[start + i]! * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    fftRadix2(re, im);
    for (let k = low - 1; k <= high + 1; k++) bins[k]!.push(Math.hypot(re[k]!, im[k]!));
  }
  const floor = bins.map(values => values.sort((a, b) => a - b)[Math.floor(count * 0.2)] ?? 0);
  const peaks: Array<{ midi: number; value: number }> = [];
  for (let k = low; k <= high; k++) {
    if (floor[k]! <= floor[k - 1]! || floor[k]! <= (floor[k + 1] ?? 0)) continue;
    const midi = Math.round(69 + 12 * Math.log2(k * rate / size / 440) - tuningCents / 100);
    peaks.push({ midi, value: floor[k]! });
  }
  const total = voice.reduce((sum, note) => sum + note.durationMs, 0);
  if (!(total > 0)) return undefined;
  const candidates = peaks.filter(root => root.midi >= 45 && root.midi <= 72 && root.value > 0.01 &&
    peaks.some(fifth => [root.midi - 17, root.midi - 5, root.midi + 7].includes(fifth.midi) && fifth.value >= root.value * 0.25) &&
    voice.filter(n => n.confidence >= 0.6 && ((n.midi - root.midi) % 12 + 12) % 12 === 0)
      .reduce((sum, n) => sum + n.durationMs, 0) >= total * 0.2 &&
    !peaks.some(p => ((p.midi - root.midi) % 12 + 12) % 12 !== 0 && ((p.midi - root.midi) % 12 + 12) % 12 !== 7 && p.value > root.value * 0.6));
  const pcs = new Set(candidates.map(p => ((p.midi % 12) + 12) % 12));
  return pcs.size === 1 ? [...pcs][0] : undefined;
}
