import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** GitHub project Pages live under /<repo>/. Set PAGES_BASE for that build; local builds stay at /. */
const rawBase = process.env.PAGES_BASE?.trim();
const base = !rawBase || rawBase === "/" ? "/" : `/${rawBase.replace(/^\/+|\/+$/g, "")}/`;

export default defineConfig({
  base,
  plugins: [
    react(),
    {
      name: "piano61-offline-shell",
      apply: "build",
      enforce: "post",
      generateBundle(_options, bundle) {
        const assets = Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name)).sort();
        const files = assets.filter((name) => !name.includes("modelTranscription"));
        const revision = createHash("sha256").update(assets.join("\n")).digest("hex").slice(0, 12);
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
      "Permissions-Policy": "microphone=(), camera=(), geolocation=()",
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
