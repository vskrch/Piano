import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { downloadYouTubeAudio, YouTubeAudioError } from "./src/learn/youtubeSource";
import { YOUTUBE_AUDIO_PATH } from "./src/learn/youtubeAudio";
import { isYouTubeId } from "./src/learn/youtube";

/** GitHub project Pages live under /<repo>/. Set PAGES_BASE for that build; local builds stay at /. */
const rawBase = process.env.PAGES_BASE?.trim();
const base = !rawBase || rawBase === "/" ? "/" : `/${rawBase.replace(/^\/+|\/+$/g, "")}/`;
const siteUrl = (() => {
  const configured = process.env.SITE_URL?.trim();
  if (configured) return configured.endsWith("/") ? configured : `${configured}/`;
  return base === "/Piano/" ? "https://vskrch.github.io/Piano/" : "";
})();

/**
 * ONNX Runtime Web for the Studio separation pack. It stays out of the app bundle and the offline-shell precache
 * (only people who turn the pack on download it) and out of git: the files are served from node_modules in dev and
 * copied into dist/models/demucs-vocals-1/runtime-<version>/ after the build, with a manifest of their SHA-256 that the
 * loader checks like the model parts. The service worker's rule for models/ caches them on first use.
 */
const ortDist = "node_modules/onnxruntime-web/dist";
const ortVersion = (JSON.parse(readFileSync("node_modules/onnxruntime-web/package.json", "utf8")) as { version: string }).version;
const STUDIO_RUNTIME_DIR = `models/demucs-vocals-1/runtime-${ortVersion}`;
const STUDIO_RUNTIME_FILES: Record<string, string> = {
  "ort.min.mjs": "text/javascript",
  "ort-wasm-simd-threaded.jsep.mjs": "text/javascript",
  "ort-wasm-simd-threaded.jsep.wasm": "application/wasm",
};
/**
 * Local Song Lab helper: resolves and downloads the audio for a strict YouTube video id on this
 * machine and answers it from the app's own origin, so the browser can decode it and run the
 * on-device models. Same-origin keeps the preview CSP (`connect-src 'self'`) intact. It runs in
 * `npm run dev`, `npm run preview` and `npm run ipad`; a static host has no helper.
 */
type Next = (error?: unknown) => void;

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

const youtubeAudioMiddleware = (): ((req: IncomingMessage, res: ServerResponse, next: Next) => void) => (req, res, next) => {
  const rawUrl = req.url ?? "";
  if (!rawUrl.startsWith(YOUTUBE_AUDIO_PATH)) return next();
  let url: URL;
  try {
    url = new URL(rawUrl, "http://127.0.0.1");
  } catch {
    return next();
  }
  if (url.pathname !== YOUTUBE_AUDIO_PATH) return next();
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  if (url.searchParams.has("probe")) {
    sendJson(res, 200, { ok: true });
    return;
  }
  const videoId = url.searchParams.get("v") ?? "";
  if (!isYouTubeId(videoId)) {
    sendJson(res, 400, { error: "Enter a valid YouTube link." });
    return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort(new YouTubeAudioError("The YouTube request was cancelled.", 499));
  req.on("aborted", abort);
  res.on("close", () => {
    if (!res.writableEnded) abort();
  });
  void (async () => {
    try {
      const audio = await downloadYouTubeAudio(videoId, controller.signal);
      if (res.writableEnded) return;
      res.statusCode = 200;
      res.setHeader("content-type", audio.mime);
      res.setHeader("content-length", String(audio.bytes.byteLength));
      res.setHeader("cache-control", "no-store");
      res.setHeader("x-content-type-options", "nosniff");
      res.end(Buffer.from(audio.bytes));
    } catch (error) {
      if (res.writableEnded) return;
      if (controller.signal.aborted) {
        res.statusCode = 499;
        res.end();
        return;
      }
      const message = error instanceof Error && error.message ? error.message : "Could not get the YouTube audio.";
      sendJson(res, error instanceof YouTubeAudioError ? error.status : 502, { error: message });
    }
  })();
};

function youtubeAudioHelper(): Plugin {
  return {
    name: "piano61-youtube-audio",
    configureServer(server) {
      server.middlewares.use(youtubeAudioMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(youtubeAudioMiddleware());
    },
  };
}

let runtimeManifest: string | undefined;
const studioRuntimeManifest = () =>
  (runtimeManifest ??= JSON.stringify({
    version: ortVersion,
    files: Object.keys(STUDIO_RUNTIME_FILES).map((name) => {
      const bytes = readFileSync(join(ortDist, name));
      return { name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    }),
  }));

export default defineConfig({
  base,
  plugins: [
    react(),
    youtubeAudioHelper(),
    {
      name: "piano61-studio-runtime",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0]!;
          const name = url.slice(url.lastIndexOf("/") + 1);
          if (!url.includes(`/${STUDIO_RUNTIME_DIR}/`)) return next();
          if (name === "manifest.json") {
            res.setHeader("Content-Type", "application/json");
            return void res.end(studioRuntimeManifest());
          }
          if (!Object.hasOwn(STUDIO_RUNTIME_FILES, name)) return next();
          res.setHeader("Content-Type", STUDIO_RUNTIME_FILES[name]!);
          res.end(readFileSync(join(ortDist, name)));
        });
      },
      writeBundle(options) {
        const target = join(options.dir ?? "dist", STUDIO_RUNTIME_DIR);
        mkdirSync(target, { recursive: true });
        for (const name of Object.keys(STUDIO_RUNTIME_FILES)) copyFileSync(join(ortDist, name), join(target, name));
        writeFileSync(join(target, "manifest.json"), studioRuntimeManifest());
      },
    },
    {
      name: "piano61-site-url",
      transformIndexHtml(html) {
        if (siteUrl) return html.replaceAll("%SITE_URL%", siteUrl);
        // A local or custom root deployment has no public origin to advertise.
        return html
          .replace(/\n\s*<meta property="og:(?:url|image)"[^>]*>/g, "")
          .replace(/\n\s*<link rel="canonical"[^>]*>/g, "");
      },
    },
    {
      name: "piano61-offline-shell",
      apply: "build",
      enforce: "post",
      generateBundle(_options, bundle) {
        const assets = Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name)).sort();
        // The AI chunk and its tfjs .wasm files are precached too: an open or installed version must keep its own
        // AI code after a deploy removes those hashed files from the server, or it falls back to basic detection.
        const wasm = Object.keys(bundle).filter((name) => name.endsWith(".wasm")).sort();
        const files = [...assets, ...wasm];
        // Include the shell inputs, not just hashed JS/CSS: a manifest, icon, or HTML-only change must
        // rotate the cache name or installed clients keep the old shell indefinitely.
        const hash = createHash("sha256").update(files.join("\n"));
        const html = bundle["index.html"];
        if (html?.type === "asset") hash.update(String(html.source));
        for (const file of ["public/manifest.webmanifest", "public/icon-192.png", "public/icon-512.png", "public/icon-512-maskable.png", "public/sw.js"]) {
          hash.update(readFileSync(file));
        }
        const revision = hash.digest("hex").slice(0, 12);
        const template = readFileSync("public/sw.js", "utf8");
        // Relative names let the worker resolve the shell against its registration scope, which is
        // / on localhost and /<repo>/ on GitHub project Pages.
        const source = template
          .replace("piano61-shell-dev", `piano61-shell-${revision}`)
          .replace("/* build assets */", files.map((name) => `, ${JSON.stringify(name)}`).join(""));
        this.emitFile({ type: "asset", fileName: "sw.js", source });
      },
    },
  ],
  worker: { format: "es" },
  server: { host: "127.0.0.1", port: 5173 },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    headers: {
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self'; connect-src 'self'; font-src 'self'; frame-src https://www.youtube-nocookie.com",
      "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
    },
  },
  build: {
    sourcemap: true,
    assetsInlineLimit: 0,
  },
});
