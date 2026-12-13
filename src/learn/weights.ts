/** fp16 weight files written by tools/export_song_models.py: model.json (index + sha256) and weights.bin. */
export interface WeightTensor {
  shape: number[];
  data: Float32Array;
}
export type Weights = ReadonlyMap<string, WeightTensor>;

interface Manifest {
  format: 1;
  dtype: "float16";
  bytes: number;
  sha256: string;
  tensors: Record<string, { shape: number[]; offset: number }>;
}

function isManifest(value: unknown): value is Manifest {
  const m = value as Partial<Manifest> | null;
  return !!m && m.format === 1 && m.dtype === "float16" && Number.isInteger(m.bytes) && typeof m.sha256 === "string"
    && !!m.tensors && typeof m.tensors === "object";
}

/** IEEE 754 half to single precision. */
export function halfToFloat(half: Uint16Array): Float32Array {
  const out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i]!;
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >> 10) & 0x1f;
    const frac = h & 0x3ff;
    out[i] = exp === 0 ? sign * frac * 2 ** -24
      : exp === 31 ? (frac ? Number.NaN : sign * Number.POSITIVE_INFINITY)
        : sign * (1 + frac / 1024) * 2 ** (exp - 15);
  }
  return out;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  // crypto.subtle exists only in secure contexts; a plain-HTTP LAN preview still checks the length.
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Validates the manifest and the bytes (length and, where available, SHA-256) and decodes every tensor. */
export async function decodeWeights(manifest: unknown, bytes: ArrayBuffer): Promise<Weights> {
  if (!isManifest(manifest)) throw new Error("Unsupported model manifest");
  if (bytes.byteLength !== manifest.bytes) throw new Error("Model weights are incomplete");
  const hash = await sha256Hex(bytes);
  if (hash !== null && hash !== manifest.sha256) throw new Error("Model weights are corrupted");
  const all = halfToFloat(new Uint16Array(bytes));
  const out = new Map<string, WeightTensor>();
  for (const [name, { shape, offset }] of Object.entries(manifest.tensors)) {
    const size = shape.reduce((a, b) => a * b, 1);
    if (!Number.isInteger(offset) || offset < 0 || offset + size > all.length) throw new Error(`Model tensor ${name} is out of range`);
    out.set(name, { shape, data: all.subarray(offset, offset + size) });
  }
  return out;
}

/** Fetches a model folder under public/models; the service worker keeps it for offline use. */
export async function fetchWeights(folderUrl: string): Promise<Weights> {
  const [manifest, bytes] = await Promise.all([
    fetch(`${folderUrl}/model.json`).then((r) => {
      if (!r.ok) throw new Error(`Model manifest unavailable (${r.status})`);
      return r.json() as Promise<unknown>;
    }),
    fetch(`${folderUrl}/weights.bin`).then((r) => {
      if (!r.ok) throw new Error(`Model weights unavailable (${r.status})`);
      return r.arrayBuffer();
    }),
  ]);
  return decodeWeights(manifest, bytes);
}

export function tensorOf(weights: Weights, name: string): WeightTensor {
  const t = weights.get(name);
  if (!t) throw new Error(`Model tensor ${name} is missing`);
  return t;
}
