import { reasonOf, StudioNeedsWebGpu, STUDIO_SEGMENT, type OrtLike, type StudioRuntime } from "./studioSeparate";

/**
 * The Studio pack's files, checked and never trusted from a cache: the Demucs model, the CREPE full model and the
 * ONNX Runtime Web files that run them. Each piece is verified against a SHA-256 before use; a piece that fails is
 * deleted from every cache and fetched once more past the HTTP cache, and if it fails again everything is deleted
 * and loading stops with the reason. The service worker keeps these files for offline use like the other models.
 */
export const STUDIO_PATH = `${import.meta.env.BASE_URL}models/demucs-vocals-1`;
export const CREPE_FULL_PATH = `${import.meta.env.BASE_URL}models/crepe-full-1`;
/** Pinned to the onnxruntime-web release (a test checks it): a new release is a new directory, never a stale file. */
export const RUNTIME_VERSION = "1.31.1";
export const RUNTIME_PATH = `${STUDIO_PATH}/runtime-${RUNTIME_VERSION}`;
export const RUNTIME_FILES = ["ort.min.mjs", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"] as const;

interface PackPart {
  name: string;
  bytes: number;
  sha256: string;
}
interface PackManifest {
  bytes: number;
  sha256: string;
  parts: PackPart[];
}

/** A file's bytes do not match its manifest: corrupt, truncated or stale. */
export class StudioIntegrityError extends Error {}

/** The parts of WebGPU the loader touches (TypeScript's DOM library has no WebGPU types). */
interface GpuAdapterLike {
  limits: Record<string, number>;
}
interface GpuLike {
  requestAdapter(options?: { powerPreference: string }): Promise<GpuAdapterLike | null>;
}
/** onnxruntime-web: the common API and its global settings. */
export interface OrtWebLike extends OrtLike {
  env: { wasm: { wasmPaths?: string; wasmBinary?: Uint8Array; numThreads?: number; proxy?: boolean }; webgpu: { adapter?: unknown; device?: unknown } };
}

/** Everything the loader takes from its environment, so tests can swap it. */
export interface StudioHost {
  fetch: typeof fetch;
  caches: Pick<CacheStorage, "keys" | "open"> | undefined;
  subtle: SubtleCrypto | undefined;
  gpu: GpuLike | undefined;
  /** The page's base URL, for resolving the runtime's files. */
  location: string;
  crossOriginIsolated: boolean;
  importRuntime(url: string): Promise<OrtWebLike>;
}

const browserHost = (): StudioHost => ({
  fetch: (input, init) => fetch(input, init),
  caches: globalThis.caches,
  subtle: globalThis.crypto?.subtle,
  gpu: (globalThis.navigator as { gpu?: GpuLike } | undefined)?.gpu,
  location: globalThis.location?.href ?? "http://localhost/",
  crossOriginIsolated: globalThis.crossOriginIsolated === true,
  // The runtime ships beside the models, not in the app bundle: only people who turn the pack on download it.
  importRuntime: (url) => import(/* @vite-ignore */ url) as Promise<OrtWebLike>,
});

const toHex = (digest: ArrayBuffer) => Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");

/** Deletes `urls` from every Cache Storage cache this worker can open, so a bad copy is never served again. */
async function purge(host: StudioHost, urls: readonly string[]): Promise<void> {
  try {
    for (const key of (await host.caches?.keys()) ?? []) {
      const cache = await host.caches!.open(key);
      for (const url of urls) await cache.delete(url);
    }
  } catch {
    /* storage may be unavailable (private mode); the reload fetch still skips the HTTP cache */
  }
}

async function fetchInto(host: StudioHost, url: string, target: Uint8Array, reload: boolean, onWritten: (bytes: number) => void): Promise<void> {
  const name = url.slice(url.lastIndexOf("/") + 1);
  const response = await host.fetch(url, reload ? { cache: "reload" } : undefined);
  if (!response.ok) throw new Error(`${name} unavailable (${response.status})`);
  let written = 0;
  const put = (piece: Uint8Array) => {
    if (written + piece.length > target.length) throw new StudioIntegrityError(`${name} is larger than expected`);
    target.set(piece, written);
    written += piece.length;
    onWritten(written);
  };
  const reader = response.body?.getReader();
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        put(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined); // stop downloading what will not be used
      throw error;
    }
  } else put(new Uint8Array(await response.arrayBuffer()));
  if (written !== target.length) throw new StudioIntegrityError(`${name} is incomplete`);
}

async function sha256(host: StudioHost, bytes: Uint8Array): Promise<string> {
  if (!host.subtle) throw new Error("the integrity check needs a secure (HTTPS) connection");
  return toHex(await host.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
}

/** Fetches `url` into `target` and checks it against `sha`; once more, past the HTTP cache, if the first copy is bad. */
async function fetchVerified(host: StudioHost, url: string, target: Uint8Array, sha: string, allUrls: readonly string[], onWritten: (bytes: number) => void): Promise<void> {
  const name = url.slice(url.lastIndexOf("/") + 1);
  for (const reload of [false, true]) {
    try {
      await fetchInto(host, url, target, reload, onWritten);
      if (await sha256(host, target) === sha) return;
      throw new StudioIntegrityError(`${name} failed its integrity check`);
    } catch (error) {
      if (!(error instanceof StudioIntegrityError)) throw error;
      await purge(host, reload ? allUrls : [url]);
      if (reload) throw error;
    }
  }
}

/** A JSON manifest; one that is not valid is fetched once more past the HTTP cache. */
async function fetchManifest<T>(host: StudioHost, url: string, valid: (value: unknown) => value is T): Promise<T> {
  for (const reload of [false, true]) {
    const response = await host.fetch(url, reload ? { cache: "reload" } : undefined);
    if (!response.ok) throw new Error(`manifest.json unavailable (${response.status})`);
    const value: unknown = await response.json().catch(() => null);
    if (valid(value)) return value;
    await purge(host, [url]);
  }
  throw new StudioIntegrityError("the pack manifest is not valid");
}

const isPackManifest = (value: unknown): value is PackManifest => {
  const m = value as Partial<PackManifest> | null;
  return !!m && typeof m === "object" && Number.isInteger(m.bytes) && typeof m.sha256 === "string"
    && Array.isArray(m.parts) && m.parts.length > 0 && m.parts.every((p) => /^[\w.-]+$/.test(String(p?.name)) && Number.isInteger(p.bytes) && p.bytes > 0 && typeof p.sha256 === "string")
    && m.parts.reduce((sum, p) => sum + p.bytes, 0) === m.bytes;
};

/**
 * Downloads a model pack (manifest.json and its parts) and returns model.onnx, every byte checked against the
 * manifest's SHA-256 (per part, then whole). `accept` checks the manifest is for the model the caller means.
 */
export async function fetchPack(host: StudioHost, base: string, onProgress: (fraction: number) => void, accept: (manifest: unknown) => boolean = () => true): Promise<Uint8Array> {
  const manifestUrl = `${base}/manifest.json`;
  const pack = await fetchManifest(host, manifestUrl, (value): value is PackManifest => isPackManifest(value) && accept(value));
  const urls = [manifestUrl, ...pack.parts.map((part) => `${base}/${part.name}`)];
  const model = new Uint8Array(pack.bytes);
  let offset = 0;
  for (const part of pack.parts) {
    const here = offset;
    await fetchVerified(host, `${base}/${part.name}`, model.subarray(here, here + part.bytes), part.sha256, urls, (written) => onProgress((here + written) / pack.bytes));
    offset += part.bytes;
  }
  if (await sha256(host, model) !== pack.sha256) {
    await purge(host, urls);
    throw new StudioIntegrityError("the pack failed its integrity check");
  }
  return model;
}

/** The Demucs pack. */
export const fetchStudioPack = (host: StudioHost, base: string, onProgress: (fraction: number) => void): Promise<Uint8Array> =>
  fetchPack(host, base, onProgress, (m) => (m as { segmentSamples?: number }).segmentSamples === STUDIO_SEGMENT);

interface RuntimeManifest {
  version: string;
  files: PackPart[];
}
const isRuntimeManifest = (value: unknown): value is RuntimeManifest => {
  const m = value as Partial<RuntimeManifest> | null;
  return !!m && m.version === RUNTIME_VERSION && Array.isArray(m.files)
    && RUNTIME_FILES.every((name) => m.files!.some((f) => f.name === name && Number.isInteger(f.bytes) && f.bytes > 0 && typeof f.sha256 === "string"));
};

/** Checks the three ONNX Runtime files against runtime-<version>/manifest.json; returns the .wasm's verified bytes. */
async function verifyRuntime(host: StudioHost, onProgress: (fraction: number) => void): Promise<Uint8Array> {
  const manifest = await fetchManifest(host, `${RUNTIME_PATH}/manifest.json`, isRuntimeManifest);
  const urls = [`${RUNTIME_PATH}/manifest.json`, ...RUNTIME_FILES.map((name) => `${RUNTIME_PATH}/${name}`)];
  const total = RUNTIME_FILES.reduce((sum, name) => sum + manifest.files.find((f) => f.name === name)!.bytes, 0);
  let done = 0;
  let wasm = new Uint8Array(0);
  for (const name of RUNTIME_FILES) {
    const file = manifest.files.find((f) => f.name === name)!;
    const bytes = new Uint8Array(file.bytes);
    await fetchVerified(host, `${RUNTIME_PATH}/${name}`, bytes, file.sha256, urls, (written) => onProgress((done + written) / total));
    done += file.bytes;
    if (name.endsWith(".wasm")) wasm = bytes;
  }
  return wasm;
}

/** Large buffers the model needs: the frequency branch's attention scores, 8 x 2688 x 2688 floats. */
const ATTENTION_BYTES = 8 * 2688 * 2688 * 4;

/** Whether this browser's GPU can hold Demucs's buffers; throws StudioNeedsWebGpu with the reason when it cannot. */
async function requireGpu(gpu: GpuLike | undefined): Promise<GpuAdapterLike> {
  if (!gpu) throw new StudioNeedsWebGpu("");
  let adapter: GpuAdapterLike | null;
  try {
    adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
  } catch (error) {
    throw new StudioNeedsWebGpu(reasonOf(error));
  }
  if (!adapter) throw new StudioNeedsWebGpu("no WebGPU adapter");
  const allowed = Math.min(adapter.limits.maxStorageBufferBindingSize ?? 0, adapter.limits.maxBufferSize ?? 0);
  if (allowed < ATTENTION_BYTES) throw new StudioNeedsWebGpu(`this GPU allows buffers of only ${Math.floor(allowed / 2 ** 20)} MiB`);
  return adapter;
}

/** Download shares of the load stage: the runtime, the Demucs model, the CREPE full model. */
const LOAD_SHARES = [0.2, 0.5, 0.3] as const;

/**
 * Checks the GPU before downloading anything, then fetches and verifies the runtime, the Demucs pack and the CREPE
 * full pack, and loads ONNX Runtime Web on the adapter that passed. CREPE full is optional: without it the runtime
 * still separates, and the standard pitch tracker follows the voice (a note says why).
 */
export async function loadStudioRuntime(onProgress: (fraction: number) => void, options: { host?: Partial<StudioHost> } = {}): Promise<StudioRuntime> {
  const host = { ...browserHost(), ...options.host };
  const adapter = await requireGpu(host.gpu);
  const share = (index: number) => (fraction: number) => onProgress(LOAD_SHARES.slice(0, index).reduce((a, b) => a + b, 0) + LOAD_SHARES[index]! * fraction);
  const wasm = await verifyRuntime(host, share(0));
  const model = await fetchStudioPack(host, STUDIO_PATH, share(1));
  const status: StudioRuntime["status"] = { engine: null, notes: [] };
  let pitchModel: Uint8Array | null = null;
  try {
    pitchModel = await fetchPack(host, CREPE_FULL_PATH, share(2), (m) => (m as { frameSamples?: number }).frameSamples === 1024);
  } catch (error) {
    status.notes.push(`CREPE full is not available (${reasonOf(error)}), so the standard pitch tracker was used`);
  }
  onProgress(1);
  const files = new URL(`${RUNTIME_PATH}/`, host.location);
  const purgeRuntime = () => purge(host, [`${RUNTIME_PATH}/manifest.json`, ...RUNTIME_FILES.map((name) => `${RUNTIME_PATH}/${name}`)]);
  let ort: OrtWebLike;
  try {
    ort = await host.importRuntime(new URL("ort.min.mjs", files).href);
  } catch (error) {
    await purgeRuntime();
    throw new Error(`the Studio runtime could not load (${reasonOf(error)})`);
  }
  ort.env.wasm.wasmPaths = files.href;
  ort.env.wasm.wasmBinary = wasm; // exactly the bytes that passed the check
  ort.env.wasm.proxy = false;
  if (!host.crossOriginIsolated) ort.env.wasm.numThreads = 1; // threads need SharedArrayBuffer, which needs cross-origin isolation
  ort.env.webgpu.adapter = adapter; // ORT makes its own device on it
  return { ort, model, pitchModel, executionProviders: ["webgpu"], status, purgeRuntime };
}
