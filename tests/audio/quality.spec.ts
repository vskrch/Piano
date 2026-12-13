import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { decodeWav } from "../../src/engine/decode";
import type { PackManifest } from "../../src/packs/manifest";
import type { AudioQaResult } from "./harness";
import { attackDelaySec, envelopeDb, mixToMono, percentile } from "./metrics";

interface Check {
  id: string;
  label: string;
  value: number;
  limit: string;
  pass: boolean;
}

const finite = (xs: Array<number | null>) => xs.filter((x): x is number => x != null && Number.isFinite(x));

const REFERENCE_FILE = resolve("tests/audio/reference-envelopes.json");
const WINDOW = 0.05;
/** The S05 recordings end in a fade, so their final second is not natural decay. */
const SOURCE_FADE_SEC = 1.0;

interface Reference { key: number; source: string; root: number; cents: number; envelopeDb: number[] }
interface ReferenceFile { sustain: Reference[]; attackRiseMs: Record<string, number> }

/**
 * Measurements of the full-length recordings the vel-80 layer is cut from: held-note envelopes for the sustain
 * keys and each key's own attack rise (-30 dB to -20 dB of its first-100 ms peak, at the key's playback rate).
 * Regenerated from the local full pack when it exists; otherwise read from the committed derived file for CI.
 */
function references(sustainKeys: number[]): ReferenceFile {
  const practice = JSON.parse(readFileSync(resolve("public/packs/practice-grand/manifest.json"), "utf8")) as PackManifest;
  const zoneFor = (key: number, velocity: number) =>
    practice.zones.find((z) => z.trigger === "attack" && z.lokey <= key && key <= z.hikey && z.lovel <= velocity && velocity <= z.hivel);
  const fullPath = resolve("public/packs/dev-grand/manifest.json");
  if (!existsSync(fullPath)) return JSON.parse(readFileSync(REFERENCE_FILE, "utf8")) as ReferenceFile;
  const full = JSON.parse(readFileSync(fullPath, "utf8")) as PackManifest;
  const bySource = new Map(Object.entries(full.assets).map(([name, a]) => [a.source, name]));
  const out: ReferenceFile = { sustain: [], attackRiseMs: {} };
  const load = (key: number, velocity: number) => {
    const zone = zoneFor(key, velocity);
    const source = zone ? practice.assets[zone.asset]?.source : undefined;
    const fullName = source ? bySource.get(source) : undefined;
    if (!zone || !source || !fullName) return null;
    const wav = readFileSync(resolve("public/packs/dev-grand/samples", fullName));
    const pcm = decodeWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
    const mono = mixToMono(pcm.channels);
    let peak = 0;
    for (let i = 0; i < Math.min(mono.length, pcm.sampleRate * 0.4); i++) peak = Math.max(peak, Math.abs(mono[i]!));
    let onset = 0;
    while (onset < mono.length && Math.abs(mono[onset]!) < peak * 0.0316) onset++;
    return { zone, source, mono, sampleRate: pcm.sampleRate, onset, rate: 2 ** ((key - zone.root - zone.cents / 100) / 12) };
  };
  for (let key = 36; key <= 96; key++) {
    const a = load(key, 80);
    if (!a) continue;
    const t30 = attackDelaySec(a.mono, a.sampleRate, a.onset, 0.1 * a.rate, 30);
    const t20 = attackDelaySec(a.mono, a.sampleRate, a.onset, 0.1 * a.rate, 20);
    out.attackRiseMs[String(key)] = Math.round(((t20 - t30) / a.rate) * 10000) / 10;
    if (!sustainKeys.includes(key)) continue;
    const held = load(key, 100);
    if (!held) continue;
    const { zone, source, mono, onset, sampleRate } = held;
    const usable = mono.subarray(0, Math.max(0, mono.length - Math.round(SOURCE_FADE_SEC * sampleRate)));
    const env = envelopeDb(usable.subarray(Math.max(0, onset - Math.round(0.00075 * sampleRate))), sampleRate, WINDOW);
    out.sustain.push({ key, source, root: zone.root, cents: zone.cents, envelopeDb: env.map((d) => Math.round(d * 100) / 100) });
  }
  writeFileSync(REFERENCE_FILE, JSON.stringify(out) + "\n");
  return out;
}

/** Median of an envelope over ±0.5 s: averages out string beating (periods of ~0.3-2 s). */
function smoothed(env: number[], t: number): number | null {
  const a = Math.round((t - 0.5) / WINDOW);
  const b = Math.round((t + 0.5) / WINDOW);
  if (a < 0 || b >= env.length) return null;
  const vals = env.slice(a, b + 1).sort((x, y) => x - y);
  return vals[Math.floor(vals.length / 2)]!;
}

const attackLevel = (env: number[]) => env.slice(1, 6).reduce((s, d) => s + d, 0) / 5;

/** Rendered held-note decay against the real recording: worst deviation and worst excess drop per 0.5 s. */
function compareDecay(result: AudioQaResult, refs: Reference[]) {
  return result.sustain.flatMap((s) => {
    const ref = refs.find((r) => r.key === s.key);
    if (!ref) return [];
    const rate = 2 ** ((s.key - ref.root - ref.cents / 100) / 12);
    const refAt = (t: number) => smoothed(ref.envelopeDb, t * rate);
    const renAt = (t: number) => smoothed(s.envelopeDb, t);
    const ref0 = attackLevel(ref.envelopeDb);
    const ren0 = attackLevel(s.envelopeDb);
    let maxAbsDb = 0;
    let maxExcessDropDb = 0;
    let points = 0;
    const series: Array<[number, number, number]> = [];
    for (let t = 1; t <= 8; t += 0.5) {
      const r = refAt(t);
      const n = renAt(t);
      if (r == null || n == null) continue;
      series.push([t, Math.round((n - ren0) * 10) / 10, Math.round((r - ref0) * 10) / 10]);
      maxAbsDb = Math.max(maxAbsDb, Math.abs(n - ren0 - (r - ref0)));
      const r0 = refAt(t - 0.5);
      const n0 = renAt(t - 0.5);
      if (r0 != null && n0 != null) maxExcessDropDb = Math.max(maxExcessDropDb, n0 - n - (r0 - r));
      points += 1;
    }
    // How fast the real recording itself falls within 50 ms (string beating), for context on raw per-window drops.
    let refRawDrop = 0;
    for (let i = Math.round(0.3 / WINDOW) + 1; i < Math.min(ref.envelopeDb.length, Math.round((8 * rate) / WINDOW)); i++) {
      refRawDrop = Math.max(refRawDrop, ref.envelopeDb[i - 1]! - ref.envelopeDb[i]!);
    }
    return [{ key: s.key, maxAbsDb, maxExcessDropDb, refRawDrop, points, series }];
  });
}

test("piano sound measured through the real engine graph", async ({ page }) => {
  await page.goto("/tests/audio/qa.html");
  const harnessUrl = "/tests/audio/harness.ts";
  const result = (await page.evaluate(async (url) => {
    const mod = await import(/* @vite-ignore */ url);
    return mod.runAudioQa();
  }, harnessUrl)) as AudioQaResult;

  const steps = result.loudnessDb.slice(1).map((l, i) => Math.abs(l - result.loudnessDb[i]!));
  const tuning = result.tuningCents;
  const tuningSteps = tuning.slice(1).flatMap((c, i) => (c != null && tuning[i] != null ? [Math.abs(c - tuning[i]!)] : []));
  const velSteps = result.velocity.map((v) => v.loudnessDb.slice(1).map((l, i) => l - v.loudnessDb[i]!));
  const ranges = result.velocity.map((v) => v.loudnessDb.at(-1)! - v.loudnessDb[0]!);
  const brightness = result.velocity.map((v) => v.centroidHz.at(-1)! / v.centroidHz[20]!);
  // Treble spectra are dominated by the fundamental, so ff brightens them less than mid and bass notes.
  const brightnessOk = result.velocity.every((v, i) => brightness[i]! >= (v.key <= 76 ? 1.2 : 1.1));
  const spearman = (xs: number[], ys: number[]) => {
    const rank = (a: number[]) => {
      const order = a.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
      const r = new Array<number>(a.length);
      order.forEach(([, idx], k) => (r[idx] = k));
      return r;
    };
    const rx = rank(xs);
    const ry = rank(ys);
    const n = xs.length;
    return 1 - (6 * rx.reduce((s, v, i) => s + (v - ry[i]!) ** 2, 0)) / (n * (n * n - 1));
  };
  const brightTrend = Math.min(...result.velocity.map((v) => spearman(v.velocities, v.centroidHz)));
  const timbreSteps = result.velocity.map((v) => Math.max(...v.centroidHz.slice(1).map((c, i) => Math.abs(c / v.centroidHz[i]! - 1) * 100)));
  const sixSecond = result.sustain
    .filter((s) => s.key <= 72)
    .map((s) => s.envelopeDb[Math.round(6 / s.windowSec)]! - s.envelopeDb[Math.round(0.3 / s.windowSec)]!);
  const refs = references(result.sustain.map((s) => s.key));
  const decay = compareDecay(result, refs.sustain);
  const seams = result.loopSeamClickDb.map((s) => s.db);
  // Rise from first audible sound to -20 dB, minus the recording's own rise: what the engine adds to the attack.
  const addedRiseMs = result.keys.map((key, i) => result.attackDelayMs[i]! - result.attackPrerollMs[i]! - (refs.attackRiseMs[String(key)] ?? Number.NaN));

  // Limits: adjacent-key evenness and tuning steps a regulated, tuned grand stays within; JND-scale velocity steps;
  // a 25–50 dB pp–ff span; HF click spikes below audibility; no clipping; no energy pile-up on re-strikes.
  const checks: Check[] = [
    { id: "A1", label: "A4 tuning (cents)", value: Math.abs(tuning[69 - 36] ?? 99), limit: "<= 3", pass: Math.abs(tuning[69 - 36] ?? 99) <= 3 },
    { id: "A2", label: "max adjacent tuning step (cents)", value: Math.max(...tuningSteps), limit: "<= 6", pass: Math.max(...tuningSteps) <= 6 },
    { id: "A3", label: "max |tuning| 36-96 (cents)", value: Math.max(...finite(tuning).map(Math.abs)), limit: "<= 20", pass: Math.max(...finite(tuning).map(Math.abs)) <= 20 },
    { id: "A4", label: "max adjacent-key loudness step (dB)", value: Math.max(...steps), limit: "<= 3", pass: Math.max(...steps) <= 3 },
    { id: "A5", label: "p90 adjacent-key loudness step (dB)", value: percentile(steps, 90), limit: "<= 1.5", pass: percentile(steps, 90) <= 1.5 },
    { id: "A6", label: "worst velocity reversal (dB)", value: -Math.min(...velSteps.flat()), limit: "<= 0.3", pass: Math.min(...velSteps.flat()) >= -0.3 },
    { id: "A7", label: "largest loudness jump per 2 velocity steps (dB)", value: Math.max(...velSteps.flat()), limit: "<= 1.5", pass: Math.max(...velSteps.flat()) <= 1.5 },
    { id: "A8", label: "min pp-ff dynamic range (dB)", value: Math.min(...ranges), limit: "25..50", pass: Math.min(...ranges) >= 25 && Math.max(...ranges) <= 50 },
    {
      id: "A9",
      label: "brightness gain vel 127 vs 41, min (x); rank trend >= 0.9",
      value: Math.min(...brightness),
      limit: ">= 1.2 (<= E5), >= 1.1 (treble)",
      pass: brightnessOk && brightTrend >= 0.9,
    },
    {
      id: "A10",
      label: "worst sustain drop beyond the recording's own, per 0.5 s (dB)",
      value: Math.max(...decay.map((d) => d.maxExcessDropDb)),
      limit: "<= 4",
      pass: decay.length === result.sustain.length && Math.max(...decay.map((d) => d.maxExcessDropDb)) <= 4,
    },
    { id: "A11", label: "worst level at 6 s vs 0.3 s, keys <= C5 (dB)", value: Math.min(...sixSecond), limit: ">= -50", pass: Math.min(...sixSecond) >= -50 },
    { id: "A12", label: "worst release click (dB HF spike)", value: Math.max(...result.releaseClickDb), limit: "<= 6", pass: Math.max(...result.releaseClickDb) <= 6 },
    {
      id: "A13",
      label: "worst voice-steal click (dB HF spike, 6 real steals)",
      value: Math.max(...result.stealClickDb),
      limit: "<= 6",
      pass: result.steals >= 6 && Math.max(...result.stealClickDb) <= 6,
    },
    {
      id: "A14",
      label: "worst loop seam click (dB HF spike)",
      value: seams.length ? Math.max(...seams) : Number.NaN,
      limit: "<= 3 (needs looped tails)",
      pass: seams.length > 0 && Math.max(...seams) <= 3,
    },
    { id: "A15", label: "peak with 10-note ff chord + pedal + hall", value: result.headroomPeak, limit: "<= 0.999", pass: result.headroomPeak <= 0.999 },
    { id: "A16", label: "re-strike energy build-up with pedal (dB)", value: result.repeatBuildupDb, limit: "<= 2.5", pass: result.repeatBuildupDb <= 2.5 },
    {
      id: "A17",
      label: "max silent pre-roll before audible sound, -30 dB (ms)",
      value: Math.max(...result.attackPrerollMs),
      limit: "<= 3",
      pass: Math.max(...result.attackPrerollMs) <= 3,
    },
    {
      id: "A20",
      label: "max attack rise added beyond the recording's own (ms)",
      value: Math.max(...addedRiseMs),
      limit: "<= 2.5",
      pass: addedRiseMs.every(Number.isFinite) && Math.max(...addedRiseMs) <= 2.5,
    },
  ];
  checks.push(
    {
      id: "A18",
      label: "held-note decay vs the full recording, 1-8 s (dB)",
      value: Math.max(...decay.map((d) => d.maxAbsDb)),
      limit: "<= 4",
      pass: decay.length === result.sustain.length && Math.max(...decay.map((d) => d.maxAbsDb)) <= 4,
    },
    { id: "A19", label: "largest timbre step per 2 velocity steps (% centroid)", value: Math.max(...timbreSteps), limit: "<= 6", pass: Math.max(...timbreSteps) <= 6 },
  );

  const report = {
    generated: new Date().toISOString(),
    pack: "practice-grand",
    score: checks.filter((c) => c.pass).length / checks.length,
    checks,
    detail: {
      loudnessDb: result.loudnessDb,
      tuningCents: result.tuningCents,
      attackDelayMs: result.attackDelayMs,
      attackPrerollMs: result.attackPrerollMs,
      addedRiseMs,
      velocityRanges: ranges,
      brightness,
      brightTrend,
      timbreSteps,
      velocityCurves: result.velocity.map((v) => ({
        key: v.key,
        db: v.loudnessDb.map((d) => Math.round(d * 10) / 10),
        centroid: v.centroidHz.map((c) => Math.round(c)),
      })),
      sixSecond,
      decay,
      steals: result.steals,
      releaseClickDb: result.releaseClickDb,
      stealClickDb: result.stealClickDb,
      loopSeams: result.loopSeamClickDb.reduce<Record<number, number>>((acc, s) => ({ ...acc, [s.key]: Math.max(acc[s.key] ?? -99, Math.round(s.db * 10) / 10) }), {}),
      sustainEnvelopes: result.sustain.map((s) => ({ key: s.key, db: s.envelopeDb.filter((_, i) => i % 10 === 0).map((d) => Math.round(d * 10) / 10) })),
    },
  };
  mkdirSync(resolve("docs/evidence"), { recursive: true });
  writeFileSync(resolve("docs/evidence/audio-quality.json"), JSON.stringify(report, null, 2) + "\n");
  for (const c of checks) {
    console.log(`${c.pass ? "PASS" : "FAIL"} ${c.id} ${c.label}: ${Number.isFinite(c.value) ? c.value.toFixed(2) : c.value} (${c.limit})`);
  }
  console.log(`audio score ${(report.score * 100).toFixed(1)}%`);
  for (const c of checks) expect.soft(c.pass, `${c.id} ${c.label} = ${c.value} (${c.limit})`).toBe(true);
});
