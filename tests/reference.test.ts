import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { decodeWav } from "../src/engine/decode";
import { disposeSongModels, MODEL_SAMPLE_RATE, transcribeWithModel } from "../src/learn/modelTranscription";
import { onsetF1, referenceOnsets } from "./bench/score";
import { loadModels } from "./songModels";

const directory = "private/song-references";

function regular(path: string, maxBytes: number): void {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error(`Invalid reference file: ${path}`);
}

it("reports exact-key onset accuracy against musician references", async () => {
  for (const path of ["private", directory]) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Invalid reference directory: ${path}`);
  }
  const names = readdirSync(directory);
  const wavs = names.filter(name => name.endsWith(".wav")).sort();
  if (!wavs.length || wavs.length > 100) throw new Error("Provide 1–100 matching WAV and JSON references in private/song-references");
  const jsons = names.filter(name => name.endsWith(".json"));
  if (jsons.length !== wavs.length || wavs.some(name => !jsons.includes(`${name.slice(0, -4)}.json`))) throw new Error("Each WAV needs a matching JSON reference");
  const readReference = (name: string) => {
    const wav = join(directory, name);
    const annotation = join(directory, `${name.slice(0, -4)}.json`);
    regular(wav, 30_000_000);
    regular(annotation, 1_000_000);
    const bytes = readFileSync(wav);
    const audio = decodeWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    if (audio.sampleRate !== MODEL_SAMPLE_RATE || audio.channels.length !== 1 || audio.frames === 0 || audio.frames > MODEL_SAMPLE_RATE * 300) throw new Error(`Expected nonempty mono 22.05 kHz WAV of at most 5 minutes: ${name}`);
    const data: unknown = JSON.parse(readFileSync(annotation, "utf8"));
    if (!data || typeof data !== "object" || !("style" in data) || typeof data.style !== "string" || !data.style.trim() || data.style.length > 100 || /[\x00-\x1f\x7f]/.test(data.style) ||
        !("notes" in data) || !Array.isArray(data.notes) || !data.notes.length || data.notes.length > 20_000) throw new Error(`Invalid annotation: ${name}`);
    let previous = -1;
    const notes = data.notes.map((entry: unknown) => {
      if (!Array.isArray(entry) || entry.length !== 2 || !Number.isInteger(entry[0]) || entry[0] < 0 || entry[0] > 127 ||
          typeof entry[1] !== "number" || !Number.isFinite(entry[1]) || entry[1] < 0 || entry[1] < previous || entry[1] >= audio.frames * 1000 / audio.sampleRate) throw new Error(`Invalid note in ${name}`);
      previous = entry[1];
      return { midi: entry[0] as number, startMs: entry[1] as number };
    });
    return { name, style: data.style, pcm: audio.channels[0]!, notes };
  };
  const models = await loadModels();
  try {
    const styles = new Map<string, { hits: number; total: number }>();
    for (const name of wavs) {
      const reference = readReference(name);
      const result = transcribeWithModel(reference.pcm, reference.name, models, () => undefined);
      const found = referenceOnsets(result.program, result.tones, result.lead);
      const f1 = onsetF1(found, reference.notes);
      const total = found.length + reference.notes.length;
      const style = styles.get(reference.style) ?? { hits: 0, total: 0 };
      style.hits += Math.round(f1 * total / 2);
      style.total += total;
      styles.set(reference.style, style);
    }
    for (const [style, value] of styles) {
      const f1 = 2 * value.hits / value.total;
      console.log(`${style}: exact-key ±50 ms onset F1 ${(f1 * 100).toFixed(1)}% (${f1 > 0.95 ? "above" : "below"} >95% target)`);
      expect(Number.isFinite(f1)).toBe(true);
      expect.soft(f1, style).toBeGreaterThan(0.95);
    }
  } finally {
    disposeSongModels(models);
  }
}, 600_000);
