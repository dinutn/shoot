import { clipStacks, loadClips, saveClips, type Clip } from "@/lib/take/clips";
import { deleteBlob, getBlob, putBlob } from "@/lib/take/db";
import { shootTitle, useStudio } from "@/lib/take/store";
import { chosenPersonaIds, coverBlobId, type Persona, type Post } from "@/lib/take/types";

/**
 * One file that carries models, shoots and videos from one account to another.
 *
 * Eight marker bytes, the length of the list as four bytes, the list as JSON,
 * then every picture, sound and video one after another in the list's order.
 */
const MARK = "STUDIOv1";
const HEAD = 12;
const MAX_CLIPS = 24;
const PICTURE_KEYS = /(blobId|thumbId|bodyFigureId)$/i;
const TYPES = /^(image\/(jpeg|png|webp|gif|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/;

export type Pick = { personaIds: string[]; postIds: string[]; stackIds: string[] };

export type Parcel = {
  personas: Persona[];
  posts: Post[];
  clips: Clip[];
  files: { id: string; type: string; from: number; size: number }[];
  file: Blob;
};

export type Row = {
  id: string;
  kind: "model" | "shoot" | "video";
  name: string;
  detail: string;
  thumbId: string | null;
};

const many = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What can be exported, or what a file holds, as lines to tick. */
export function rowsOf(personas: Persona[], posts: Post[], clips: Clip[]): Row[] {
  return [
    ...personas.map((persona): Row => ({
      id: persona.id,
      kind: "model",
      name: persona.name,
      detail: many(persona.photos.length, "photo"),
      thumbId: coverBlobId(persona),
    })),
    ...posts
      .filter((post) => post.references.length || post.frames.some((frame) => frame.blobId))
      .map((post): Row => {
        const photos = post.frames.filter((frame) => frame.status === "ready" && frame.blobId);
        return {
          id: post.id,
          kind: "shoot",
          name: post.title,
          detail: photos.length
            ? many(photos.length, "photo")
            : many(post.references.length, "reference"),
          thumbId: photos[0]?.blobId ?? post.references[0]?.blobId ?? null,
        };
      }),
    ...clipStacks(clips.filter((clip) => clip.status === "ready" && clip.blobId)).map(
      (stack): Row => ({
        id: stack[0]?.stackId ?? "",
        kind: "video",
        name: stack[0]?.name ?? "Clip",
        detail: many(stack.length, "version"),
        thumbId: stack[stack.length - 1]?.thumbId ?? null,
      }),
    ),
  ];
}

/** Every stored picture, sound or video named anywhere inside `value`. */
function fileIds(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) fileIds(item, found);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string" && item && PICTURE_KEYS.test(key)) found.add(item);
      else fileIds(item, found);
    }
  return found;
}

/** The same thing with stored files renamed. A file with no new name is taken out. */
function renamed<T>(value: T, names: Map<string, string>): T {
  if (Array.isArray(value)) return value.map((item) => renamed(item, names)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" && item && PICTURE_KEYS.test(key)
        ? (names.get(item) ?? null)
        : renamed(item, names),
    ]),
  ) as T;
}

/** A shoot as it travels: finished photos only, and nothing that was still being made. */
function settled(post: Post): Post {
  return {
    ...post,
    frames: (post.frames ?? [])
      .filter((frame) => frame.status === "ready" && frame.blobId)
      .map((frame) => ({ ...frame, jobId: undefined, error: undefined })),
  };
}

/** The models that shoots need, whether or not they were ticked. */
export function withModels(pick: Pick): Pick {
  const { posts, personas } = useStudio.getState();
  const needed = posts
    .filter((post) => pick.postIds.includes(post.id))
    .flatMap((post) => chosenPersonaIds(post))
    .filter((id) => personas.some((persona) => persona.id === id));
  return { ...pick, personaIds: [...new Set([...pick.personaIds, ...needed])] };
}

export async function packFile(chosen: Pick): Promise<Blob> {
  const pick = withModels(chosen);
  const state = useStudio.getState();
  const personas = state.personas.filter((persona) => pick.personaIds.includes(persona.id));
  const posts = state.posts.filter((post) => pick.postIds.includes(post.id)).map(settled);
  const clips = loadClips().filter(
    (clip) => clip.status === "ready" && clip.blobId && pick.stackIds.includes(clip.stackId),
  );
  if (!personas.length && !posts.length && !clips.length) throw new Error("Tick something first.");
  const files: { id: string; type: string; size: number }[] = [];
  const parts: Blob[] = [];
  for (const id of fileIds([personas, posts, clips])) {
    const blob = await getBlob(id);
    if (!blob) continue;
    files.push({ id, type: blob.type, size: blob.size });
    parts.push(blob);
  }
  const list = new TextEncoder().encode(
    JSON.stringify({ made: Date.now(), personas, posts, clips, files }),
  );
  const head = new Uint8Array(HEAD);
  head.set(new TextEncoder().encode(MARK));
  new DataView(head.buffer).setUint32(8, list.byteLength);
  return new Blob([head, list, ...parts], { type: "application/octet-stream" });
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/.test(value);

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && isId(item.id))
    : [];

const lists = (value: Record<string, unknown>, keys: string[]) =>
  keys.every((key) => value[key] === undefined || Array.isArray(value[key]));

/** Open a file made by `packFile`. Nothing is saved yet. */
export async function openFile(file: Blob): Promise<Parcel> {
  const head = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
  if (head.byteLength < HEAD || new TextDecoder().decode(head.slice(0, 8)) !== MARK)
    throw new Error("That isn’t a file exported from STUDIO.");
  const length = new DataView(head.buffer).getUint32(8);
  if (HEAD + length > file.size) throw new Error("That file is incomplete. Export it again.");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await file.slice(HEAD, HEAD + length).text()) as Record<string, unknown>;
  } catch {
    throw new Error("That file is damaged. Export it again.");
  }
  let from = HEAD + length;
  const files: Parcel["files"] = [];
  for (const item of records(raw.files)) {
    const size = Number(item.size);
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error("That file is damaged. Export it again.");
    const type = typeof item.type === "string" ? (item.type.split(";")[0] ?? "") : "";
    files.push({
      id: item.id as string,
      // Anything else still plays or shows, but can never open as a page.
      type: TYPES.test(type) ? type : "application/octet-stream",
      from,
      size,
    });
    from += size;
  }
  if (from !== file.size) throw new Error("That file is incomplete. Export it again.");

  const here = new Map(files.map((item) => [item.id, item.id]));
  const tidy = <T>(items: Record<string, unknown>[]) => renamed(items, here) as unknown as T[];
  const withFile = <T extends { blobId?: string | null }>(items: T[] | undefined) =>
    (items ?? []).filter((item) => item && typeof item === "object" && item.blobId);
  const personas = tidy<Persona>(
    records(raw.personas).filter((item) =>
      lists(item, ["photos", "voices", "defaults", "grokSources"]),
    ),
  ).map((persona) => ({
    ...persona,
    name: String(persona.name || "Untitled").slice(0, 40),
    photos: withFile(persona.photos),
    voices: withFile(persona.voices),
  }));
  const posts = tidy<Post>(
    records(raw.posts).filter((item) =>
      lists(item, ["frames", "references", "overrides", "costumes", "personaIds", "mentions"]),
    ),
  ).map((post) => {
    const next = settled(post);
    return {
      ...next,
      title: String(post.title || shootTitle(typeof post.createdAt === "number" ? post.createdAt : Date.now())).slice(0, 80),
      caption: String(post.caption ?? ""),
      sourceCaption: String(post.sourceCaption ?? ""),
      references: withFile(post.references),
      overrides: post.overrides ?? [],
      costumes: post.costumes ?? [],
    };
  });
  const clips = tidy<Clip>(records(raw.clips)).filter(
    (clip) => clip.blobId && clip.status === "ready" && isId(clip.stackId),
  );
  if (!personas.length && !posts.length && !clips.length)
    throw new Error("There’s nothing in that file to add.");
  return { personas, posts, clips, files, file };
}

/** Lines of this file that this account already has. */
export function alreadyHere(parcel: Parcel): Set<string> {
  const { personas, posts } = useStudio.getState();
  const clips = loadClips();
  return new Set([
    ...parcel.personas
      .filter((item) => personas.some((one) => one.id === item.id))
      .map((i) => i.id),
    ...parcel.posts.filter((item) => posts.some((one) => one.id === item.id)).map((i) => i.id),
    ...parcel.clips
      .filter((item) => clips.some((one) => one.stackId === item.stackId))
      .map((i) => i.stackId),
  ]);
}

/**
 * Save the ticked lines into this account. Nothing already here is changed:
 * something this account already has comes in as a copy.
 */
export async function addParcel(parcel: Parcel, chosen: Pick): Promise<{ skippedVideos: number }> {
  const here = alreadyHere(parcel);
  const fresh = (id: string) => (here.has(id) ? crypto.randomUUID() : id);
  const copyName = (id: string, name: string, limit: number) =>
    here.has(id) ? `${name.slice(0, limit - 7)} (copy)` : name;

  // A shoot brings its models along unless this account has them.
  const needed = parcel.posts
    .filter((post) => chosen.postIds.includes(post.id))
    .flatMap((post) => chosenPersonaIds(post))
    .filter((id) => !here.has(id));
  const personaIds = new Set([...chosen.personaIds, ...needed]);
  const picked = parcel.personas.filter((persona) => personaIds.has(persona.id));
  const newIds = new Map(picked.map((persona) => [persona.id, fresh(persona.id)]));
  const known = useStudio.getState().personas.map((persona) => persona.id);

  const kept = loadClips();
  const stacks = new Map(chosen.stackIds.map((id) => [id, fresh(id)]));
  const wanted = parcel.clips.filter((clip) => stacks.has(clip.stackId));
  const videos = wanted.slice(0, Math.max(0, MAX_CLIPS - kept.length));

  const saved: string[] = [];
  /** Store what one record uses, under names of its own so nothing is shared. */
  const store = async <T>(record: T): Promise<T> => {
    const names = new Map<string, string>();
    for (const id of fileIds(record)) {
      const item = parcel.files.find((entry) => entry.id === id);
      if (!item) continue;
      const name = (await getBlob(id)) ? crypto.randomUUID() : id;
      // Read it now: a slice of a picked file can stop working once the file moves.
      const bytes = await parcel.file.slice(item.from, item.from + item.size).arrayBuffer();
      await putBlob(name, new Blob([bytes], { type: item.type }));
      saved.push(name);
      names.set(id, name);
    }
    return renamed(record, names);
  };

  /** A copy's photos and references get ids of their own, since the Gallery goes by them. */
  const own = (post: Post, copy: boolean): Post => {
    if (!copy) return post;
    const ids = new Map(
      [...post.frames, ...post.references].map((item) => [item.id, crypto.randomUUID()]),
    );
    const name = (id: string) => ids.get(id) ?? id;
    return {
      ...post,
      references: post.references.map((item) => ({ ...item, id: name(item.id) })),
      frames: post.frames.map((frame) => ({
        ...frame,
        id: name(frame.id),
        referenceId: name(frame.referenceId),
        fromFrameId: frame.fromFrameId && name(frame.fromFrameId),
      })),
    };
  };

  try {
    const now = Date.now();
    const personas: Persona[] = [];
    for (const persona of picked)
      personas.push({
        ...(await store(persona)),
        id: newIds.get(persona.id) ?? persona.id,
        name: copyName(persona.id, persona.name, 40),
        updatedAt: now,
      });
    const link = (id: string) => newIds.get(id) ?? (known.includes(id) ? id : "");
    const posts: Post[] = [];
    for (const post of parcel.posts.filter((item) => chosen.postIds.includes(item.id))) {
      const next = own(await store(post), here.has(post.id));
      const ids = chosenPersonaIds(post).map(link).filter(Boolean);
      posts.push({
        ...next,
        id: fresh(post.id),
        title: copyName(post.id, post.title, 80),
        personaIds: ids,
        personaId: ids[0] ?? null,
        costumes: next.costumes.flatMap((item) => {
          const personaId = link(item.personaId);
          return personaId ? [{ ...item, personaId }] : [];
        }),
        frames: next.frames.map((frame) => ({
          ...frame,
          match: frame.match?.flatMap((item) => {
            const personaId = link(item.personaId);
            return personaId ? [{ ...item, personaId }] : [];
          }),
        })),
        updatedAt: now,
        // Saved shoots are the ones listed under New shoot, where people look for them.
        savedAt: post.savedAt ?? now,
      });
    }
    const clips: Clip[] = [];
    for (const clip of videos)
      clips.push({
        ...(await store(clip)),
        id: here.has(clip.stackId) ? crypto.randomUUID() : clip.id,
        stackId: stacks.get(clip.stackId) ?? clip.stackId,
        name: copyName(clip.stackId, clip.name, 80),
      });
    await useStudio.getState().addImported(personas, posts);
    if (clips.length) saveClips([...clips, ...loadClips()]);
  } catch (error) {
    await Promise.all(saved.map((id) => deleteBlob(id).catch(() => undefined)));
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      throw new Error("There isn’t enough space on this device for that.");
    throw error;
  }
  return { skippedVideos: wanted.length - videos.length };
}

export function sizeWords(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}
