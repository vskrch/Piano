import { describe, expect, it, vi } from "vitest";
import { clampFloat, clampInt } from "../../src/input/sanitize";
import { loadPack, PackLoadError } from "../../src/packs/loader";
import { encodeWav } from "../../src/engine/wav";
import { sha256Hex } from "../../src/engine/decode";
import { isTypingTarget } from "../../src/input/keyboard";

describe("Reliability & input sanitization", () => {
  it("clampInt and clampFloat reject NaN/Infinity and clamp bounds cleanly", () => {
    expect(clampInt(Number.NaN, -12, 12, 0)).toBe(0);
    expect(clampInt(Number.POSITIVE_INFINITY, 36, 96, 54)).toBe(54);
    expect(clampInt(15.6, -12, 12, 0)).toBe(12);
    expect(clampInt(-20, -12, 12, 0)).toBe(-12);
    expect(clampInt(4.6, 0, 10, 0)).toBe(5);

    expect(clampFloat(Number.NaN, 427, 453, 440)).toBe(440);
    expect(clampFloat(500, 427, 453, 440)).toBe(453);
    expect(clampFloat(400, 427, 453, 440)).toBe(427);
    expect(clampFloat(442.4, 427, 453, 440)).toBe(442.4);
  });

  it("isTypingTarget safely guards non-elements without throwing", () => {
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget({} as EventTarget)).toBe(false);
  });

  it("loadPack retries a transient asset fetch failure once and verifies hash + WAV metadata", async () => {
    const left = new Float32Array(256);
    const right = new Float32Array(256);
    const wav = encodeWav(left, right, 44100);
    const digest = await sha256Hex(wav);
    const manifest = {
      pack_id: "test-pack",
      version: "1.0.0",
      provider: "test",
      grant: "test",
      development_only: true,
      label: "Development sound • test",
      key_range: [36, 96],
      assets: {
        "a.wav": { sha256: digest, bytes: wav.byteLength, channels: 2, sample_rate: 44100, frames: 256 },
      },
      zones: [
        {
          id: "z1",
          asset: "a.wav",
          lokey: 36,
          hikey: 96,
          lovel: 1,
          hivel: 127,
          root: 60,
          cents: 0,
          gain_db: 0,
          amp_veltrack: 100,
          release_sec: 0.1,
          rt_decay: 0,
          pitch_keytrack: 100,
          trigger: "attack",
          loop_start: null,
          loop_end: null,
          offset: 0,
        },
      ],
    };

    let sampleCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith("/manifest.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      sampleCalls += 1;
      if (sampleCalls === 1) throw new Error("transient network blip");
      return new Response(wav.slice(0), { status: 200 });
    }) as typeof fetch;

    try {
      const loaded = await loadPack("/packs/test-pack");
      expect(sampleCalls).toBe(2);
      expect(loaded.samples.has("a.wav")).toBe(true);
      expect(loaded.bytesResident).toBe(256 * 2 * 4);

      const ctrl = new AbortController();
      ctrl.abort();
      await expect(loadPack("/packs/test-pack", ctrl.signal)).rejects.toThrow(PackLoadError);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("can defer release tails until after the attack layer is ready", async () => {
    const wav = encodeWav(new Float32Array(64), new Float32Array(64), 44100);
    const digest = await sha256Hex(wav);
    const zone = (asset: string, trigger: "attack" | "release") => ({
      id: `${trigger}-${asset}`,
      asset,
      lokey: 36,
      hikey: 96,
      lovel: 1,
      hivel: 127,
      root: 60,
      cents: 0,
      gain_db: 0,
      amp_veltrack: 100,
      release_sec: 0.1,
      rt_decay: 0,
      pitch_keytrack: 100,
      trigger,
      loop_start: null,
      loop_end: null,
      offset: 0,
    });
    const manifest = {
      pack_id: "deferred-pack",
      version: "1",
      provider: "test",
      grant: "test",
      development_only: true,
      label: "Deferred",
      key_range: [36, 96],
      assets: {
        "attack.wav": { sha256: digest, bytes: wav.byteLength, channels: 2, sample_rate: 44100, frames: 64 },
        "release.wav": { sha256: digest, bytes: wav.byteLength, channels: 2, sample_rate: 44100, frames: 64 },
      },
      zones: [zone("attack.wav", "attack"), zone("release.wav", "release")],
    };
    const fetched: string[] = [];
    let failRelease = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const value = String(url);
      if (value.endsWith("/manifest.json")) return new Response(JSON.stringify(manifest), { status: 200 });
      fetched.push(value);
      if (failRelease && value.endsWith("release.wav")) return new Response("", { status: 500 });
      return new Response(wav.slice(0), { status: 200 });
    }) as typeof fetch;
    try {
      const pack = await loadPack("/packs/deferred", undefined, undefined, { deferRelease: true });
      expect([...pack.samples.keys()]).toEqual(["attack.wav"]);
      expect(fetched.some((url) => url.endsWith("release.wav"))).toBe(false);
      expect(pack.loadDeferred).toBeTypeOf("function");
      // A failed deferred load must be retryable; a memoized rejection would leave the piano
      // without damper noise for the rest of the session.
      failRelease = true;
      await expect(pack.loadDeferred!()).rejects.toBeTruthy();
      failRelease = false;
      const release = await pack.loadDeferred!();
      expect([...release.keys()]).toEqual(["release.wav"]);
      expect(fetched.some((url) => url.endsWith("release.wav"))).toBe(true);
      const again = await pack.loadDeferred!();
      expect(again).toBe(release);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
