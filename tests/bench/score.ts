export function onsetF1(found: readonly { midi: number; startMs: number }[], truth: readonly { midi: number; startMs: number }[]): number {
  const used = new Set<number>();
  let hits = 0;
  for (const note of truth) {
    const index = found.findIndex((f, i) => !used.has(i) && f.midi === note.midi && Math.abs(f.startMs - note.startMs) <= 50);
    if (index >= 0) { used.add(index); hits++; }
  }
  return 2 * hits / (found.length + truth.length);
}
import { arrangeSong } from "../../src/learn/arrange";
import type { PracticeProgram } from "../../src/learn/lessons";
import type { DetectedTone } from "../../src/learn/transcribe";

export function referenceOnsets(program: PracticeProgram, tones: readonly DetectedTone[], lead?: readonly DetectedTone[]): Array<{ midi: number; startMs: number }> {
  return arrangeSong(program, tones, "original", lead).steps.map(s => ({ midi: s.strikes![0]!.midi, startMs: s.startMs }));
}

