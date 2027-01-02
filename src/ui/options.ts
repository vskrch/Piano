import type { StickyLetters } from "./sticky";
/** Choices shared by the app, its settings and the simple / full layout. */
export type ViewMode = "overview" | "1" | "2" | "3" | "dual";
export type LabelStyle = "off" | "letters" | "scientific" | "flats" | "sharps" | "solfege" | "sargam";
export type ThemeChoice = "dark" | "light" | "system";
export type SettingsTab = "sound" | "effects" | "keys" | "metro" | "takes" | "data";

export const OPTIONS_KEY = "piano61.options";
const LOOK_KEY = "piano61.look";

/** Whether the extra practice controls are unfolded. Simple until the player asks for more, then remembered. */
export function loadOptionsOpen(): boolean {
  try {
    return localStorage.getItem(OPTIONS_KEY) === "open";
  } catch {
    return false;
  }
}

export function saveOptionsOpen(open: boolean): void {
  try {
    localStorage.setItem(OPTIONS_KEY, open ? "open" : "closed");
  } catch {
    /* storage disabled: the choice lasts for this visit */
  }
}

export interface Look {
  theme: ThemeChoice;
  labels: LabelStyle;
}

const THEMES: readonly string[] = ["dark", "light", "system"];
const LABELS: readonly string[] = ["off", "letters", "scientific", "flats", "sharps", "solfege", "sargam"];

/** The theme and key names chosen last time. */
export function loadLook(): Look {
  const look: Look = { theme: "dark", labels: "letters" };
  try {
    const saved = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "{}") as Partial<Record<keyof Look, unknown>>;
    if (typeof saved.theme === "string" && THEMES.includes(saved.theme)) look.theme = saved.theme as ThemeChoice;
    if (typeof saved.labels === "string" && LABELS.includes(saved.labels)) look.labels = saved.labels as LabelStyle;
  } catch {
    /* unreadable or disabled storage: the defaults */
  }
  return look;
}

export function saveLook(look: Look): void {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    /* storage disabled: the choice lasts for this visit */
  }
}

/** The way of writing that matches the names on the app's own keys (Settings → Names on keys). */
export function lettersFor(labels: LabelStyle): StickyLetters {
  switch (labels) {
    case "scientific":
    case "sharps": return "exact";
    case "flats": return "exactFlat";
    case "solfege": return "solfa";
    case "sargam": return "sargam";
    default: return "letters";
  }
}
