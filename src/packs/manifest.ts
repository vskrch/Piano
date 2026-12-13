export interface PackAsset {
  sha256: string;
  bytes: number;
  channels: number;
  sample_rate: number;
  frames: number;
  source?: string;
}

export interface PackZone {
  id: string;
  asset: string;
  lokey: number;
  hikey: number;
  lovel: number;
  hivel: number;
  root: number;
  cents: number;
  gain_db: number;
  amp_veltrack: number;
  release_sec: number;
  rt_decay: number;
  pitch_keytrack: number;
  trigger: "attack" | "release";
  loop_start: number | null;
  loop_end: number | null;
  offset: number;
  cc64_lo?: number | null;
  cc64_hi?: number | null;
  /** Calibrated attack gain (dB) at equally spaced velocities from lovel to hivel; replaces amp_veltrack. */
  vel_db?: number[];
  /** High-shelf corner (Hz) for the velocity timbre table. */
  shelf_hz?: number;
  /** High-shelf cut (dB, <= 0) at the same velocities as vel_db, so each layer starts at the previous layer's
   * timbre and reaches its own unfiltered sound at hivel. */
  shelf_db?: number[];
  /** Frame where the stored tail stops decaying; the engine re-imposes the measured decay from here. */
  tail_start?: number;
  tail_db_per_sec?: number;
  /** Piano decay is two-stage: after this many seconds (source time) the tail continues at tail_db_per_sec_2. */
  tail_knee_sec?: number;
  tail_db_per_sec_2?: number;
}

export interface PackManifest {
  pack_id: string;
  version: string;
  provider: string;
  grant: string;
  development_only: boolean;
  label: string;
  key_range: [number, number];
  assets: Record<string, PackAsset>;
  zones: PackZone[];
}

export class PackValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackValidationError";
  }
}

export function validateManifest(raw: unknown): PackManifest {
  if (!raw || typeof raw !== "object") throw new PackValidationError("manifest must be object");
  const m = raw as PackManifest;
  if (!m.pack_id || !m.version) throw new PackValidationError("missing pack identity");
  if (!Array.isArray(m.key_range) || m.key_range.length !== 2
    || !m.key_range.every((k) => Number.isInteger(k) && k >= 0 && k <= 127)
    || m.key_range[0] > m.key_range[1]) {
    throw new PackValidationError("bad key_range");
  }
  if (!m.assets || typeof m.assets !== "object") throw new PackValidationError("missing assets");
  if (!Array.isArray(m.zones) || m.zones.length === 0) throw new PackValidationError("missing zones");
  const [lo, hi] = m.key_range;
  for (const z of m.zones) {
    const asset = m.assets[z.asset];
    if (!asset) throw new PackValidationError(`zone ${z.id} missing asset ${z.asset}`);
    if (z.loop_start != null && z.loop_end != null && !(z.loop_start < z.loop_end)) {
      throw new PackValidationError(`bad loop in ${z.id}`);
    }
    if (z.loop_end != null && z.loop_end > asset.frames) throw new PackValidationError(`loop past end in ${z.id}`);
    if (z.vel_db != null && !(Array.isArray(z.vel_db) && z.vel_db.length >= 2 && z.vel_db.every(Number.isFinite))) {
      throw new PackValidationError(`bad vel_db in ${z.id}`);
    }
    if (z.shelf_db != null || z.shelf_hz != null) {
      const ok = Number.isFinite(z.shelf_hz) && z.shelf_hz! > 0 && Array.isArray(z.shelf_db) && z.shelf_db.length >= 2
        && z.shelf_db.every((db) => Number.isFinite(db) && db <= 0);
      if (!ok) throw new PackValidationError(`bad shelf in ${z.id}`);
    }
    if (z.tail_start != null || z.tail_db_per_sec != null) {
      const ok = z.loop_start != null && z.loop_end != null && Number.isFinite(z.tail_start) && (z.tail_db_per_sec ?? 0) > 0
        && z.tail_start! >= 0 && z.tail_start! <= z.loop_start;
      if (!ok) throw new PackValidationError(`bad tail in ${z.id}`);
    }
    if (z.tail_knee_sec != null || z.tail_db_per_sec_2 != null) {
      const ok = z.tail_start != null && (z.tail_knee_sec ?? -1) > 0 && (z.tail_db_per_sec_2 ?? 0) > 0;
      if (!ok) throw new PackValidationError(`bad tail knee in ${z.id}`);
    }
  }
  // Every playable velocity, not just the layer boundaries: a gap between two zones otherwise
  // validates but silently drops notes at runtime.
  for (let key = lo; key <= hi; key++) {
    for (let vel = 1; vel <= 127; vel++) {
      const hits = m.zones.filter(
        (z) =>
          z.trigger === "attack" &&
          z.lokey >= 0 &&
          z.lokey <= key &&
          key <= z.hikey &&
          z.lovel <= vel &&
          vel <= z.hivel,
      );
      if (hits.length !== 1) {
        throw new PackValidationError(hits.length === 0 ? `uncovered key=${key} vel=${vel}` : `overlapping attack zones key=${key} vel=${vel}`);
      }
    }
  }
  return m;
}

export interface ZoneIndex {
  attackByKey: Map<number, PackZone[]>;
  releaseByKey: Map<number, PackZone[]>;
}

export function buildZoneIndex(manifest: PackManifest): ZoneIndex {
  const attackByKey = new Map<number, PackZone[]>();
  const releaseByKey = new Map<number, PackZone[]>();
  for (const z of manifest.zones) {
    const lo = Math.max(0, z.lokey);
    const hi = Math.min(127, z.hikey);
    const target = z.trigger === "attack" ? attackByKey : releaseByKey;
    for (let k = lo; k <= hi; k++) {
      let bucket = target.get(k);
      if (!bucket) {
        bucket = [];
        target.set(k, bucket);
      }
      bucket.push(z);
    }
  }
  return { attackByKey, releaseByKey };
}

function activeAssets(manifest: PackManifest, range: [number, number], trigger?: PackZone["trigger"]): string[] {
  const [lo, hi] = range;
  const used = new Set<string>();
  for (const z of manifest.zones) {
    if (z.hikey >= lo && z.lokey <= hi && manifest.assets[z.asset] && (!trigger || z.trigger === trigger)) {
      used.add(z.asset);
    }
  }
  return [...used];
}

export function activeRangeAssets(manifest: PackManifest, range?: [number, number]): string[] {
  return activeAssets(manifest, range ?? manifest.key_range);
}

/** Samples needed to make the first note sound; release tails can arrive after ready. */
export function activeAttackAssets(manifest: PackManifest, range?: [number, number]): string[] {
  return activeAssets(manifest, range ?? manifest.key_range, "attack");
}

export function activeReleaseAssets(manifest: PackManifest, range?: [number, number]): string[] {
  return activeAssets(manifest, range ?? manifest.key_range, "release");
}

export function resolveAttackIndexed(index: ZoneIndex, key: number, velocity: number): PackZone {
  const bucket = index.attackByKey.get(key);
  let found: PackZone | undefined;
  if (bucket) {
    for (let i = 0; i < bucket.length; i++) {
      const z = bucket[i]!;
      if (z.lovel <= velocity && velocity <= z.hivel) {
        if (found) throw new PackValidationError(`resolve attack key=${key} vel=${velocity} hits>1`);
        found = z;
      }
    }
  }
  if (found) return found;
  throw new PackValidationError(`resolve attack key=${key} vel=${velocity} hits=0`);
}

export function resolveReleaseIndexed(index: ZoneIndex, key: number, velocity: number): PackZone[] {
  const bucket = index.releaseByKey.get(key);
  if (!bucket) return [];
  const out: PackZone[] = [];
  for (let i = 0; i < bucket.length; i++) {
    const z = bucket[i]!;
    if (z.lovel <= velocity && velocity <= z.hivel) out.push(z);
  }
  return out;
}

export function resolveAttack(manifest: PackManifest, key: number, velocity: number): PackZone {
  const hits = manifest.zones.filter(
    (z) =>
      z.trigger === "attack" &&
      z.lokey >= 0 &&
      z.lokey <= key &&
      key <= z.hikey &&
      z.lovel <= velocity &&
      velocity <= z.hivel,
  );
  if (hits.length !== 1) {
    throw new PackValidationError(`resolve attack key=${key} vel=${velocity} hits=${hits.length}`);
  }
  return hits[0]!;
}

export function resolveRelease(manifest: PackManifest, key: number, velocity: number): PackZone[] {
  return manifest.zones.filter(
    (z) =>
      z.trigger === "release" &&
      z.lokey >= 0 &&
      z.lokey <= key &&
      key <= z.hikey &&
      z.lovel <= velocity &&
      velocity <= z.hivel,
  );
}
