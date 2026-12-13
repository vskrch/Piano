import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { io, loadGraphModel, setBackend, type GraphModel } from "@tensorflow/tfjs";
import { setThreadsCount, setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { decodeWav, type WavPcm } from "../../src/engine/decode";
import { zoneVelocityGain } from "../../src/engine/pcm";
import { arrangeSong, extractMelody, findSections } from "../../src/learn/arrange";
import { fingeringProblems } from "../../src/learn/course";
import { leadFromPcm, mixedRecordingLead } from "../../src/learn/leadTrack";
import { MODEL_PATH, MODEL_SAMPLE_RATE, transcribeWithModel } from "../../src/learn/modelTranscription";
import { detectKeySignature, makePracticeMap, synthesizeDemoMelodyPcm, type DetectedTone } from "../../src/learn/transcribe";
import { resolveAttack, validateManifest } from "../../src/packs/manifest";

// Song Lab benchmark: real piano samples, the shipped model, ground truth known by construction.
const SR = MODEL_SAMPLE_RATE;
const PACK = "public/packs/practice-grand";
const manifest = validateManifest(JSON.parse(readFileSync(`${PACK}/manifest.json`, "utf8")));
const pcmCache = new Map<string, WavPcm>();
const sample = (asset: string) => {
  let pcm = pcmCache.get(asset);
  if (!pcm) {
    const wav = readFileSync(`${PACK}/samples/${asset}`);
    pcm = decodeWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
    pcmCache.set(asset, pcm);
  }
  return pcm;
};

interface Note { midi: number; start: number; dur: number; vel: number }

function renderPiano(out: Float32Array, notes: Note[], level = 1): void {
  for (const n of notes) {
    const zone = resolveAttack(manifest, n.midi, n.vel);
    const pcm = sample(zone.asset);
    const src = pcm.channels[0]!;
    const rate = 2 ** ((n.midi - zone.root - zone.cents / 100) / 12) * (pcm.sampleRate / SR);
    const gain = zoneVelocityGain(zone, n.vel) * level;
    const len = Math.round((n.dur + 0.08) * SR);
    const start = Math.round(n.start * SR);
    for (let i = 0; i < len && start + i < out.length; i++) {
      const pos = i * rate;
      const j = Math.floor(pos);
      if (j + 1 >= src.length) break;
      const fade = i < n.dur * SR ? 1 : 1 - (i - n.dur * SR) / (0.08 * SR);
      out[start + i] = out[start + i]! + (src[j]! + (src[j + 1]! - src[j]!) * (pos - j)) * gain * fade;
    }
  }
}

/** A sung-vowel-like lead: formant-weighted harmonics, delayed vibrato and short glides between notes. */
function renderVoice(out: Float32Array, notes: Note[], level: number): void {
  let prevHz = 0;
  for (const n of notes) {
    const hz = 440 * 2 ** ((n.midi - 69) / 12);
    const start = Math.round(n.start * SR);
    const len = Math.round(n.dur * SR);
    let phase = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const t = i / SR;
      const glide = prevHz && t < 0.03 ? prevHz * (hz / prevHz) ** (t / 0.03) : hz;
      const vib = t > 0.15 ? 2 ** ((25 / 1200) * Math.sin(2 * Math.PI * 5.5 * t)) : 1;
      const f = glide * vib;
      phase += (2 * Math.PI * f) / SR;
      let s = 0;
      for (let k = 1; k <= 10; k++) {
        const fk = k * f;
        const amp = (1 / k) * (1 + 2 * Math.exp(-(((fk - 700) / 250) ** 2)) + 1.5 * Math.exp(-(((fk - 1200) / 300) ** 2)));
        s += amp * Math.sin(k * phase);
      }
      const env = Math.min(1, t / 0.02) * Math.min(1, (n.dur - t) / 0.04);
      out[start + i] = out[start + i]! + s * env * level;
    }
    prevHz = hz;
  }
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PHRASE_A = [[0, 1], [2, 1], [4, 1], [2, 1], [3, 1], [2, 1], [1, 2]];
const PHRASE_B = [[4, 1], [5, 1], [4, 1], [3, 1], [2, 1], [1, 1], [0, 2]];

interface Song { name: string; tonic: number; minor: boolean; bpm: number; melody: Note[]; chords: Note[]; key: string }

function song(name: string, tonic: number, minor: boolean, bpm: number): Song {
  const scale = minor ? MINOR : MAJOR;
  const beat = 60 / bpm;
  const degree = (d: number) => tonic + 12 + scale[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7);
  const melody: Note[] = [];
  const chords: Note[] = [];
  let t = 0.3;
  ["A", "A", "B", "A"].forEach((part) => {
    const phrase = part === "A" ? PHRASE_A : PHRASE_B;
    const barStart = t;
    for (const [d, beats] of phrase) {
      melody.push({ midi: degree(d!), start: t, dur: beats! * beat * 0.9, vel: 100 });
      t += beats! * beat;
    }
    t += beat;
    const roots = part === "A" ? [0, 3] : [4, 0];
    roots.forEach((r, i) => {
      const at = barStart + i * 4 * beat;
      const drop = degree(r) - 24 >= 40 ? 24 : 12;
      for (const d of [r, r + 2, r + 4]) chords.push({ midi: degree(d) - drop, start: at, dur: 4 * beat * 0.95, vel: 55 });
    });
  });
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return { name, tonic, minor, bpm, melody, chords, key: `${names[tonic % 12]} ${minor ? "Minor" : "Major"}` };
}

const SONGS: Song[] = [
  song("C major 96", 48, false, 96), song("G major 110", 55, false, 110), song("D major 84", 50, false, 84),
  song("F major 120", 53, false, 120), song("A minor 92", 45, true, 92), song("E minor 104", 52, true, 104),
  song("A# major 88", 46, false, 88), song("E major 116", 52, false, 116),
];

function f1(found: Pick<DetectedTone, "midi" | "startMs">[], truth: Note[], octaveFree = false): number {
  const used = new Set<number>();
  let hits = 0;
  for (const n of truth) {
    const i = found.findIndex((t, k) => !used.has(k) && Math.abs(t.startMs / 1000 - n.start) <= 0.05
      && (octaveFree ? (t.midi - n.midi) % 12 === 0 : t.midi === n.midi));
    if (i >= 0) { used.add(i); hits += 1; }
  }
  const p = found.length ? hits / found.length : 0;
  const r = truth.length ? hits / truth.length : 0;
  return p + r ? (2 * p * r) / (p + r) : 0;
}

async function model(): Promise<GraphModel> {
  const path = `public${MODEL_PATH}`;
  const data = JSON.parse(readFileSync(path, "utf8"));
  setWasmPaths(resolve("node_modules/@tensorflow/tfjs-backend-wasm/dist") + "/");
  setThreadsCount(1);
  await setBackend("wasm");
  return loadGraphModel(io.fromMemory({
    modelTopology: data.modelTopology,
    weightSpecs: data.weightsManifest[0].weights,
    weightData: new Uint8Array(readFileSync(resolve(path, "../group1-shard1of1.bin"))).buffer,
  }));
}

describe("Song Lab benchmark", () => {
  it("turns realistic recordings into playable, correct practice maps", async () => {
    const graph = await model();
    const rows: Array<Record<string, unknown>> = [];
    let audioSec = 0;
    let workSec = 0;
    try {
      for (const s of SONGS) {
        const seconds = s.melody.at(-1)!.start + 2;
        const versions: Record<string, Float32Array> = {};
        const solo = new Float32Array(Math.ceil(seconds * SR));
        renderPiano(solo, s.melody);
        versions.solo = solo;
        const band = new Float32Array(solo.length);
        renderPiano(band, s.melody);
        renderPiano(band, s.chords, 0.8);
        versions.band = band;
        const vocal = new Float32Array(solo.length);
        renderVoice(vocal, s.melody, 0.05);
        renderPiano(vocal, s.chords, 0.8);
        versions.vocal = vocal;
        const row: Record<string, unknown> = { song: s.name };
        for (const [name, pcm] of Object.entries(versions)) {
          const t0 = performance.now();
          const result = transcribeWithModel(pcm, s.name, graph, () => undefined);
          workSec += (performance.now() - t0) / 1000;
          audioSec += pcm.length / SR;
          const melody = extractMelody(result.tones);
          row[`${name}F1`] = f1(melody, s.melody);
          row[`${name}OctaveFreeF1`] = f1(melody, s.melody, true);
          const easy = arrangeSong(result.program, result.tones, "melody", result.lead);
          const played = easy.steps.map(step => ({ midi: step.notes[0]! - easy.octaveShift, startMs: step.startMs }));
          row[`${name}PracticeF1`] = f1(played, s.melody, name === "vocal");
          row[`${name}PracticeExactF1`] = f1(played, s.melody);
          row[`${name}LeadSelected`] = mixedRecordingLead(result.tones, result.lead);
          if (name === "band") {
            row.key = detectKeySignature(result.tones);
            row.keyOk = row.key === s.key;
            const bpm = result.summary.bpm;
            row.bpm = bpm;
            row.tempoOk = [1, 2, 0.5].some((m) => Math.abs(bpm / (s.bpm * m) - 1) <= 0.05);
            const medium = arrangeSong(result.program, result.tones, "melody-bass", result.lead);
            const labels = findSections(easy.steps, s.bpm).map((x) => (x.repeat ? `${x.label}'` : x.label));
            row.sections = labels.join(" ");
            row.sectionsOk = labels.join(" ") === "A A' B A'";
            const problems = [...fingeringProblems(easy), ...fingeringProblems(medium)];
            row.playable = problems.length === 0;
            if (problems.length) row.problems = problems.slice(0, 3);
          }
        }
        rows.push(row);
      }
    } finally {
      graph.dispose();
    }
    const mean = (k: string) => rows.reduce((sum, r) => sum + (r[k] as number), 0) / rows.length;
    const count = (k: string) => rows.filter((r) => r[k] === true).length;
    const checks = [
      { id: "S9", label: "Easy piano F1", value: mean("soloPracticeF1"), limit: ">= 0.90", pass: mean("soloPracticeF1") >= 0.9 },
      { id: "S10", label: "Easy with accompaniment F1", value: mean("bandPracticeF1"), limit: ">= 0.80", pass: mean("bandPracticeF1") >= 0.8 },
      { id: "S11", label: "Easy vocal F1 (octave-free)", value: mean("vocalPracticeF1"), limit: ">= 0.70", pass: mean("vocalPracticeF1") >= 0.7 },
      { id: "S1", label: "piano melody F1", value: mean("soloF1"), limit: ">= 0.90", pass: mean("soloF1") >= 0.9 },
      { id: "S2", label: "melody F1 under piano accompaniment", value: mean("bandF1"), limit: ">= 0.80", pass: mean("bandF1") >= 0.8 },
      { id: "S3", label: "vocal-style lead F1 (octave-free)", value: mean("vocalOctaveFreeF1"), limit: ">= 0.70", pass: mean("vocalOctaveFreeF1") >= 0.7 },
      { id: "S4", label: "key detected", value: count("keyOk"), limit: ">= 7 of 8", pass: count("keyOk") >= 7 },
      { id: "S5", label: "tempo within 5% (or x2)", value: count("tempoOk"), limit: ">= 6 of 8", pass: count("tempoOk") >= 6 },
      { id: "S6", label: "AABA sections recovered", value: count("sectionsOk"), limit: ">= 5 of 8", pass: count("sectionsOk") >= 5 },
      { id: "S7", label: "easy and medium versions playable", value: count("playable"), limit: "8 of 8", pass: count("playable") === 8 },
      { id: "S8", label: "analysis seconds per audio second (Node, 1 thread)", value: workSec / audioSec, limit: "<= 0.5", pass: workSec / audioSec <= 0.5 },
    ];
    mkdirSync(resolve("docs/evidence"), { recursive: true });
    const score = checks.filter((c) => c.pass).length / checks.length;
    writeFileSync(resolve("docs/evidence/songlab-benchmark.json"), JSON.stringify({ generated: new Date().toISOString(), score, checks, rows }, null, 2) + "\n");
    for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"} ${c.id} ${c.label}: ${typeof c.value === "number" ? c.value.toFixed(3) : c.value} (${c.limit})`);
    console.log(`songlab score ${(score * 100).toFixed(1)}%`);
    for (const r of rows) console.log(JSON.stringify(r));
    for (const c of checks) expect.soft(c.pass, `${c.id} ${c.label} = ${c.value}`).toBe(true);
  }, 600_000);

  it("routes the one-click Sample Song through the shipped model into 12 clean steps", async () => {
    const graph = await model();
    try {
      const { pcm } = synthesizeDemoMelodyPcm(SR);
      const result = transcribeWithModel(pcm, "Sample Concert Melody", graph, () => undefined);
      const groups = [
        [60], [64], [67], [69], [67], [65], [64], [62],
        [60], [60, 64, 67], [62, 67], [60, 64, 67],
      ];
      const notes = result.program.steps.map((s) => s.notes);
      expect(notes).toHaveLength(groups.length);
      notes.forEach((step, i) => {
        for (const midi of groups[i]!) expect(step, `step ${i + 1}`).toContain(midi);
      });
      expect(result.summary.keySignature).toBe("C Major");
      expect(Math.abs(result.summary.bpm - 120) / 120).toBeLessThanOrEqual(0.05);
      expect(result.program.acts.length).toBeGreaterThanOrEqual(1);
    } finally {
      graph.dispose();
    }
  }, 600_000);
});

it("preserves attacks across analysis batches and past 150 seconds", async () => {
  const graph = await model();
  try {
    const pcm = new Float32Array(SR * 154);
    const notes = [59.45, 60.4, 119.3, 120.4, 152].map((start, i) => ({
      midi: [60, 64, 67, 64, 60][i]!, start, dur: 0.8, vel: 90,
    }));
    renderPiano(pcm, notes);
    const result = transcribeWithModel(pcm, "Boundary notes", graph, () => undefined);
    expect(result.tones.map(t => t.midi)).toEqual(notes.map(n => n.midi));
    result.tones.forEach((t, i) => expect(Math.abs(t.startMs - notes[i]!.start * 1000)).toBeLessThan(50));
  } finally {
    graph.dispose();
  }
});


it("uses the tracked PCM lead when accompaniment detections jump", () => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ midi: [60, 62, 64, 65][i % 4]!, start: 0.3 + i * 0.5, dur: 0.4, vel: 100 }));
  const pcm = new Float32Array(SR * 7);
  renderVoice(pcm, notes, 0.05);
  const lead = leadFromPcm(pcm, SR);
  const tones: DetectedTone[] = notes.flatMap((n, i) => [n.midi, i % 2 ? 80 : 52].map(midi => ({
    midi, note: "", hz: 440 * 2 ** ((midi - 69) / 12), startMs: n.start * 1000,
    endMs: (n.start + n.dur) * 1000, durationMs: n.dur * 1000, velocity: n.vel, confidence: 0.9,
  })));
  const base = makePracticeMap(tones, { durationSec: 7, bpm: 120, title: "Mixed", source: "audio" });
  expect(mixedRecordingLead(tones, lead)).toBe(true);
  const easy = arrangeSong(base.program, tones, "melody", lead);
  const played = easy.steps.map(step => ({ midi: step.notes[0]! - easy.octaveShift, startMs: step.startMs }));
  expect(f1(played, notes)).toBeGreaterThanOrEqual(0.9);
});
