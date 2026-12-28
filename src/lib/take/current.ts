import { create } from "zustand";
import type { Post } from "@/lib/take/types";

/** The shoot that Shoot, Edit and Post are working on. */
export type Step = "shoot" | "edit" | "post";

const KEY = "studio-current-shoot";

export function readStep(value: unknown): Step | undefined {
  return value === "shoot" || value === "edit" || value === "post" ? value : undefined;
}

export const useCurrentShoot = create<{ id: string; remember: (id: string) => void }>((set) => ({
  id: "",
  remember: (id) => {
    set({ id });
    try {
      sessionStorage.setItem(KEY, id);
    } catch {
      // Private browsing can refuse storage. The choice still holds until the page closes.
    }
  },
}));

/** The remembered shoot if it still exists, else the one edited last. */
export function currentShootId(posts: Post[], remembered: string): string {
  let id = remembered;
  if (!id) {
    try {
      id = sessionStorage.getItem(KEY) ?? "";
    } catch {
      id = "";
    }
  }
  return posts.some((post) => post.id === id) ? id : (posts[0]?.id ?? "");
}
