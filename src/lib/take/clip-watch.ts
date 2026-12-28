import { useEffect, useState } from "react";
import { clipsChanged, loadClips, saveClips, type Clip } from "@/lib/take/clips";
import { putBlob } from "@/lib/take/db";
import { readClip } from "@/lib/take/functions";
import { dataUrlToBlob } from "@/lib/take/images";
import { refreshUsage } from "@/lib/take/usage";

/** Saved clips, kept up to date on every screen that shows them. */
export function useClips(): Clip[] {
  const [clips, setClips] = useState<Clip[]>([]);
  useEffect(() => {
    const sync = () => setClips(loadClips());
    sync();
    return clipsChanged(sync);
  }, []);
  return clips;
}

export function patchClip(id: string, patch: Partial<Clip>): void {
  saveClips(
    loadClips().map((clip) => {
      if (clip.id !== id) return clip;
      if (clip.status === "stopped" && patch.status !== "stopped") return clip;
      if (clip.status === "paused" && (patch.status === "ready" || patch.status === "error"))
        return clip;
      return { ...clip, ...patch };
    }),
  );
}

const reading = new Set<string>();

async function check(clip: Clip): Promise<void> {
  if (reading.has(clip.id)) return;
  reading.add(clip.id);
  try {
    const result = await readClip({ data: { requestId: clip.requestId } }).catch(() => null);
    if (!result) return;
    if (!result.ok) {
      patchClip(clip.id, { status: "error", error: result.error });
      void refreshUsage();
      return;
    }
    if (result.status !== "ready") return;
    if (loadClips().find((item) => item.id === clip.id)?.status !== "making") return;
    const blobId = crypto.randomUUID();
    await putBlob(blobId, dataUrlToBlob(result.dataUrl));
    patchClip(clip.id, { status: "ready", blobId, error: "" });
  } finally {
    reading.delete(clip.id);
  }
}

/** Mounted once in the shell, so a clip finishes whichever screen is open. */
export function useClipWatch(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const tick = () => {
      for (const clip of loadClips())
        if (clip.status === "making" && clip.requestId) void check(clip);
    };
    tick();
    const timer = window.setInterval(tick, 4000);
    return () => window.clearInterval(timer);
  }, [on]);
}
