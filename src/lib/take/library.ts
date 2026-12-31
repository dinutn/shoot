import { create } from "zustand";
import { SENSITIVITIES, readSensitivity } from "@/lib/take/admin";
import { loadClips, type Clip } from "@/lib/take/clips";
import { spaceName } from "@/lib/take/space";
import { clipTitle } from "@/lib/take/library-words";
import {
  BODY_SIZES,
  bustSolve,
  LIGHT_PATTERNS,
  SCENE_PARTS,
  SHOTS,
  TIMES_OF_DAY,
  liveOverrides,
  versionName,
  type Frame,
  type Persona,
  type Post,
} from "@/lib/take/types";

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
  /** Facts shown with the picture. */
  lines: { label: string; value: string; wide?: boolean }[];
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
                lines: shownLines(post, frame, personas),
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
      lines: clip.secs ? [{ label: "Length", value: `${clip.secs} sec` }] : [],
    }))
    .sort((a, b) => b.at - a.at);
}

export function photoLines(post: Post, frame: Frame, personas: Persona[]) {
  const names = new Map(personas.map((person) => [person.id, person.name]));
  const ids = post.personaIds.length ? post.personaIds : post.personaId ? [post.personaId] : [];
  const models = ids
    .map((id) => personas.find((person) => person.id === id))
    .filter((person): person is Persona => Boolean(person));
  const time = new Date(frame.createdAt).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  });
  const face = (frame.match ?? [])
    .map((item) => {
      const name = names.get(item.personaId);
      return name && item.score != null ? `${name} ${item.score}%` : "";
    })
    .filter(Boolean)
    .join(", ");
  const camera =
    post.framing === "professional"
      ? [
          SHOTS.find((shot) => shot.id === post.shot)?.label ?? "Professional",
          post.lens ? `${post.lens}mm` : "",
          post.aperture != null ? `f/${post.aperture}` : "",
        ]
          .filter(Boolean)
          .join(", ")
      : post.framing === "amateur"
        ? ["Amateur", post.lens ? `${post.lens}mm` : "", post.aperture != null ? `f/${post.aperture}` : ""]
            .filter(Boolean)
            .join(", ")
        : ["Reference", post.lens ? `${post.lens}mm` : "", post.aperture != null ? `f/${post.aperture}` : ""]
            .filter(Boolean)
            .join(", ");
  const light =
    post.light === "studio"
      ? `Studio, ${LIGHT_PATTERNS.find((item) => item.id === post.lightPattern)?.label ?? "softbox"}, ${post.lightRatio}`
      : post.light === "natural"
        ? `Natural, ${TIMES_OF_DAY.find((item) => item.id === post.timeOfDay)?.label ?? ""}, ${post.naturalLight === "hard" ? "hard" : "overcast"}`
        : "Reference";
  const bodies = models.flatMap((person) => {
    if (person.origin === "real") {
      const height = person.analysis?.stature.heightCm;
      const weight = person.analysis?.stature.weightKg;
      const value = [height ? `${height} cm` : "", weight ? `${weight} kg` : ""].filter(Boolean).join(", ");
      return value
        ? [{ label: models.length > 1 ? `${person.name} body` : "Body", value, wide: true }]
        : [];
    }
    const form = person.analysis?.body?.form;
    if (!form) return [];
    const sex = person.sex === "male" ? "male" : "female";
    const sizes = BODY_SIZES.map((size) => {
      const name = size.id === "chest" && sex === "male" ? "Chest" : size.id === "glute" ? "Glute size" : size.label;
      return `${name} ${form[size.id].toFixed(2)}`;
    }).join(", ");
    const glute = form.gluteShape ? `glute ${form.gluteShape}` : "";
    const model = sex === "female" ? bustSolve(form.chest, form.bustShape, form.cup) : null;
    const who = models.length > 1 ? `${person.name} ` : "";
    return [
      {
        label: models.length > 1 ? `${person.name} body` : "Body",
        value: [sizes, glute].filter(Boolean).join(". "),
        wide: true,
      },
      model
        ? {
            label: `${who}Bust shape`,
            value:
              model.side > 0
                ? `${model.shape}. Her left side is one cup fuller. S=${model.side.toFixed(2)}`
                : model.shape,
            wide: true,
          }
        : null,
      model
        ? {
            label: `${who}Bust size`,
            value: `Cup ${model.cup}, ${model.inches.toFixed(2)} in over the band. Width ${model.width.toFixed(2)}. Projects ${model.forward.toFixed(2)}. Points ${(model.gap * model.width).toFixed(2)} apart. Fullest line ${Math.round(model.apex * 100)}% down.`,
            wide: true,
          }
        : null,
      model
        ? {
            label: `${who}Bust curve`,
            value: `A=${model.apex.toFixed(2)} Ru=${model.ru.toFixed(2)} Rl=${model.rl.toFixed(2)} G=${model.gap.toFixed(2)} S=${model.side.toFixed(2)}`,
            wide: true,
          }
        : null,
    ].filter((line): line is { label: string; value: string; wide: boolean } => Boolean(line));
  });
  const parts = [
    ...liveOverrides(post.overrides).map((part) => ({
      label: SCENE_PARTS.find((item) => item.id === part.id)?.label ?? part.id,
      value: part.note.trim() || "Picture",
      wide: true,
    })),
    ...(post.costumes ?? [])
      .filter((item) => item.enabled && (item.note.trim() || item.blobId))
      .map((item) => ({
        label: names.get(item.personaId) ? `${names.get(item.personaId)} costume` : "Costume",
        value: item.note.trim() || "Picture",
        wide: true,
      })),
  ];
  const level = post.sensitivity ?? readSensitivity();
  const levelName = SENSITIVITIES.find((item) => item.id === level)?.label ?? "Off";
  return [
    { label: "Time", value: time },
    { label: "Frame", value: `${versionName(frame.version)} · ${frame.aspect}` },
    face ? { label: "Face", value: face, wide: true } : null,
    ...bodies,
    ...parts,
    { label: "Camera", value: camera, wide: true },
    { label: "Light", value: light, wide: true },
    { label: "Bust reference", value: post.bustSend === "prompt" ? "Prompt" : "Diagram" },
    {
      label: "Sensitivity",
      value: post.sensitivity ? levelName : `Account, ${levelName}`,
      wide: true,
    },
    frame.note.trim() ? { label: "Note", value: frame.note.trim(), wide: true } : null,
  ].filter((line): line is { label: string; value: string; wide?: boolean } => Boolean(line));
}

/** The face score can arrive after the shot. Everything else stays as it was shot. */
function withFace(lines: { label: string; value: string; wide?: boolean }[], frame: Frame, personas: Persona[]) {
  const names = new Map(personas.map((person) => [person.id, person.name]));
  const face = (frame.match ?? [])
    .map((item) => {
      const name = names.get(item.personaId);
      return name && item.score != null ? `${name} ${item.score}%` : "";
    })
    .filter(Boolean)
    .join(", ");
  const rest = lines.filter((line) => line.label !== "Face");
  if (!face) return rest;
  const at = rest.findIndex((line) => line.label === "Frame");
  const next = [...rest];
  next.splice(at + 1, 0, { label: "Face", value: face, wide: true });
  return next;
}

function shownLines(post: Post, frame: Frame, personas: Persona[]) {
  const stored = frame.meta?.length ? frame.meta : photoLines(post, frame, personas);
  return withFace(stored, frame, personas);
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
