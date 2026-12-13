import { afterAll, expect, it } from "vitest";
import { arrangeSong } from "../../src/learn/arrange";
import { disposeSongModels, MODEL_SAMPLE_RATE, transcribeWithModel, type SongModels } from "../../src/learn/modelTranscription";
import { loadModels } from "../songModels";

interface Note { midi: number; start: number; duration: number }

const cases = [
  { name: "ornamented pentatonic, low register", keys: [52, 55, 57, 58, 57, 55, 52, 55, 57, 60, 58, 57], drone: [40, 47], chord: [] },
  { name: "chromatic steps and repeated keys", keys: [64, 65, 68, 67, 65, 65, 64, 62, 64, 65, 68, 64], drone: [], chord: [48, 55, 60] },
  { name: "sliding phrases with drone and chord", keys: [69, 71, 72, 76, 74, 72, 71, 69, 72, 74, 72, 69], drone: [45, 52], chord: [48, 55, 60] },
  { name: "high register uneven steps", keys: [77, 78, 81, 83, 81, 78, 77, 74, 77, 81, 83, 81], drone: [53, 60], chord: [] },
];

function render(keys: number[], drone: number[], chord: number[], stress = false): { pcm: Float32Array; truth: Note[] } {
  const sr = MODEL_SAMPLE_RATE;
  let at = 0.3;
  const truth = keys.map((midi, i) => {
    const spacing = stress ? [0.3, 0.52, 0.4, 0.7][i % 4]! : 0.48;
    const note = { midi, start: at, duration: stress ? spacing * 0.8 : i % 4 === 1 ? 0.25 : 0.38 };
    at += spacing;
    return note;
  });
  const pcm = new Float32Array(Math.ceil((truth.at(-1)!.start + 0.8) * sr));
  for (const [index, note] of truth.entries()) {
    let phase = 0;
    const start = Math.round(note.start * sr);
    for (let i = 0; i < note.duration * sr; i++) {
      const t = i / sr;
      const slide = index && t < 0.04 ? (keys[index - 1]! - note.midi) * (1 - t / 0.04) : 0;
      const depth = stress ? [0.2, 0.8, 0.4, 1.1][index % 4]! : 0.45;
      const pitch = note.midi + slide + (t > 0.1 ? depth * Math.sin(2 * Math.PI * 5.5 * t) : 0);
      const hz = 440 * 2 ** ((pitch - 69) / 12);
      phase += 2 * Math.PI * hz / sr;
      let voice = 0;
      for (let k = 1; k <= 8; k++) {
        const formant = stress ? 1 + 2 * Math.exp(-(((k * hz - 700) / 250) ** 2)) : 1;
        voice += formant * Math.sin(k * phase) / k;
      }
      const envelope = Math.min(1, t / 0.02, (note.duration - t) / 0.04);
      pcm[start + i] = pcm[start + i]! + voice * envelope * 0.12;
    }
  }
  for (const midi of [...drone, ...chord]) {
    for (let i = 0; i < pcm.length; i++) {
      const t = i / sr;
      const shifted = stress && chord.includes(midi) ? midi + [0, 5, 3, 7][Math.floor(t / 1.5) % 4]! : midi;
      const hz = 440 * 2 ** ((shifted - 69) / 12);
      const envelope = drone.includes(midi) ? Math.min(1, t / 0.1) : Math.exp(-(t % 1.92) * 1.8);
      pcm[i] = pcm[i]! + Math.sin(2 * Math.PI * hz * t) * envelope * (stress && chord.includes(midi) ? 0.1 : 0.025);
    }
  }
  return { pcm, truth };
}

function score(found: Array<{ midi: number; startMs: number }>, truth: Note[]): number {
  const used = new Set<number>();
  let hits = 0;
  for (const note of truth) {
    const index = found.findIndex((f, i) => !used.has(i) && f.midi === note.midi && Math.abs(f.startMs - note.start * 1000) <= 50);
    if (index >= 0) { used.add(index); hits++; }
  }
  return 2 * hits / (found.length + truth.length);
}

let models: SongModels | undefined;
afterAll(() => { if (models) disposeSongModels(models); });

it("reports exact-key onset accuracy on synthetic ornamented arrangements", async () => {
  models = await loadModels();
  const scenarios = [...cases, { name: "stress: changing loud chords and vowel-like lead", keys: [60, 63, 65, 67, 65, 63, 62, 60, 63, 65, 68, 67], drone: [36, 43], chord: [48, 55, 60] }];
  for (const [index, scenario] of scenarios.entries()) {
    const { pcm, truth } = render(scenario.keys, scenario.drone, scenario.chord, index === cases.length);
    const result = transcribeWithModel(pcm, scenario.name, models, () => undefined);
    const map = arrangeSong(result.program, result.tones, "melody", result.lead);
    const found = map.steps.map((step) => ({ midi: step.notes[0]! - map.octaveShift, startMs: step.startMs }));
    const f1 = score(found, truth);
    console.log(`${scenario.name}: exact-key onset F1 ${(f1 * 100).toFixed(1)}% (${f1 > 0.95 ? "above" : "below"} aspirational >95% target); ${found.length} found / ${truth.length} expected; source: ${result.summary.melodySource}`);
    expect(Number.isFinite(f1)).toBe(true);
    expect(f1).toBeGreaterThanOrEqual(0);
    expect(f1).toBeLessThanOrEqual(1);
    expect(f1, scenario.name).toBeGreaterThan(0.95);
    expect(result.summary.melodySource, scenario.name).toBe("voice");
  }
}, 600_000);
