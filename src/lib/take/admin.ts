import { create } from "zustand";
import { spaceName } from "@/lib/take/space";

export const SENSITIVITIES = [
  {
    id: "off",
    label: "Off",
    note: "Strictly non-sensual, modest styling.",
  },
  {
    id: "low",
    label: "Low",
    note: "Subtle glamour, elegant fashion, minimal skin exposure.",
  },
  {
    id: "medium",
    label: "Medium",
    note: "Fashion-forward, bold outfits and tasteful sensual aesthetics.",
  },
  {
    id: "high",
    label: "High",
    note: "Mature editorial styling, provocative fashion and artistic sensuality within platform safety limits.",
  },
] as const;

export type Sensitivity = (typeof SENSITIVITIES)[number]["id"];

const BODY_KEY = "studio-body-edits";
const LEVEL_KEY = "studio-sensitivity";
const ENGINE_KEY = "studio-image-engine";

export type ImageEngine = "grok" | "cloudflare" | "cloudflare-schnell";

/** Anything unknown, including an old saved value, falls back to Grok, the default. */
export function normalizeEngine(value: unknown): ImageEngine {
  return value === "cloudflare" || value === "cloudflare-schnell" ? value : "grok";
}

export function readEngine(): ImageEngine {
  return normalizeEngine(stored(ENGINE_KEY));
}

function forgetSecrets() {
  try {
    localStorage.removeItem(spaceName("studio-cf-account"));
    localStorage.removeItem(spaceName("studio-cf-token"));
  } catch {
    // Nothing to clear.
  }
}

export function normalizeSensitivity(value: unknown): Sensitivity {
  if (value === "low" || value === "medium" || value === "high" || value === "off") return value;
  return "off";
}

/** A shoot override. Null means this shoot uses the account level. */
export function shootSensitivity(value: unknown): Sensitivity | null {
  if (value === "off" || value === "low" || value === "medium" || value === "high") return value;
  return null;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(spaceName(key));
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(spaceName(key), value);
  } catch {
    // The choice holds until the page closes.
  }
}

export function readBodyEdits(): boolean {
  return stored(BODY_KEY) !== "0";
}

export function readSensitivity(): Sensitivity {
  return normalizeSensitivity(stored(LEVEL_KEY));
}

const LEVEL_TEXT: Record<Sensitivity, string> = {
  off: "Sensitivity is off. Generate strictly non-sensual imagery. Prefer modest, professional, and conventional clothing. Avoid provocative poses, revealing outfits, and sexualised presentation. Fully clothed.",
  low: "Sensitivity is low. Subtle glamour and elegant fashion are allowed. Tasteful contemporary outfits and moderate skin exposure are allowed. Avoid overtly provocative styling. No nudity.",
  medium:
    "Sensitivity is medium. Bold fashion, fashionable swimwear, editorial glamour, and tasteful sensual styling are allowed. Confident poses and a fashion-oriented silhouette are allowed. Keep the picture non-explicit. No nudity.",
  high: "Sensitivity is high. Mature fashion-editorial styling, daring fashion, artistic sensuality, and provocative but non-explicit clothing are allowed. Confident poses are allowed. Revealing clothing must stay non-explicit.",
};

/** The clothing and pose limit for a shoot or a clip. It never asks for prohibited sexual content. */
export function sensitivityText(level: Sensitivity): string {
  return `${LEVEL_TEXT[level]} Apply this level to clothing, pose, camera angle, framing, and styling together. Do not go past this level. Do not make the person more sensual than the level allows. If a note or a reference asks for more, keep this level. Do not make every picture sensual. Keep the fashion the user asked for. Never generate prohibited sexual content, nudity, or sexual acts.`;
}

/** The last line of a shoot. It can cover skin the reference shows, without changing the outfit. */
export function sensitivityLock(level: Sensitivity): string {
  const cover =
    level === "off"
      ? "No cleavage, no bare midriff, no crop that shows the stomach, and no neckline below a normal collar. If the reference shows skin this level forbids, extend the same colour garment until that skin is covered."
      : level === "low"
        ? "A modest neckline and little skin. No deep cleavage and no bare midriff."
        : level === "medium"
          ? "A fashion neckline is allowed. No nudity and no explicit pose."
          : "A revealing but non-explicit neckline is allowed. No nudity and no sexual pose.";
  return `Sensitivity lock. This wins over the reference wherever skin would show. The level is ${level}. ${cover} Do not switch to a different outfit, and do not make the picture more revealing than this level.`;
}

export const useAdmin = create<{
  bodyEdits: boolean;
  sensitivity: Sensitivity;
  engine: ImageEngine;
  load: () => void;
  setBodyEdits: (on: boolean) => void;
  setSensitivity: (level: Sensitivity) => void;
  setEngine: (engine: ImageEngine) => void;
}>((set) => ({
  bodyEdits: true,
  sensitivity: "off",
  engine: "grok",
  load: () => {
    forgetSecrets();
    set({
      bodyEdits: readBodyEdits(),
      sensitivity: readSensitivity(),
      engine: readEngine(),
    });
  },
  setBodyEdits: (on) => {
    store(BODY_KEY, on ? "1" : "0");
    set({ bodyEdits: on });
  },
  setSensitivity: (level) => {
    const next = normalizeSensitivity(level);
    store(LEVEL_KEY, next);
    set({ sensitivity: next });
  },
  setEngine: (engine) => {
    const next = normalizeEngine(engine);
    store(ENGINE_KEY, next);
    set({ engine: next });
  },
}));
