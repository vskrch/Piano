#!/usr/bin/env node
// check-pwa.mjs — verifies the built app is installable and its shell survives a project Pages base path.
// Usage: PAGES_BASE=/Piano/ npm run build && PAGES_BASE=/Piano/ npm run check:pwa
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve("dist");
const rawBase = process.env.PAGES_BASE?.trim();
const base = !rawBase || rawBase === "/" ? "/" : `/${rawBase.replace(/^\/+|\/+$/g, "")}/`;
const failures = [];
const fail = (message) => failures.push(message);
const read = (file) => readFileSync(resolve(dist, file), "utf8");
const exists = (file) => existsSync(resolve(dist, file));

const required = ["index.html", "manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "icon-512-maskable.png"];
for (const file of required) if (!exists(file)) fail(`missing dist/${file}`);

if (!failures.length) {
  const html = read("index.html");
  const manifest = JSON.parse(read("manifest.webmanifest"));
  const sw = read("sw.js");

  for (const marker of ['rel="manifest"', 'name="theme-color"', 'name="apple-mobile-web-app-capable"', 'rel="apple-touch-icon"']) {
    if (!html.includes(marker)) fail(`index.html is missing ${marker}`);
  }

  // Every local absolute URL in the built page must live under the configured deployment base.
  for (const match of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
    const url = match[1];
    if (!url || /^(?:https?:|data:|blob:|mailto:|#)/.test(url)) continue;
    if (url.startsWith("/") && !url.startsWith(base)) fail(`index.html references ${url}, outside ${base}`);
    if (url.startsWith(base) && !url.includes("?")) {
      const file = url.slice(base.length);
      if (file && !exists(file)) fail(`index.html references missing dist/${file}`);
    }
  }

  if (manifest.name !== "Piano61 — offline piano, lessons and song lab") fail("manifest name drifted");
  if (manifest.short_name !== "Piano61") fail("manifest short_name drifted");
  for (const key of ["id", "start_url", "scope"]) {
    if (typeof manifest[key] !== "string" || manifest[key].startsWith("/")) fail(`manifest ${key} must be relative`);
  }
  if (manifest.display !== "standalone") fail("manifest display must be standalone");
  if (!manifest.icons?.some((icon) => icon.sizes === "192x192" && icon.type === "image/png")) fail("manifest needs a 192px PNG icon");
  if (!manifest.icons?.some((icon) => icon.sizes === "512x512" && icon.type === "image/png" && icon.purpose?.includes("maskable"))) {
    fail("manifest needs a 512px maskable PNG icon");
  }
  for (const icon of manifest.icons ?? []) {
    if (typeof icon.src !== "string" || icon.src.startsWith("/") || !exists(icon.src)) fail(`manifest icon missing: ${icon.src}`);
  }

  for (const [file, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["icon-512-maskable.png", 512]]) {
    const png = readFileSync(resolve(dist, file));
    if (png.toString("ascii", 1, 4) !== "PNG") {
      fail(`${file} is not a PNG`);
      continue;
    }
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== size || height !== size) fail(`${file} is ${width}x${height}, expected ${size}x${size}`);
  }

  const shellMatch = /const SHELL_PATHS = \[(.*?)\];/s.exec(sw);
  if (!shellMatch) fail("sw.js has no SHELL_PATHS array");
  else {
    const entries = shellMatch[1]
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => JSON.parse(entry));
    if (entries.length < 6) fail("sw.js shell has no build assets");
    for (const entry of entries) {
      if (typeof entry !== "string" || entry.startsWith("/")) {
        fail(`sw.js shell entry must be relative: ${entry}`);
        continue;
      }
      const file = entry === "" ? "index.html" : entry;
      if (!exists(file)) fail(`sw.js shell lists missing dist/${file}`);
    }
  }
  if (shellMatch) {
    // An open or installed version must keep its own AI code after a deploy removes the hashed files.
    const listed = shellMatch[1].split(",").map((entry) => entry.trim()).filter(Boolean);
    if (!listed.some((entry) => /^"assets\/modelTranscription-[^"]*\.js"$/.test(entry))) fail("sw.js shell must precache the modelTranscription chunk");
    if (!listed.some((entry) => /\.wasm"$/.test(entry))) fail("sw.js shell must precache the tfjs .wasm files");
    // The opt-in Studio pack (Demucs and CREPE full models, ONNX Runtime Web) is downloaded only by people who turn it on.
    for (const entry of listed.map((raw) => JSON.parse(raw))) {
      if (/onnx|(^|\/)ort[.-]|(^|\/)models\/|demucs|crepe/i.test(entry)) fail(`sw.js shell must not precache the opt-in Studio pack: ${entry}`);
    }
    const ortVersion = JSON.parse(readFileSync(resolve("node_modules/onnxruntime-web/package.json"), "utf8")).version;
    for (const file of ["ort.min.mjs", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm", "manifest.json", "LICENSE"]) {
      if (!exists(`models/demucs-vocals-1/runtime-${ortVersion}/${file}`)) fail(`dist is missing the Studio runtime file ${file}`);
    }
    for (const file of ["models/demucs-vocals-1/manifest.json", "models/crepe-full-1/manifest.json", "models/crepe-full-1/model.onnx"]) {
      if (!exists(file)) fail(`dist is missing the Studio pack file ${file}`);
    }
    // The lazy chunks of Play on my piano and Song Lab must work offline on a first visit, too.
    for (const chunk of ["listenController", "songAnalysis", "cloudSettings", "cloudTranscribe", "arrange"]) {
      if (!listed.some((entry) => new RegExp(`^"assets/${chunk}-[^"]*\\.js"$`).test(entry))) fail(`sw.js shell must precache the ${chunk} chunk`);
    }
  }
  if (!sw.includes('cache: "no-cache"')) fail('sw.js navigations must revalidate with cache: "no-cache"');
  if (!sw.includes("self.registration.scope")) fail("sw.js must resolve URLs against its registration scope");
  if (!sw.includes("const BASE = SCOPE.pathname;")) fail("sw.js must derive BASE from the registration scope");
  if (!sw.includes("SHELL_PATHS.map(shellUrl)")) fail("sw.js must map shell paths through shellUrl");
  for (const absolute of ['"/assets/', '"/packs/', '"/models/', '"/manifest.webmanifest"']) {
    if (sw.includes(absolute)) fail(`sw.js contains root-absolute ${absolute}`);
  }
  if (!sw.includes("const CONTENT = \"piano61-content-v1\";")) fail("sw.js content cache name drifted from src/offline/packs.ts");

  const shellBytes = statSync(resolve(dist, "sw.js")).size;
  console.log(`pwa-check: base=${base} shell=${shellBytes}B icons=192/512 manifest=ok offline-shell=ok`);
}

if (failures.length) {
  for (const message of failures) console.error(`pwa-check [FAIL]: ${message}`);
  process.exit(1);
}
