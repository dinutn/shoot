import { spaceName } from "@/lib/take/space";

export const CLIPS_KEY = "shoot-clips-v1";

export type ClipStatus = "making" | "paused" | "stopped" | "ready" | "error";

export type Clip = {
  id: string;
  name: string;
  mode: "frames" | "act";
  prompt: string;
  status: ClipStatus;
  error: string;
  blobId: string | null;
  thumbId: string | null;
  requestId: string;
  createdAt: number;
  startedAt: number;
  frozenMs: number;
  stackId: string;
  version: number;
  /** The length asked for. Clips made before v77 don’t have it. */
  secs?: number;
  /** Names of the models in it. */
  people?: string[];
  caption?: string;
};

export function loadClips(): Clip[] {
  try {
    const raw = localStorage.getItem(spaceName(CLIPS_KEY));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const clip = item as Partial<Clip>;
      const status = clip.status;
      const id = clip.id ?? crypto.randomUUID();
      return {
        id,
        name: clip.name || "Clip",
        mode: clip.mode === "act" ? "act" : "frames",
        prompt: clip.prompt ?? "",
        status:
          status === "paused" || status === "stopped" || status === "ready" || status === "error" || status === "making"
            ? status
            : "making",
        error: clip.error ?? "",
        blobId: clip.blobId ?? null,
        thumbId: clip.thumbId ?? null,
        requestId: clip.requestId ?? "",
        createdAt: clip.createdAt ?? Date.now(),
        startedAt: clip.startedAt ?? clip.createdAt ?? Date.now(),
        frozenMs: clip.frozenMs ?? 0,
        stackId: clip.stackId || id,
        version: typeof clip.version === "number" && clip.version > 0 ? clip.version : 1,
        secs: typeof clip.secs === "number" ? clip.secs : undefined,
        people: Array.isArray(clip.people) ? clip.people : undefined,
        caption: clip.caption,
      };
    });
  } catch {
    return [];
  }
}

export function saveClips(clips: Clip[]) {
  localStorage.setItem(spaceName(CLIPS_KEY), JSON.stringify(clips.slice(0, 24)));
  if (typeof window !== "undefined") window.dispatchEvent(new Event("shoot-clips"));
}

/** Run `listener` whenever the saved clips change, here or in another tab. */
export function clipsChanged(listener: () => void): () => void {
  window.addEventListener("shoot-clips", listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener("shoot-clips", listener);
    window.removeEventListener("storage", listener);
  };
}

export function clipStacks(clips: Clip[]): Clip[][] {
  const groups = new Map<string, Clip[]>();
  for (const clip of clips) {
    const key = clip.stackId || clip.id;
    const list = groups.get(key) ?? [];
    list.push(clip);
    groups.set(key, list);
  }
  return [...groups.values()]
    .map((list) => list.slice().sort((a, b) => a.version - b.version || a.createdAt - b.createdAt))
    .sort((a, b) => Math.max(...b.map((clip) => clip.createdAt)) - Math.max(...a.map((clip) => clip.createdAt)));
}
