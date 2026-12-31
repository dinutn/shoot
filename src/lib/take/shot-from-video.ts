import { MAX_CLIP_SECS, fitWindow, framesAt, measureVideo, speechWav } from "@/lib/take/clip-cut";
import { deleteBlob, getBlob, putBlob } from "@/lib/take/db";
import { readShotList } from "@/lib/take/functions";
import { blobToDataUrl, fileToJpegBlob } from "@/lib/take/images";
import { newShot, type Shot } from "@/lib/take/shots";
import { errorWords, refreshUsage } from "@/lib/take/usage";

/** Read the marked part of a saved video into shots, with a still for each one. */
export async function readShotsFromVideo(input: {
  blobId: string;
  from: number;
  to: number | null;
  character?: string;
  dropFrameIds?: (string | null)[];
}): Promise<
  | { ok: true; shots: Shot[]; seconds: number; from: number; to: number }
  | { ok: false; error: string }
> {
  try {
    const source = await getBlob(input.blobId);
    if (!source) return { ok: false, error: "That video isn’t on this device. Paste the link again." };
    const length = await measureVideo(source);
    const part = fitWindow(length, input.from, input.to ?? Math.min(length, MAX_CLIP_SECS));
    const span = part.to - part.from;
    const count = Math.min(5, Math.max(2, Math.round(span)));
    const times = Array.from({ length: count }, (_, index) => part.from + (span * (index + 0.5)) / count);
    const stills = await framesAt(source, times);
    const frames = [];
    for (const [index, still] of stills.entries()) {
      let jpeg = await fileToJpegBlob(still, 720, 0.72);
      let image = await blobToDataUrl(jpeg);
      if (image.length > 1_500_000) {
        jpeg = await fileToJpegBlob(still, 480, 0.62);
        image = await blobToDataUrl(jpeg);
      }
      frames.push({ at: times[index] ?? part.from, image });
    }
    const heard = await speechWav(source, part.from, part.to);
    let audio = "";
    if (heard) {
      audio = await blobToDataUrl(heard);
      if (audio.length > 1_500_000) audio = "";
    }
    const result = await readShotList({ data: { from: part.from, to: part.to, frames, audio } });
    if (!result.ok) return result;
    const pictures = await framesAt(
      source,
      result.shots.map((shot) => part.from + shot.at),
    );
    const shots: Shot[] = [];
    for (const [index, shot] of result.shots.entries()) {
      const picture = pictures[index];
      const frameId = picture ? crypto.randomUUID() : null;
      if (picture && frameId) await putBlob(frameId, picture);
      shots.push(
        newShot({
          character: input.character?.trim() ?? "",
          description: shot.description,
          action: shot.action,
          dialogue: shot.dialogue,
          camera: shot.camera,
          secs: shot.secs,
          frameId,
        }),
      );
    }
    const kept = new Set(shots.map((shot) => shot.frameId));
    for (const id of input.dropFrameIds ?? []) if (id && !kept.has(id)) void deleteBlob(id);
    return {
      ok: true,
      shots,
      seconds: Math.max(1, Math.min(15, Math.round(span))),
      from: part.from,
      to: part.to,
    };
  } catch (error) {
    return { ok: false, error: errorWords(error, "Couldn’t make a shot list from that video.") };
  } finally {
    void refreshUsage();
  }
}
