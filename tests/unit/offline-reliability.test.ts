import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256Bytes, sha256Hex } from "../../src/engine/decode";
import { CONTENT_CACHE, packAvailable, pruneStalePackSamples } from "../../src/offline/packs";

afterEach(() => vi.unstubAllGlobals());

describe("pack verification without crypto.subtle (plain-HTTP iPad origin)", () => {
  it("matches node's SHA-256 across block boundaries", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 70_000]) {
      const data = new Uint8Array(n).map((_, i) => (i * 31 + n) & 255);
      const ours = Buffer.from(sha256Bytes(data)).toString("hex");
      expect(ours).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });

  it("falls back to the JavaScript digest when the page is not a secure context", async () => {
    const data = new TextEncoder().encode("piano61");
    const expected = createHash("sha256").update(data).digest("hex");
    expect(await sha256Hex(data.buffer.slice(0))).toBe(expected);
    vi.stubGlobal("crypto", {});
    expect(await sha256Hex(data.buffer.slice(0))).toBe(expected);
  });
});

describe("pack cache housekeeping", () => {
  it("removes only samples the current manifest no longer lists", async () => {
    const entries = [
      "http://localhost/packs/practice-grand/samples/old1.wav",
      "http://localhost/packs/practice-grand/samples/live.wav",
      "http://localhost/packs/practice-grand/manifest.json",
      "http://localhost/packs/other/samples/old1.wav",
    ].map((url) => ({ url }));
    const deleted: string[] = [];
    const storage = {
      open: async (name: string) => {
        expect(name).toBe(CONTENT_CACHE);
        return {
          keys: async () => entries,
          delete: async (req: { url: string }) => { deleted.push(req.url); return true; },
        };
      },
    } as unknown as CacheStorage;
    expect(await pruneStalePackSamples(storage, "/packs/practice-grand", ["live.wav"])).toBe(1);
    expect(deleted).toEqual(["http://localhost/packs/practice-grand/samples/old1.wav"]);
    expect(await pruneStalePackSamples(undefined, "/packs/practice-grand", [])).toBe(0);
  });

  it("reports optional packs that are not served", async () => {
    expect(await packAvailable("/packs/dev-grand", (async () => new Response(null, { status: 404 })) as typeof fetch)).toBe(false);
    expect(await packAvailable("/packs/dev-grand/", (async () => new Response(null, { status: 200 })) as typeof fetch)).toBe(true);
    expect(await packAvailable("/packs/x", (async () => { throw new TypeError("offline"); }) as typeof fetch)).toBe(false);
  });
});
