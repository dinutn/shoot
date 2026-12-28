import { create } from "zustand";
import { loadClips, type Clip } from "@/lib/take/clips";
import { spaceName } from "@/lib/take/space";
import { clipTitle } from "@/lib/take/library-words";
import type { Persona, Post } from "@/lib/take/types";

export { clipTitle };

/** One photo or video in the Gallery, with everything it can be found by. */
export type Item = {
  id: string;
  kind: "photo" | "video";
  blobId: string;
  thumbId: string | null;
  /** The shoot a photo came from, or the clip's own stack. */
  groupId: string;
  title: string;
  at: number;
  secs?: number;
  people: string[];
  tags: string[];
  /** More words to search by, not shown. */
  also: string;
  read: boolean;
};

const list = (values: (string | undefined)[]) => [
  ...new Set(values.map((value) => (value ?? "").trim()).filter(Boolean)),
];

export function photoItems(posts: Post[], personas: Persona[]): Item[] {
  return posts
    .flatMap((post) => {
      const ids = post.personaIds.length ? post.personaIds : post.personaId ? [post.personaId] : [];
      const people = list(ids.map((id) => personas.find((person) => person.id === id)?.name));
      const words = [
        post.caption,
        post.sourceCaption,
        ...post.overrides.filter((item) => item.enabled).map((item) => item.note),
        ...(post.costumes ?? []).filter((item) => item.enabled).map((item) => item.note),
      ].join(" ");
      return post.frames.flatMap((frame): Item[] =>
        frame.status === "ready" && frame.blobId
          ? [
              {
                id: frame.id,
                kind: "photo",
                blobId: frame.blobId,
                thumbId: frame.blobId,
                groupId: post.id,
                title: post.title,
                at: frame.createdAt,
                people,
                tags: list(frame.tags ?? []),
                also: `${words} ${frame.note} ${frame.words ?? ""}`,
                read: Boolean(frame.tags),
              },
            ]
          : [],
      );
    })
    .sort((a, b) => b.at - a.at);
}

export function videoItems(clips: Clip[]): Item[] {
  return clips
    .filter((clip) => clip.status === "ready" && clip.blobId)
    .map((clip): Item => ({
      id: clip.id,
      kind: "video",
      blobId: clip.blobId as string,
      thumbId: clip.thumbId,
      groupId: clip.stackId || clip.id,
      title: clipTitle(clip),
      at: clip.createdAt,
      secs: clip.secs,
      people: list(clip.people ?? []),
      tags: [],
      also: `${clip.prompt} ${clip.caption ?? ""}`,
      read: true,
    }))
    .sort((a, b) => b.at - a.at);
}

const SKIP = new Set(
  "a an the in on at of with and by from my me show find photo photos picture pictures image images video videos wearing holding".split(
    " ",
  ),
);
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const stem = (word: string) => (word.length > 3 ? word.replace(/s$/, "") : word);

export function dayName(at: number): string {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const ago = Math.round((day(Date.now()) - day(at)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return new Date(at).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Every word has to match, so "Ananya in a saree" finds pictures with both. */
export function matches(item: Item, query: string): boolean {
  const asked = wordsOf(query).filter((word) => !SKIP.has(word));
  if (!asked.length) return true;
  const have = wordsOf(
    [...item.people, ...item.tags, item.title, dayName(item.at), item.also].join(" "),
  );
  return asked.every((word) => have.some((known) => known.startsWith(stem(word))));
}

/* Favourites and captions, kept beside the pictures */

const FAVOURITES = "studio-favourites";
const CAPTIONS = "studio-captions";

function read<T>(key: string, empty: T): T {
  try {
    const raw = localStorage.getItem(spaceName(key));
    return raw ? (JSON.parse(raw) as T) : empty;
  } catch {
    return empty;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(spaceName(key), JSON.stringify(value));
  } catch {
    // Storage refused. The choice holds until the page closes.
  }
}

export const useFavourites = create<{
  ids: string[];
  open: () => void;
  set: (ids: string[], on: boolean) => void;
}>((set, get) => ({
  ids: [],
  open: () => set({ ids: read<string[]>(FAVOURITES, []) }),
  set: (ids, on) => {
    const rest = get().ids.filter((id) => !ids.includes(id));
    const next = on ? [...rest, ...ids] : rest;
    set({ ids: next });
    write(FAVOURITES, next);
  },
}));

export type Draft = { caption: string; tags: string[] };

/** What was typed for a post made from the Gallery or from a clip. */
export function readDraft(key: string): Draft {
  return read<Record<string, Draft>>(CAPTIONS, {})[key] ?? { caption: "", tags: [] };
}
export function writeDraft(key: string, draft: Draft) {
  const all = read<Record<string, Draft>>(CAPTIONS, {});
  delete all[key];
  write(CAPTIONS, Object.fromEntries([...Object.entries(all).slice(-29), [key, draft]]));
}

export function latestReadyClip(): string {
  return videoItems(loadClips())[0]?.id ?? "";
}
