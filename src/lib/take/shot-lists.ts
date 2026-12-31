import { spaceName } from "@/lib/take/space";
import { newShot, type Shot } from "@/lib/take/shots";

/** A shot list kept on its own, apart from the clip being prepared. */
export type SavedShotList = {
  id: string;
  name: string;
  shots: Shot[];
  videoRefId: string | null;
  videoIn: number;
  videoOut: number | null;
  createdAt: number;
  updatedAt: number;
};

const KEY = "studio-shot-lists";
const EVENT = "studio-shot-lists";

export function emptyShotList(name: string): SavedShotList {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name,
    shots: [],
    videoRefId: null,
    videoIn: 0,
    videoOut: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function loadShotLists(): SavedShotList[] {
  try {
    const raw = localStorage.getItem(spaceName(KEY));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        const list = item as Partial<SavedShotList>;
        if (!list.id) return null;
        return {
          id: list.id,
          name: list.name?.trim() || "Shot list",
          shots: Array.isArray(list.shots) ? list.shots.map((shot) => ({ ...newShot(), ...shot })) : [],
          videoRefId: list.videoRefId ?? null,
          videoIn: typeof list.videoIn === "number" ? list.videoIn : 0,
          videoOut: typeof list.videoOut === "number" ? list.videoOut : null,
          createdAt: list.createdAt ?? Date.now(),
          updatedAt: list.updatedAt ?? list.createdAt ?? Date.now(),
        };
      })
      .filter((list) => list !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveShotLists(lists: SavedShotList[]) {
  localStorage.setItem(spaceName(KEY), JSON.stringify(lists.slice(0, 40)));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function upsertShotList(list: SavedShotList) {
  const rest = loadShotLists().filter((item) => item.id !== list.id);
  saveShotLists([list, ...rest]);
}

export function shotListsChanged(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
