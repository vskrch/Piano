import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CREPE_FULL_PATH, fetchPack, fetchStudioPack, loadStudioRuntime, RUNTIME_FILES, RUNTIME_PATH, RUNTIME_VERSION, STUDIO_PATH, StudioIntegrityError,
  type OrtWebLike, type StudioHost,
} from "../../src/learn/studioPack";
import { StudioNeedsWebGpu, STUDIO_SEGMENT } from "../../src/learn/studioSeparate";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const bytesOf = (length: number, mul: number) => Uint8Array.from({ length }, (_, i) => (i * mul) % 251);
const part0 = bytesOf(300, 1);
const part1 = bytesOf(120, 7);
const whole = new Uint8Array([...part0, ...part1]);
const manifestOf = (overrides: Record<string, unknown> = {}) => ({
  segmentSamples: STUDIO_SEGMENT, bytes: whole.length, sha256: sha(whole),
  parts: [{ name: "model.onnx.part0", bytes: part0.length, sha256: sha(part0) }, { name: "model.onnx.part1", bytes: part1.length, sha256: sha(part1) }],
  ...overrides,
});
const URLS = { manifest: `${STUDIO_PATH}/manifest.json`, part0: `${STUDIO_PATH}/model.onnx.part0`, part1: `${STUDIO_PATH}/model.onnx.part1` };

interface Served { body: BodyInit | null; status?: number }
/** A host whose server and Cache Storage are fakes. `serve(url, nth, reload)` answers each request. */
function fakeHost(serve: (url: string, nth: number, reload: boolean) => Served, extra: Partial<StudioHost> = {}) {
  const requests: { url: string; reload: boolean }[] = [];
  const counts = new Map<string, number>();
  const deleted: { cache: string; url: string }[] = [];
  const host: Partial<StudioHost> = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const reload = init?.cache === "reload";
      requests.push({ url, reload });
      const nth = (counts.get(url) ?? 0) + 1;
      counts.set(url, nth);
      const { body, status = 200 } = serve(url, nth, reload);
      return new Response(body, { status });
    },
    caches: {
      keys: async () => ["piano61-content-v1", "other"],
      open: async (name: string) => ({ delete: async (url: string) => { deleted.push({ cache: name, url }); return true; } }) as unknown as Cache,
    },
    subtle: crypto.subtle,
    ...extra,
  };
  return { host: host as StudioHost, requests, deleted };
}

const good = (url: string): Served => {
  if (url === URLS.manifest) return { body: JSON.stringify(manifestOf()) };
  if (url === URLS.part0) return { body: part0 as BodyInit };
  if (url === URLS.part1) return { body: part1 as BodyInit };
  return { body: null, status: 404 };
};
const flip = (bytes: Uint8Array) => Uint8Array.from(bytes, (b, i) => (i === 5 ? b ^ 1 : b));

describe("fetching the Studio pack", () => {
  it("returns the model reassembled from its parts, with progress", async () => {
    const { host, deleted } = fakeHost(good);
    const progress: number[] = [];
    const model = await fetchStudioPack(host, STUDIO_PATH, (f) => progress.push(f));
    expect(model).toEqual(whole);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((f, i) => i === 0 || f >= progress[i - 1]!)).toBe(true);
    expect(deleted).toEqual([]);
  });

  it("deletes a tampered part from every cache, fetches it again past the HTTP cache and uses the good copy", async () => {
    const { host, requests, deleted } = fakeHost((url, nth) => (url === URLS.part1 && nth === 1 ? { body: flip(part1) as BodyInit } : good(url)));
    expect(await fetchStudioPack(host, STUDIO_PATH, () => undefined)).toEqual(whole);
    expect(requests.filter((r) => r.url === URLS.part1)).toEqual([{ url: URLS.part1, reload: false }, { url: URLS.part1, reload: true }]);
    expect(deleted).toEqual([{ cache: "piano61-content-v1", url: URLS.part1 }, { cache: "other", url: URLS.part1 }]);
  });

  it("stops with a reason, and deletes the whole pack from every cache, when the part is still wrong after one refetch", async () => {
    const { host, requests, deleted } = fakeHost((url) => (url === URLS.part0 ? { body: flip(part0) as BodyInit } : good(url)));
    const error = await fetchStudioPack(host, STUDIO_PATH, () => undefined).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StudioIntegrityError);
    expect((error as Error).message).toBe("model.onnx.part0 failed its integrity check");
    expect(requests.filter((r) => r.url === URLS.part0)).toHaveLength(2);
    expect(requests.some((r) => r.url === URLS.part1)).toBe(false);
    for (const cache of ["piano61-content-v1", "other"]) {
      expect(deleted.filter((d) => d.cache === cache && d.url === URLS.manifest)).toHaveLength(1);
      expect(deleted.filter((d) => d.cache === cache && d.url === URLS.part1)).toHaveLength(1);
      expect(deleted.filter((d) => d.cache === cache && d.url === URLS.part0)).toHaveLength(2); // after the first copy, then with the rest
    }
  });

  it("treats a truncated or oversized part as corrupt, and stops reading an oversized one", async () => {
    for (const bad of [part0.subarray(0, 100), new Uint8Array([...part0, 1])]) {
      const { host, deleted } = fakeHost((url) => (url === URLS.part0 ? { body: bad as BodyInit } : good(url)));
      await expect(fetchStudioPack(host, STUDIO_PATH, () => undefined)).rejects.toThrow(/part0 is (incomplete|larger than expected)/);
      expect(deleted.length).toBeGreaterThan(0);
    }
    const cancel = vi.fn(async () => undefined);
    const endless = fakeHost((url) => (url === URLS.part0 ? { body: null } : good(url)));
    const real = endless.host.fetch;
    endless.host.fetch = async (input, init) =>
      String(input) === URLS.part0
        ? ({ ok: true, body: { getReader: () => { const chunks = [part0.subarray(0, 200), part0.subarray(200), new Uint8Array(10)]; return ({ read: async () => (chunks.length ? { done: false, value: chunks.shift()! } : { done: true }), cancel }); } } } as unknown as Response)
        : real(input, init);
    await expect(fetchStudioPack(endless.host, STUDIO_PATH, () => undefined)).rejects.toThrow("larger than expected");
    expect(cancel).toHaveBeenCalled();
  });

  it("deletes the whole pack when the parts are right but do not add up to the manifest's total", async () => {
    const { host, deleted } = fakeHost((url) => (url === URLS.manifest ? { body: JSON.stringify(manifestOf({ sha256: "0".repeat(64) })) } : good(url)));
    await expect(fetchStudioPack(host, STUDIO_PATH, () => undefined)).rejects.toThrow("the pack failed its integrity check");
    expect([...new Set(deleted.map((d) => d.url))].sort()).toEqual(Object.values(URLS).sort());
  });

  it("reports a missing pack without touching the caches", async () => {
    const { host, deleted } = fakeHost(() => ({ body: null, status: 404 }));
    await expect(fetchStudioPack(host, STUDIO_PATH, () => undefined)).rejects.toThrow("manifest.json unavailable (404)");
    const partMissing = fakeHost((url) => (url === URLS.part0 ? { body: null, status: 404 } : good(url)));
    await expect(fetchStudioPack(partMissing.host, STUDIO_PATH, () => undefined)).rejects.toThrow("model.onnx.part0 unavailable (404)");
    expect(deleted).toEqual([]);
    expect(partMissing.deleted).toEqual([]);
  });

  it("refetches an invalid manifest once, then gives up", async () => {
    const fixed = fakeHost((url, nth) => (url === URLS.manifest && nth === 1 ? { body: "{ not json" } : good(url)));
    expect(await fetchStudioPack(fixed.host, STUDIO_PATH, () => undefined)).toEqual(whole);
    expect(fixed.requests.filter((r) => r.url === URLS.manifest).map((r) => r.reload)).toEqual([false, true]);
    for (const bad of [manifestOf({ segmentSamples: 1 }), manifestOf({ bytes: 5 }), manifestOf({ parts: [] }), manifestOf({ parts: [{ name: "../x", bytes: 420, sha256: "a" }] })]) {
      const { host, deleted } = fakeHost((url) => (url === URLS.manifest ? { body: JSON.stringify(bad) } : good(url)));
      await expect(fetchStudioPack(host, STUDIO_PATH, () => undefined)).rejects.toThrow("manifest is not valid");
      expect(deleted.some((d) => d.url === URLS.manifest)).toBe(true);
    }
  });

  it("refuses to use a pack it cannot check", async () => {
    const { host } = fakeHost(good, { subtle: undefined });
    await expect(fetchStudioPack(host, STUDIO_PATH, () => undefined)).rejects.toThrow("secure (HTTPS)");
  });

  it("works without Cache Storage and with a body that has no stream", async () => {
    const { host } = fakeHost(good, { caches: undefined });
    expect(await fetchStudioPack(host, STUDIO_PATH, () => undefined)).toEqual(whole);
    const plain = fakeHost((url, nth) => (url === URLS.part0 && nth === 1 ? { body: flip(part0) as BodyInit } : good(url)), { caches: undefined });
    const real = plain.host.fetch;
    plain.host.fetch = async (input, init) => {
      const response = await real(input, init);
      return String(input).includes("part") ? ({ ok: true, body: null, arrayBuffer: () => response.arrayBuffer() } as unknown as Response) : response;
    };
    expect(await fetchStudioPack(plain.host, STUDIO_PATH, () => undefined)).toEqual(whole);
  });

  it("fetches a single-file pack too (CREPE full), and only for the model the caller means", async () => {
    const model = bytesOf(200, 3);
    const manifest = { frameSamples: 1024, bytes: 200, sha256: sha(model), parts: [{ name: "model.onnx", bytes: 200, sha256: sha(model) }] };
    const serve = (url: string): Served => (url === `${CREPE_FULL_PATH}/manifest.json` ? { body: JSON.stringify(manifest) } : url === `${CREPE_FULL_PATH}/model.onnx` ? { body: model as BodyInit } : { body: null, status: 404 });
    expect(await fetchPack(fakeHost(serve).host, CREPE_FULL_PATH, () => undefined, (m) => (m as { frameSamples: number }).frameSamples === 1024)).toEqual(model);
    await expect(fetchPack(fakeHost(serve).host, CREPE_FULL_PATH, () => undefined, () => false)).rejects.toThrow("manifest is not valid");
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const wasmBytes = bytesOf(500, 11);
const runtimeFile = (name: string) => (name.endsWith(".wasm") ? wasmBytes : new TextEncoder().encode(`// ${name}`));
const runtimeManifest = () => ({
  version: RUNTIME_VERSION,
  files: RUNTIME_FILES.map((name) => ({ name, bytes: runtimeFile(name).length, sha256: sha(runtimeFile(name)) })),
});
const crepeModel = bytesOf(150, 5);
const crepeManifest = { frameSamples: 1024, bytes: crepeModel.length, sha256: sha(crepeModel), parts: [{ name: "model.onnx", bytes: crepeModel.length, sha256: sha(crepeModel) }] };

/** A server with the whole Studio pack: Demucs, CREPE full and the ONNX Runtime files. */
const packServer = (overrides: Record<string, (nth: number) => Served | undefined> = {}) => (url: string, nth: number): Served => {
  const special = overrides[url]?.(nth);
  if (special) return special;
  if (url === `${RUNTIME_PATH}/manifest.json`) return { body: JSON.stringify(runtimeManifest()) };
  const file = RUNTIME_FILES.find((name) => url === `${RUNTIME_PATH}/${name}`);
  if (file) return { body: runtimeFile(file) as BodyInit };
  if (url === `${CREPE_FULL_PATH}/manifest.json`) return { body: JSON.stringify(crepeManifest) };
  if (url === `${CREPE_FULL_PATH}/model.onnx`) return { body: crepeModel as BodyInit };
  return good(url);
};

const ortStub = (): OrtWebLike => ({ env: { wasm: {}, webgpu: {} }, InferenceSession: { create: async () => ({ run: async () => ({}) }) }, Tensor: class { constructor(readonly t: string, readonly data: Float32Array) {} } as OrtWebLike["Tensor"] });
const BIG = { maxStorageBufferBindingSize: 4_294_967_292, maxBufferSize: 4_294_967_296 };
const gpuWith = (limits: Record<string, number>) => ({ requestAdapter: vi.fn(async () => ({ limits })) });

describe("loading the Studio runtime", () => {
  const load = (server: ReturnType<typeof packServer>, hostExtra: Partial<StudioHost>) => {
    const { host, requests, deleted } = fakeHost(server, { location: "https://app.test/Piano/assets/worker.js", crossOriginIsolated: false, ...hostExtra });
    const progress: number[] = [];
    return { run: () => loadStudioRuntime((f) => progress.push(f), { host }), requests, deleted, progress };
  };

  it("pins the runtime directory to the installed onnxruntime-web release", () => {
    const installed = (JSON.parse(readFileSync("node_modules/onnxruntime-web/package.json", "utf8")) as { version: string }).version;
    expect(RUNTIME_VERSION).toBe(installed);
    expect(RUNTIME_PATH).toBe(`${STUDIO_PATH}/runtime-${installed}`);
    expect(JSON.parse(readFileSync("package.json", "utf8")).dependencies["onnxruntime-web"]).toBe(installed);
  });

  it("checks the GPU first, downloads and verifies everything, and hands ONNX Runtime the adapter and the verified wasm", async () => {
    const ort = ortStub();
    const imported: string[] = [];
    const gpu = gpuWith(BIG);
    const l = load(packServer(), { importRuntime: async (url) => { imported.push(url); return ort; }, gpu });
    const runtime = await l.run();
    expect(runtime.model).toEqual(whole);
    expect(runtime.pitchModel).toEqual(crepeModel);
    expect(runtime.executionProviders).toEqual(["webgpu"]);
    expect(runtime.status).toEqual({ engine: null, notes: [] });
    expect(await gpu.requestAdapter.mock.results[0]!.value).toBe(ort.env.webgpu.adapter);
    expect(imported).toEqual([`https://app.test${RUNTIME_PATH}/ort.min.mjs`]);
    expect(ort.env.wasm).toEqual({ wasmPaths: `https://app.test${RUNTIME_PATH}/`, wasmBinary: wasmBytes, proxy: false, numThreads: 1 });
    expect(ort.env.webgpu.device).toBeUndefined(); // ORT makes its own device on the adapter
    expect(l.progress.every((f, i) => i === 0 || f >= l.progress[i - 1]!)).toBe(true);
    expect(l.progress.at(-1)).toBe(1);
    expect(l.requests[0]!.url).toBe(`${RUNTIME_PATH}/manifest.json`);
  });

  it("leaves the thread count to ONNX Runtime when the page is cross-origin isolated", async () => {
    const ort = ortStub();
    await load(packServer(), { importRuntime: async () => ort, gpu: gpuWith(BIG), crossOriginIsolated: true }).run();
    expect(ort.env.wasm.numThreads).toBeUndefined();
  });

  it.each([
    ["no WebGPU", undefined, ""],
    ["no adapter", { requestAdapter: async () => null }, "no WebGPU adapter"],
    ["an adapter that allows only 128 MiB buffers (the attention scores need 231 MB)", gpuWith({ ...BIG, maxStorageBufferBindingSize: 134_217_728 }), "this GPU allows buffers of only 128 MiB"],
    ["a buffer limit missing from the adapter", gpuWith({}), "only 0 MiB"],
    ["an adapter request that throws", { requestAdapter: async () => { throw new Error("blocked"); } }, "blocked"],
  ])("stops before downloading anything when there is %s", async (_name, gpu, reason) => {
    const l = load(packServer(), { importRuntime: async () => ortStub(), gpu });
    const error = await l.run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StudioNeedsWebGpu);
    expect((error as Error).message).toContain(reason);
    expect(l.requests).toEqual([]);
  });

  it("continues without CREPE full, with a note, when its pack is missing", async () => {
    const l = load(packServer({ [`${CREPE_FULL_PATH}/manifest.json`]: () => ({ body: null, status: 404 }) }), { importRuntime: async () => ortStub(), gpu: gpuWith(BIG) });
    const runtime = await l.run();
    expect(runtime.pitchModel).toBeNull();
    expect(runtime.model).toEqual(whole);
    expect(runtime.status.notes).toEqual(["CREPE full is not available (manifest.json unavailable (404)), so the standard pitch tracker was used"]);
  });

  it("re-fetches a tampered runtime file past the HTTP cache, and refuses one that stays wrong", async () => {
    const wasmUrl = `${RUNTIME_PATH}/ort-wasm-simd-threaded.jsep.wasm`;
    const once = load(packServer({ [wasmUrl]: (nth) => (nth === 1 ? { body: flip(wasmBytes) as BodyInit } : undefined) }), { importRuntime: async () => ortStub(), gpu: gpuWith(BIG) });
    await once.run();
    expect(once.requests.filter((r) => r.url === wasmUrl).map((r) => r.reload)).toEqual([false, true]);
    expect(once.deleted.map((d) => d.url)).toEqual([wasmUrl, wasmUrl]);
    const never = load(packServer({ [wasmUrl]: () => ({ body: flip(wasmBytes) as BodyInit }) }), { importRuntime: async () => ortStub(), gpu: gpuWith(BIG) });
    await expect(never.run()).rejects.toThrow("ort-wasm-simd-threaded.jsep.wasm failed its integrity check");
    expect(new Set(never.deleted.map((d) => d.url))).toEqual(new Set([`${RUNTIME_PATH}/manifest.json`, ...RUNTIME_FILES.map((name) => `${RUNTIME_PATH}/${name}`)]));
    expect(never.requests.some((r) => r.url === URLS.part0)).toBe(false); // nothing else was downloaded
  });

  it("rejects a runtime manifest for another release", async () => {
    const l = load(packServer({ [`${RUNTIME_PATH}/manifest.json`]: () => ({ body: JSON.stringify({ ...runtimeManifest(), version: "0.0.1" }) }) }), { importRuntime: async () => ortStub(), gpu: gpuWith(BIG) });
    await expect(l.run()).rejects.toThrow("manifest is not valid");
  });

  it("deletes the runtime files from the caches when the runtime cannot be imported, and says why", async () => {
    const l = load(packServer(), { importRuntime: async () => { throw new Error("404"); }, gpu: gpuWith(BIG) });
    await expect(l.run()).rejects.toThrow("the Studio runtime could not load (404)");
    expect(new Set(l.deleted.map((d) => d.url))).toEqual(new Set([`${RUNTIME_PATH}/manifest.json`, ...RUNTIME_FILES.map((name) => `${RUNTIME_PATH}/${name}`)]));
  });

  it("lets the caller delete the runtime files after a session fails to start", async () => {
    const l = load(packServer(), { importRuntime: async () => ortStub(), gpu: gpuWith(BIG) });
    const runtime = await l.run();
    await runtime.purgeRuntime!();
    expect(new Set(l.deleted.map((d) => d.url))).toEqual(new Set([`${RUNTIME_PATH}/manifest.json`, ...RUNTIME_FILES.map((name) => `${RUNTIME_PATH}/${name}`)]));
  });

  it("fails before the runtime when the Demucs pack is bad", async () => {
    const importRuntime = vi.fn();
    const l = load(packServer({ [URLS.manifest]: () => ({ body: null, status: 404 }) }), { importRuntime, gpu: gpuWith(BIG) });
    await expect(l.run()).rejects.toThrow("unavailable (404)");
    expect(importRuntime).not.toHaveBeenCalled();
  });
});
