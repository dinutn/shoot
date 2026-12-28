import { getBlob } from "@/lib/take/db";
import { tagPhoto } from "@/lib/take/functions";
import { blobToDataUrl, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";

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
