import { create } from "zustand";
import { isFilled, newShot, type Shot } from "@/lib/take/shots";
import { isSampleSpace, spaceName } from "@/lib/take/space";
import {
  emptyOverrides,
  type PersonaCostume,
  type SceneOverride,
  type VoiceTone,
} from "@/lib/take/types";

/**
 * Everything typed on the video page. It is kept as you go, so looking at a
 * clip in Edit, changing tabs or reloading never loses a shot list.
 */
export type ClipDraft = {
  mode: "frames" | "act";
  startId: string | null;
  endId: string | null;
  motion: string;
  description: string;
  personaIds: string[];
  environment: SceneOverride;
  costumes: PersonaCostume[];
  /** 0 follows the shots. */
  length: number;
  name: string;
  shots: Shot[];
  tone: VoiceTone | "";
  /** By model id, when two models each have their own default. */
  tones: Record<string, VoiceTone | "">;
  voiceId: string | null;
  productBlobId: string | null;
  productNote: string;
  /** A pasted or uploaded clip. The new video follows this one. */
  videoRefId: string | null;
  /** Where the used part of the reference video starts, in seconds. */
  videoIn: number;
  /** Where that part ends. Empty until the video’s length is known. */
  videoOut: number | null;
  /** The saved shot list this clip was filled from, if any. */
  shotListId: string | null;
};

const KEY = "studio-clip-draft";

export function emptyDraft(): ClipDraft {
  return {
    mode: "frames",
    startId: null,
    endId: null,
    motion: "",
    description: "",
    personaIds: [],
    environment: emptyOverrides()[0],
    costumes: [],
    length: 0,
    name: "",
    shots: [],
    tone: "",
    tones: {},
    voiceId: null,
    productBlobId: null,
    productNote: "",
    videoRefId: null,
    videoIn: 0,
    videoOut: null,
    shotListId: null,
  };
}

function sampleDraft(): ClipDraft {
  const character = "Sample model";
  return {
    ...emptyDraft(),
    startId: "sample-shot-1",
    endId: "sample-shot-2",
    description: "A quiet garden in the early morning.",
    shots: [
      newShot({
        character,
        action: "Walks into the garden and looks around",
        camera: "Wide, slow push in",
        secs: 4,
      }),
      newShot({
        character,
        action: "Sits on the bench and smiles",
        dialogue: "I could stay here all day.",
        camera: "Half body, still",
        tone: "joy",
        secs: 3,
      }),
      newShot({
        character,
        action: "Lifts a cup of tea",
        camera: "Pan from left to right",
        secs: 3,
      }),
    ],
  };
}

function load(): ClipDraft {
  try {
    const raw = localStorage.getItem(spaceName(KEY));
    if (raw) {
      const saved = { ...emptyDraft(), ...(JSON.parse(raw) as Partial<ClipDraft>) };
      return { ...saved, shots: saved.shots.map((shot) => ({ ...newShot(), ...shot })) };
    }
  } catch {
    // Unreadable or refused storage starts a fresh draft.
  }
  return isSampleSpace() ? sampleDraft() : emptyDraft();
}

type Store = {
  draft: ClipDraft | null;
  open: () => void;
  patch: (patch: Partial<ClipDraft> | ((draft: ClipDraft) => Partial<ClipDraft>)) => void;
};

export const useClipDraft = create<Store>((set, get) => ({
  draft: null,
  open: () => {
    if (!get().draft) set({ draft: load() });
  },
  patch: (patch) => {
    const current = get().draft;
    if (!current) return;
    const draft = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
    set({ draft });
    try {
      localStorage.setItem(spaceName(KEY), JSON.stringify(draft));
    } catch {
      // Storage refused. The draft still holds until the page closes.
    }
  },
}));

export function filledShots(draft: ClipDraft): Shot[] {
  return draft.shots.filter(isFilled);
}
