import { getBlob } from "@/lib/take/db";
import { readPhotograph, tagPhoto } from "@/lib/take/functions";
import { blobToDataUrl, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";

const reading = new Set<string>();

/** Replace the details card with a reading of the finished photograph. */
export async function readShotDetails(postId: string, frameId: string): Promise<boolean> {
  const find = () =>
    useStudio
      .getState()
      .posts.find((post) => post.id === postId)
      ?.frames.find((frame) => frame.id === frameId);
  const blobId = find()?.blobId;
  if (!blobId) return false;
  const key = `${postId}:${frameId}:${blobId}`;
  if (reading.has(key)) return false;
  reading.add(key);
  try {
    const blob = await getBlob(blobId);
    if (!blob) return false;
    const image = await blobToDataUrl(await fileToJpegBlob(blob, 768, 0.72));
    const result = await readPhotograph({ data: { image } });
    const frame = find();
    if (!frame || frame.blobId !== blobId) return false;
    const kept = (frame.meta ?? []).filter(
      (item) => item.label === "Time" || item.label === "Frame" || item.label === "Note",
    );
    const lines = result.ok
      ? result.lines
      : [{ label: "Photograph", value: "Couldn’t read this photograph.", wide: true as const }];
    await useStudio.getState().patchFrame(postId, frameId, { meta: [...kept, ...lines] });
    return result.ok;
  } catch {
    return false;
  } finally {
    reading.delete(key);
  }
}

/** Note what is in a photo, for Gallery search. Quiet on failure; returns whether it worked. */
export async function readTags(postId: string, frameId: string): Promise<boolean> {
  try {
    const find = () =>
      useStudio
        .getState()
        .posts.find((post) => post.id === postId)
        ?.frames.find((frame) => frame.id === frameId);
    const blobId = find()?.blobId;
    const blob = blobId ? await getBlob(blobId) : null;
    if (!blob) return false;
    const image = await blobToDataUrl(await fileToJpegBlob(blob, 512, 0.6));
    const result = await tagPhoto({ data: { image } });
    // The photo may have been shot again or removed while it was being read.
    if (!result.ok || find()?.blobId !== blobId) return false;
    await useStudio
      .getState()
      .patchFrame(postId, frameId, { tags: result.tags, words: result.words });
    return true;
  } catch {
    return false;
  }
}
