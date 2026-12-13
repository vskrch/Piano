export interface PresetRecord {
  id: string;
  display: string;
  category: "piano" | "fixture" | "reference";
  packUrl: string | null;
  available: boolean;
  development: boolean;
  certified: boolean;
  reason?: string;
  /** Not bundled (gitignored local pack): offered only when the app can reach it. */
  optional?: boolean;
}

export const DEFAULT_PRESET = "practice-grand";

const PACK_ROOT = `${import.meta.env.BASE_URL}packs`;

export const INTERNAL_PRESETS: PresetRecord[] = [
  {
    id: DEFAULT_PRESET,
    display: "Salamander Grand",
    category: "piano",
    packUrl: `${PACK_ROOT}/practice-grand`,
    available: true,
    development: true,
    certified: false,
  },
  {
    id: "dev-grand",
    display: "Development grand",
    category: "piano",
    packUrl: `${PACK_ROOT}/dev-grand`,
    available: true,
    development: true,
    certified: false,
    optional: true,
  },
  {
    id: "fixture-sine",
    display: "Pipeline fixture",
    category: "fixture",
    packUrl: `${PACK_ROOT}/fixture-sine`,
    available: true,
    development: true,
    certified: false,
  },
  {
    id: "ref-001",
    display: "001 Live! Concert Grand Piano",
    category: "reference",
    packUrl: null,
    available: false,
    development: false,
    certified: false,
    reason: "Authorized Yamaha 001 is not available. Development sound remains selected.",
  },
];

export function searchPresets(query: string, category: string | null, favorites: Set<string>): PresetRecord[] {
  const q = query.trim().toLowerCase();
  return INTERNAL_PRESETS.filter((p) => {
    if (category && p.category !== category) return false;
    if (!q) return true;
    return p.display.toLowerCase().includes(q) || p.id.includes(q);
  }).sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
}

export function playablePreset(id: string): PresetRecord | null {
  const p = INTERNAL_PRESETS.find((x) => x.id === id);
  if (!p || !p.available || !p.packUrl) return null;
  return p;
}
