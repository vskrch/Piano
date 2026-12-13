#!/usr/bin/env node
// coverage-gate.mjs — checks project coverage ratchet + changed-line coverage from existing lcov/summary.
// Usage: node scripts/coverage-gate.mjs [--min-project 44.5] [--min-changed 80] [--warn]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const argVal = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > -1 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback;
};
const warnOnly = process.argv.includes("--warn");
const minProject = argVal("--min-project", 44.4);
const minChanged = argVal("--min-changed", 80);

const summaryPath = resolve("coverage/coverage-summary.json");
const lcovPath = resolve("coverage/lcov.info");
if (!existsSync(summaryPath) || !existsSync(lcovPath)) {
  console.error("coverage-gate: missing coverage/coverage-summary.json or coverage/lcov.info (run vitest --coverage first)");
  process.exit(2);
}

const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
const projectPct = Number(summary?.total?.lines?.pct ?? 0);

// Parse lcov.info into Map<relPath, Map<lineNo, hitCount>>
const lcov = readFileSync(lcovPath, "utf8");
const cwd = process.cwd();
const fileHits = new Map();
let currentFile = null;
for (const line of lcov.split("\n")) {
  if (line.startsWith("SF:")) {
    let p = line.slice(3).trim();
    if (p.startsWith(cwd + "/")) p = p.slice(cwd.length + 1);
    currentFile = p;
    if (!fileHits.has(currentFile)) fileHits.set(currentFile, new Map());
  } else if (line.startsWith("DA:") && currentFile) {
    const [ln, hits] = line.slice(3).split(",").map(Number);
    if (Number.isFinite(ln) && Number.isFinite(hits)) {
      fileHits.get(currentFile).set(ln, hits);
    }
  } else if (line === "end_of_record") {
    currentFile = null;
  }
}

// Gather changed lines in src/**/*.ts (excluding browser-only UI .tsx files tested via Playwright)
const git = (args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
};
const inCI = process.env.CI === "true" || process.env.CI === "1";
// In CI measure the pull request against its base. Locally also measure the working tree:
// otherwise uncommitted fixes are invisible and the gate reports 100% for an empty diff.
const candidates = [];
if (process.env.GITHUB_BASE_REF) candidates.push(`origin/${process.env.GITHUB_BASE_REF}`);
candidates.push("origin/main", "origin/dev", "main", "dev");
let base = null;
for (const cand of candidates) {
  if (git(["rev-parse", "--verify", "--quiet", cand]) !== null) {
    base = cand;
    break;
  }
}
if (!base && inCI) {
  console.error("coverage-gate: cannot resolve the pull request base branch in CI");
  process.exit(2);
}
const mergeBase = base ? git(["merge-base", base, "HEAD"])?.trim() ?? null : null;
if (base && !mergeBase) {
  console.error(`coverage-gate: cannot resolve merge-base for ${base}`);
  process.exit(2);
}

const changedLines = new Map();
const addDiff = (diffText) => {
  let curDiffFile = "";
  let newLine = 0;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ b/")) curDiffFile = line.slice(6).trim();
    else if (line.startsWith("@@")) {
      const m = /\+(\d+)/.exec(line);
      if (m) newLine = Number(m[1]);
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      if (curDiffFile.endsWith(".ts") && !curDiffFile.endsWith(".d.ts")) {
        if (!changedLines.has(curDiffFile)) changedLines.set(curDiffFile, new Set());
        changedLines.get(curDiffFile).add(newLine);
      }
      newLine += 1;
    }
  }
};
if (mergeBase) addDiff(git(["diff", "--unified=0", mergeBase, "--", "src"]) ?? "");
addDiff(git(["diff", "--unified=0", "--", "src"]) ?? "");
// A new module has no diff entry until it is added; count its lines so an untested file cannot
// disappear from the gate.
for (const f of (git(["ls-files", "--others", "--exclude-standard", "--", "src"]) ?? "").split("\n")) {
  if (!f.endsWith(".ts") || f.endsWith(".d.ts")) continue;
  let text = "";
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  const lines = new Set();
  text.split("\n").forEach((line, i) => {
    if (line.trim()) lines.add(i + 1);
  });
  if (lines.size) changedLines.set(f, lines);
}

// A worker entrypoint cannot be imported by the Node unit run. Every other changed line in a
// file absent from lcov counts as uncovered; silently skipping it would make a new untested
// module pass the gate at 100%.
const NON_UNIT_ENTRYPOINT = /(?:^|\/)[^/]+\.worker\.ts$/;
let trackedChanged = 0;
let coveredChanged = 0;
for (const [f, lineSet] of changedLines) {
  const hits = fileHits.get(f);
  if (!hits) {
    if (NON_UNIT_ENTRYPOINT.test(f)) continue;
    trackedChanged += lineSet.size;
    continue;
  }
  for (const ln of lineSet) {
    if (hits.has(ln)) {
      trackedChanged += 1;
      if (hits.get(ln) > 0) coveredChanged += 1;
    }
  }
}

const changedPct = trackedChanged > 0 ? (coveredChanged / trackedChanged) * 100 : 100;
const projectOk = projectPct >= minProject;
const changedOk = changedPct >= minChanged;

console.log(
  `coverage-gate: project=${projectPct.toFixed(2)}% (min ${minProject}%), changed-ts=${changedPct.toFixed(1)}% (${coveredChanged}/${trackedChanged} executable lines, min ${minChanged}%)`,
);

if (!projectOk || !changedOk) {
  const msg = !projectOk
    ? `project coverage ${projectPct.toFixed(2)}% dropped below ratchet ${minProject}%`
    : `changed-line coverage ${changedPct.toFixed(1)}% below ${minChanged}%`;
  if (warnOnly) {
    console.warn(`coverage-gate [WARN]: ${msg}`);
    process.exit(0);
  }
  console.error(`coverage-gate [FAIL]: ${msg}`);
  process.exit(1);
}
process.exit(0);
