import type { Clip } from "@/lib/take/clips";

/** A clip's name, with its version once there is more than one. */
export function clipTitle(clip: Clip): string {
  return clip.version > 1 ? `${clip.name} v${clip.version}` : clip.name;
}
