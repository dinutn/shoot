import { shootSensitivity } from "@/lib/take/admin";
import { onResume } from "@/lib/take/resume";
import { useEffect } from "react";
import { create } from "zustand";
import * as db from "@/lib/take/db";
import { releaseBlobUrl } from "@/components/take/blob-image";
import { fileToJpegBlob } from "@/lib/take/images";
import { seedSample } from "@/lib/take/sample";
import { isSampleSpace } from "@/lib/take/space";
import type { Frame, GrokSource, Persona, PersonaCostume, PhotoKind, Post, ReferenceImage, ScenePartId } from "@/lib/take/types";
import { viewsFor, MAX_OVERRIDE_IMAGES, PHOTO_LIMIT, emptyCostume, emptyOverrides, normalizeAperture, normalizeBustSend, normalizeCostumes, normalizeDefaults, normalizeFraming, normalizeLens, normalizeLight, normalizeNatural, normalizeOverrides, normalizePattern, normalizeRatio, normalizeShot, normalizeTime, normalizeVoices, photoKind, readBodyForm, readFrameGen, readFrameMeta, readFrameRefs, shotPictureCount } from "@/lib/take/types";

/** Default shoot name: Shoot, then the day and the time. */
export function shootTitle(when = Date.now()): string {
  const date = new Date(when);
  const day = date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return `Shoot ${day}, ${time}`;
}

/** A name the app made, so a later source can replace it. */
export function isDefaultShootTitle(title: string): boolean {
  return /^New (post|shoot)$/.test(title) || /^Shoot \d{1,2} /.test(title);
}

type Studio = {
  ready: boolean;
  personas: Persona[];
  posts: Post[];
  hydrate: () => Promise<void>;
  createPersona: (name: string, origin?: "ai" | "real") => Promise<string>;
  patchPersona: (id: string, patch: Partial<Omit<Persona, "id" | "createdAt">>) => Promise<void>;
  removePersona: (id: string) => Promise<void>;
  addPhotos: (id: string, files: File[], kind: PhotoKind) => Promise<string | null>;
  addPhotoBlobs: (
    id: string,
    items: { blob: Blob; sourceUrl?: string; view?: string }[],
    kind: PhotoKind,
  ) => Promise<string | null>;
  removePhoto: (personaId: string, photoId: string) => Promise<void>;
  setCover: (personaId: string, photoId: string) => Promise<void>;
  replacePhotoImage: (
    personaId: string,
    photoId: string,
    blob: Blob,
    cropped: boolean,
  ) => Promise<void>;
  addGrokSource: (
    id: string,
    source: {
      url: string;
      kind: GrokSource["kind"];
      seed: string;
      visualIdentity: string;
      voice: string;
      model: string;
      prompt: string;
      poster: Blob | null;
      references: { label: string; blob: Blob }[];
    },
  ) => Promise<string | null>;
  patchGrokSource: (
    personaId: string,
    sourceId: string,
    patch: Partial<Pick<GrokSource, "seed" | "visualIdentity" | "voice">>,
  ) => Promise<void>;
  removeGrokSource: (personaId: string, sourceId: string) => Promise<void>;
  createPost: () => Promise<string>;
  /** Save whole models and shoots that came from an exported file. */
  addImported: (personas: Persona[], posts: Post[]) => Promise<void>;
  patchPost: (id: string, patch: Partial<Omit<Post, "id" | "createdAt" | "references" | "frames">>) => Promise<void>;
  removePost: (id: string) => Promise<void>;
  addReferenceBlob: (
    postId: string,
    blob: Blob,
    source: ReferenceImage["source"],
    remoteUrl?: string,
  ) => Promise<void>;
  toggleReference: (postId: string, referenceId: string) => Promise<void>;
  replaceReferenceImage: (postId: string, referenceId: string, blob: Blob) => Promise<void>;
  setAllReferences: (postId: string, selected: boolean) => Promise<void>;
  removeReference: (postId: string, referenceId: string) => Promise<void>;
  addFrame: (postId: string, frame: Frame) => Promise<void>;
  patchFrame: (postId: string, frameId: string, patch: Partial<Frame>) => Promise<void>;
  removeFrame: (postId: string, frameId: string) => Promise<void>;
  setOverride: (
    postId: string,
    id: ScenePartId,
    patch: { enabled?: boolean; note?: string },
  ) => Promise<void>;
  setOverrideImage: (postId: string, id: ScenePartId, blob: Blob | null, sourceUrl?: string) => Promise<void>;
  setCostume: (
    postId: string,
    personaId: string,
    patch: { enabled?: boolean; note?: string },
  ) => Promise<void>;
  setCostumeImage: (postId: string, personaId: string, blob: Blob | null, sourceUrl?: string) => Promise<void>;
};

let queue: Promise<void> = Promise.resolve();
let hydrating = false;

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sortByRecent<T extends { updatedAt: number }>(items: T[]): T[] {
  return items.slice().sort((a, b) => b.updatedAt - a.updatedAt);
}

async function forgetBlob(id: string | null | undefined) {
  if (!id) return;
  try {
    await db.deleteBlob(id);
  } catch {
    // A missing blob should not block the edit.
  }
}

export const useStudio = create<Studio>((set, get) => ({
  ready: false,
  personas: [],
  posts: [],

  hydrate: () => {
    if (get().ready || hydrating) return Promise.resolve();
    hydrating = true;
    return enqueue(async () => {
      try {
        if (typeof indexedDB === "undefined") {
          set({ ready: true });
          return;
        }
        if (isSampleSpace() && !(await db.listPersonas()).length) await seedSample();
        const [personas, posts] = await Promise.all([db.listPersonas(), db.listPosts()]);
        set({
          personas: sortByRecent(personas.map(normalizePersona)),
          posts: sortByRecent(posts.map(normalizePost)),
          ready: true,
        });
      } catch {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        set({ ready: true });
      }
    }).finally(() => {
      hydrating = false;
    });
  },

  createPersona: (name, origin) =>
    enqueue(async () => {
      const now = Date.now();
      const persona: Persona = {
        id: crypto.randomUUID(),
        name: name.trim().slice(0, 40) || "Untitled",
        createdAt: now,
        updatedAt: now,
        photos: [],
        coverPhotoId: null,
        analysis: null,
        bodyFigureId: null,
        grokSources: [],
        voices: [],
        defaults: [],
        sex: "female",
        origin: origin === "real" ? "real" : origin === "ai" ? "ai" : "",
        shapeMode: "detected",
        chosenShape: "",
      };
      await db.putPersona(persona);
      set({ personas: sortByRecent([persona, ...get().personas]) });
      return persona.id;
    }),

  patchPersona: (id, patch) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === id);
      if (!current) return;
      const next: Persona = {
        ...current,
        ...patch,
        id: current.id,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
      };
      if (typeof next.name === "string") next.name = next.name.slice(0, 40);
      await db.putPersona(next);
      set({
        personas: sortByRecent(get().personas.map((persona) => (persona.id === id ? next : persona))),
      });
    }),

  removePersona: (id) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === id);
      if (!current) return;
      await db.deletePersonaRecord(id);
      await Promise.all(current.photos.map((photo) => forgetBlob(photo.blobId)));
      await forgetBlob(current.bodyFigureId);
      await Promise.all((current.defaults ?? []).map((item) => forgetBlob(item.blobId)));
      await Promise.all(
        (current.grokSources ?? []).flatMap((source) => [
          forgetBlob(source.posterBlobId),
          ...source.references.map((reference) => forgetBlob(reference.blobId)),
        ]),
      );
      set({ personas: get().personas.filter((persona) => persona.id !== id) });
    }),

  addPhotos: (id, files, kind) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === id);
      if (!current) return null;
      const room = roomFor(current, kind);
      if (!room) return limitNote(kind);
      const incoming = files.slice(0, room);
      const made: { blob: Blob }[] = [];
      let skipped = 0;
      for (const file of incoming) {
        try {
          made.push({ blob: await fileToJpegBlob(file, 1600, 0.86) });
        } catch {
          skipped += 1;
        }
      }
      return commitPhotos(get, set, id, kind, made, {
        overflow: files.length > room,
        skipped,
      });
    }),

  addPhotoBlobs: (id, items, kind) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === id);
      if (!current) return null;
      const room = roomFor(current, kind);
      if (!room) return limitNote(kind);
      return commitPhotos(get, set, id, kind, items.slice(0, room), {
        overflow: items.length > room,
        skipped: 0,
      });
    }),

  removePhoto: (personaId, photoId) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === personaId);
      if (!current) return;
      const photo = current.photos.find((item) => item.id === photoId);
      const photos = current.photos.filter((item) => item.id !== photoId);
      const next: Persona = {
        ...current,
        photos,
        coverPhotoId:
          current.coverPhotoId === photoId
            ? (photos.find((item) => photoKind(item) === "face")?.id ?? null)
            : current.coverPhotoId,
        updatedAt: Date.now(),
      };
      await db.putPersona(next);
      await forgetBlob(photo?.blobId);
      set({
        personas: sortByRecent(
          get().personas.map((persona) => (persona.id === personaId ? next : persona)),
        ),
      });
    }),

  replacePhotoImage: (personaId, photoId, blob, cropped) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === personaId);
      const photo = current?.photos.find((item) => item.id === photoId);
      if (!current || !photo) return;
      const blobId = crypto.randomUUID();
      await db.putBlob(blobId, blob);
      const next: Persona = {
        ...current,
        photos: current.photos.map((item) =>
          item.id === photoId ? { ...item, blobId, cropped } : item,
        ),
        updatedAt: Date.now(),
      };
      await db.putPersona(next);
      await forgetBlob(photo.blobId);
      releaseBlobUrl(photo.blobId);
      set({
        personas: sortByRecent(
          get().personas.map((persona) => (persona.id === personaId ? next : persona)),
        ),
      });
    }),

  setCover: (personaId, photoId) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === personaId);
      if (!current) return;
      const photo = current.photos.find((item) => item.id === photoId);
      if (!photo || photoKind(photo) !== "face") return;
      const next: Persona = { ...current, coverPhotoId: photoId, updatedAt: Date.now() };
      await db.putPersona(next);
      set({
        personas: sortByRecent(
          get().personas.map((persona) => (persona.id === personaId ? next : persona)),
        ),
      });
    }),

  addGrokSource: (id, source) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === id);
      if (!current) return null;
      const existing = current.grokSources ?? [];
      if (existing.length >= 4) return "Four Grok links is the limit. Remove one to add another.";
      if (existing.some((item) => item.url === source.url)) return "That Grok link is already on this person.";
      let posterBlobId: string | null = null;
      if (source.poster) {
        posterBlobId = crypto.randomUUID();
        await db.putBlob(posterBlobId, source.poster);
      }
      const references: GrokSource["references"] = [];
      for (const reference of source.references.slice(0, 7)) {
        const blobId = crypto.randomUUID();
        await db.putBlob(blobId, reference.blob);
        references.push({ id: crypto.randomUUID(), blobId, label: reference.label.slice(0, 80) || "Reference" });
      }
      const made: GrokSource = {
        id: crypto.randomUUID(),
        url: source.url,
        kind: source.kind,
        seed: source.seed.slice(0, 20),
        visualIdentity: source.visualIdentity.slice(0, 900),
        voice: source.voice.slice(0, 80),
        model: source.model.slice(0, 80),
        prompt: source.prompt.slice(0, 900),
        posterBlobId,
        references,
        addedAt: Date.now(),
      };
      const latest = get().personas.find((persona) => persona.id === id) ?? current;
      const next: Persona = {
        ...latest,
        grokSources: [...(latest.grokSources ?? []), made],
        updatedAt: Date.now(),
      };
      await db.putPersona(next);
      set({
        personas: sortByRecent(get().personas.map((persona) => (persona.id === id ? next : persona))),
      });
      return null;
    }),

  patchGrokSource: (personaId, sourceId, patch) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === personaId);
      if (!current) return;
      const next: Persona = {
        ...current,
        grokSources: (current.grokSources ?? []).map((source) =>
          source.id === sourceId
            ? {
                ...source,
                seed: patch.seed !== undefined ? patch.seed.slice(0, 20) : source.seed,
                visualIdentity:
                  patch.visualIdentity !== undefined ? patch.visualIdentity.slice(0, 900) : source.visualIdentity,
                voice: patch.voice !== undefined ? patch.voice.slice(0, 80) : source.voice,
              }
            : source,
        ),
        updatedAt: Date.now(),
      };
      await db.putPersona(next);
      set({
        personas: sortByRecent(get().personas.map((persona) => (persona.id === personaId ? next : persona))),
      });
    }),

  removeGrokSource: (personaId, sourceId) =>
    enqueue(async () => {
      const current = get().personas.find((persona) => persona.id === personaId);
      if (!current) return;
      const source = (current.grokSources ?? []).find((item) => item.id === sourceId);
      const next: Persona = {
        ...current,
        grokSources: (current.grokSources ?? []).filter((item) => item.id !== sourceId),
        updatedAt: Date.now(),
      };
      await db.putPersona(next);
      if (source) {
        await forgetBlob(source.posterBlobId);
        await Promise.all(source.references.map((reference) => forgetBlob(reference.blobId)));
      }
      set({
        personas: sortByRecent(get().personas.map((persona) => (persona.id === personaId ? next : persona))),
      });
    }),

  createPost: () =>
    enqueue(async () => {
      const now = Date.now();
      const post: Post = {
        id: crypto.randomUUID(),
        title: shootTitle(now),
        createdAt: now,
        updatedAt: now,
        instagramUrl: "",
        sourceCaption: "",
        personaId: null,
        personaIds: [],
        interaction: "reference",
        interactionTags: [],
        aspect: "3:4",
        caption: "",
        savedAt: null,
        realistic: false,
        amateur: false,
        bio: false,
        photo: false,
        light: "reference",
        lightRatio: "1:4",
        lightPattern: "loop",
        timeOfDay: "afternoon",
        naturalLight: "overcast",
        framing: "reference",
        shot: "ms",
        lens: null,
        aperture: null,
        sensitivity: null,
        bustSend: "image",
        overrides: emptyOverrides(),
        costumes: [],
        references: [],
        frames: [],
      };
      await db.putPost(post);
      set({ posts: sortByRecent([post, ...get().posts]) });
      return post.id;
    }),

  addImported: (personas, posts) =>
    enqueue(async () => {
      const people = personas.map(normalizePersona);
      const shoots = posts.map(normalizePost);
      for (const persona of people) await db.putPersona(persona);
      for (const post of shoots) await db.putPost(post);
      set({
        personas: sortByRecent([...people, ...get().personas]),
        posts: sortByRecent([...shoots, ...get().posts]),
      });
    }),

  patchPost: (id, patch) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === id);
      if (!current) return;
      const next: Post = { ...current, ...patch, id: current.id, createdAt: current.createdAt, updatedAt: Date.now() };
      if (typeof next.title === "string") next.title = next.title.trim().slice(0, 80) || shootTitle(current.createdAt);
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === id ? next : post))) });
    }),

  removePost: (id) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === id);
      if (!current) return;
      await db.deletePostRecord(id);
      const blobs = [
        ...current.references.map((reference) => reference.blobId),
        ...current.frames.map((frame) => frame.blobId),
        ...normalizeOverrides(current.overrides).map((item) => item.blobId),
        ...normalizeCostumes(current.costumes).map((item) => item.blobId),
      ];
      await Promise.all(blobs.map((blobId) => forgetBlob(blobId)));
      set({ posts: get().posts.filter((post) => post.id !== id) });
    }),

  addReferenceBlob: (postId, blob, source, remoteUrl) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      if (remoteUrl && current.references.some((reference) => reference.remoteUrl === remoteUrl)) return;
      if (current.references.length >= 20) throw new Error("Twenty reference frames is the limit.");
      const blobId = crypto.randomUUID();
      await db.putBlob(blobId, blob);
      const reference: ReferenceImage = {
        id: crypto.randomUUID(),
        blobId,
        source,
        remoteUrl,
        selected: true,
      };
      const latest = get().posts.find((post) => post.id === postId) ?? current;
      const next: Post = {
        ...latest,
        references: [...latest.references, reference],
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  toggleReference: (postId, referenceId) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const next: Post = {
        ...current,
        references: current.references.map((reference) =>
          reference.id === referenceId ? { ...reference, selected: !reference.selected } : reference,
        ),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  replaceReferenceImage: (postId, referenceId, blob) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      const reference = current?.references.find((item) => item.id === referenceId);
      if (!current || !reference) return;
      const blobId = crypto.randomUUID();
      await db.putBlob(blobId, blob);
      const next: Post = {
        ...current,
        references: current.references.map((item) =>
          item.id === referenceId ? { ...item, blobId } : item,
        ),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      await forgetBlob(reference.blobId);
      releaseBlobUrl(reference.blobId);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  setAllReferences: (postId, selected) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const next: Post = {
        ...current,
        references: current.references.map((reference) => ({ ...reference, selected })),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  removeReference: (postId, referenceId) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const reference = current.references.find((item) => item.id === referenceId);
      const next: Post = {
        ...current,
        references: current.references.filter((item) => item.id !== referenceId),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      await forgetBlob(reference?.blobId);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  addFrame: (postId, frame) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const next: Post = { ...current, frames: [...current.frames, frame], updatedAt: Date.now() };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  patchFrame: (postId, frameId, patch) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const previous = current.frames.find((frame) => frame.id === frameId);
      if (!previous) return;
      const frame: Frame = { ...previous, ...patch, id: previous.id };
      // Noting what is in a picture is not work on the shoot, so it keeps its place.
      const quiet = Object.keys(patch).every((key) => key === "tags" || key === "words");
      const next: Post = {
        ...current,
        frames: current.frames.map((item) => (item.id === frameId ? frame : item)),
        updatedAt: quiet ? current.updatedAt : Date.now(),
      };
      await db.putPost(next);
      if (patch.blobId && previous.blobId && patch.blobId !== previous.blobId) {
        await forgetBlob(previous.blobId);
      }
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  removeFrame: (postId, frameId) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const frame = current.frames.find((item) => item.id === frameId);
      const next: Post = {
        ...current,
        frames: current.frames.filter((item) => item.id !== frameId),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      await forgetBlob(frame?.blobId);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  setOverride: (postId, id, patch) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const before = shotPictureCount(normalizeOverrides(current.overrides), normalizeCostumes(current.costumes));
      const overrides = normalizeOverrides(current.overrides).map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          enabled: patch.enabled ?? item.enabled,
          note: patch.note !== undefined ? patch.note.slice(0, 400) : item.note,
        };
      });
      const after = shotPictureCount(overrides, normalizeCostumes(current.costumes));
      if (after > MAX_OVERRIDE_IMAGES && after > before) {
        throw new Error(`Only ${MAX_OVERRIDE_IMAGES} costume and override pictures can go in one shoot.`);
      }
      const next: Post = { ...current, overrides, updatedAt: Date.now() };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  setOverrideImage: (postId, id, blob, sourceUrl) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const overrides = normalizeOverrides(current.overrides);
      const previous = overrides.find((item) => item.id === id);
      if (!previous) return;
      if (blob) {
        const others = shotPictureCount(
          overrides.filter((item) => item.id !== id),
          normalizeCostumes(current.costumes),
        );
        if (others >= MAX_OVERRIDE_IMAGES) {
          throw new Error(`Only ${MAX_OVERRIDE_IMAGES} costume and override pictures can go in one shoot. Remove one first.`);
        }
      }
      let blobId: string | null = null;
      if (blob) {
        blobId = crypto.randomUUID();
        await db.putBlob(blobId, blob);
      }
      const next: Post = {
        ...current,
        overrides: overrides.map((item) =>
          item.id === id ? { ...item, enabled: blob ? true : item.enabled, blobId, sourceUrl: blob ? (sourceUrl ?? "").slice(0, 500) : "" } : item,
        ),
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      if (previous.blobId && previous.blobId !== blobId) await forgetBlob(previous.blobId);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  setCostume: (postId, personaId, patch) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const costumes = normalizeCostumes(current.costumes);
      const existing = costumes.find((item) => item.personaId === personaId) ?? emptyCostume(personaId);
      const nextCostume: PersonaCostume = {
        ...existing,
        enabled: patch.enabled ?? existing.enabled,
        note: patch.note !== undefined ? patch.note.slice(0, 400) : existing.note,
      };
      const nextList = costumes.some((item) => item.personaId === personaId)
        ? costumes.map((item) => (item.personaId === personaId ? nextCostume : item))
        : [...costumes, nextCostume];
      const before = shotPictureCount(normalizeOverrides(current.overrides), costumes);
      const after = shotPictureCount(normalizeOverrides(current.overrides), nextList);
      if (after > MAX_OVERRIDE_IMAGES && after > before) {
        throw new Error(`Only ${MAX_OVERRIDE_IMAGES} costume and override pictures can go in one shoot.`);
      }
      const next: Post = { ...current, costumes: nextList, updatedAt: Date.now() };
      await db.putPost(next);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),

  setCostumeImage: (postId, personaId, blob, sourceUrl) =>
    enqueue(async () => {
      const current = get().posts.find((post) => post.id === postId);
      if (!current) return;
      const costumes = normalizeCostumes(current.costumes);
      const previous = costumes.find((item) => item.personaId === personaId) ?? emptyCostume(personaId);
      if (blob) {
        const others = shotPictureCount(
          normalizeOverrides(current.overrides),
          costumes.filter((item) => item.personaId !== personaId),
        );
        if (others >= MAX_OVERRIDE_IMAGES) {
          throw new Error(`Only ${MAX_OVERRIDE_IMAGES} costume and override pictures can go in one shoot. Remove one first.`);
        }
      }
      let blobId: string | null = null;
      if (blob) {
        blobId = crypto.randomUUID();
        await db.putBlob(blobId, blob);
      }
      const saved: PersonaCostume = {
        ...previous,
        blobId,
        enabled: blob ? true : previous.enabled,
        sourceUrl: blob ? (sourceUrl ?? "").slice(0, 500) : "",
      };
      const next: Post = {
        ...current,
        costumes: costumes.some((item) => item.personaId === personaId)
          ? costumes.map((item) => (item.personaId === personaId ? saved : item))
          : [...costumes, saved],
        updatedAt: Date.now(),
      };
      await db.putPost(next);
      if (previous.blobId && previous.blobId !== blobId) await forgetBlob(previous.blobId);
      set({ posts: sortByRecent(get().posts.map((post) => (post.id === postId ? next : post))) });
    }),
}));

/** Load the signed-in person’s work. Waits until `open`, when their files are known. */
export function useDesk(open: boolean) {
  const hydrate = useStudio((state) => state.hydrate);
  const ready = useStudio((state) => state.ready);
  useEffect(() => {
    if (!open) return;
    void hydrate();
    return onResume(() => {
      if (!useStudio.getState().ready) void useStudio.getState().hydrate();
    });
  }, [hydrate, open]);
  return ready;
}

function normalizePersona(persona: Persona): Persona {
  const photos = (persona.photos ?? []).map((photo) => {
    const stored = photo.view || (photo as { pose?: string }).pose || "";
    const view = viewsFor(photoKind(photo)).some((item) => item.id === stored) ? stored : "";
    const next = { ...photo, kind: photoKind(photo), view: view || undefined };
    delete (next as { pose?: string }).pose;
    return next;
  });
  const faces = photos.filter((photo) => photo.kind === "face");
  const coverPhotoId = faces.some((photo) => photo.id === persona.coverPhotoId)
    ? persona.coverPhotoId
    : (faces[0]?.id ?? null);
  return {
    ...persona,
    photos,
    coverPhotoId,
    bodyFigureId: typeof persona.bodyFigureId === "string" ? persona.bodyFigureId : null,
    grokSources: persona.grokSources ?? [],
    voices: normalizeVoices(persona.voices),
    defaults: normalizeDefaults(persona.defaults),
    sex: persona.sex === "male" ? "male" : "female",
    origin: persona.origin === "ai" || persona.origin === "real" ? persona.origin : "",
    shapeMode: persona.shapeMode === "chosen" || persona.shapeMode === "custom" ? persona.shapeMode : "detected",
    chosenShape: typeof persona.chosenShape === "string" ? persona.chosenShape.slice(0, 40) : "",
    analysis: normalizeAnalysis(persona.analysis),
  };
}

function normalizeAnalysis(analysis: Persona["analysis"]): Persona["analysis"] {
  if (!analysis) return null;
  const raw = analysis as Persona["analysis"] & { castingBrief?: string; brief?: string };
  const brief =
    typeof raw?.brief === "string" && raw.brief
      ? raw.brief
      : typeof raw?.castingBrief === "string"
        ? raw.castingBrief
        : "";
  return {
    ...analysis,
    brief,
    body: analysis.body ? { ...analysis.body, form: readBodyForm(analysis.body.form) } : analysis.body,
  };
}

function normalizePost(post: Post): Post {
  return {
    ...post,
    personaId: typeof post.personaId === "string" ? post.personaId : null,
    personaIds: Array.isArray(post.personaIds)
      ? post.personaIds.filter((id): id is string => typeof id === "string" && Boolean(id)).slice(0, 2)
      : post.personaId
        ? [post.personaId]
        : [],
    interaction: typeof post.interaction === "string" && post.interaction ? post.interaction : "reference",
    interactionTags: Array.isArray(post.interactionTags)
      ? post.interactionTags.filter((tag): tag is string => typeof tag === "string" && Boolean(tag.trim())).slice(0, 6)
      : [],
    savedAt: typeof post.savedAt === "number" ? post.savedAt : null,
    realistic: post.realistic === true,
    amateur: post.amateur === true,
    bio: post.bio === true,
    photo: post.photo === true,
    light: normalizeLight(post.light),
    lightRatio: normalizeRatio(post.lightRatio),
    lightPattern: normalizePattern(post.lightPattern),
    timeOfDay: normalizeTime(post.timeOfDay),
    naturalLight: normalizeNatural(post.naturalLight, post.light),
    framing: normalizeFraming(post.framing),
    shot: normalizeShot(post.shot),
    lens: normalizeLens(post.lens),
    aperture: normalizeAperture(post.aperture),
    productOnly: post.productOnly === true,
    sensitivity: shootSensitivity(post.sensitivity),
    bustSend: normalizeBustSend(post.bustSend),
    overrides: normalizeOverrides(post.overrides),
    costumes: normalizeCostumes(post.costumes),
    references: post.references ?? [],
    frames: numberFrames(post.frames ?? []),
  };
}

function numberFrames(frames: Frame[]): Frame[] {
  const prepared = frames.map((frame) => {
    const status = frame.status as string;
    const version = typeof frame.version === "number" && frame.version > 0 ? Math.round(frame.version) : 0;
    return {
      ...frame,
      version,
      status: status === "casting" || status === "taking" ? "taking" : status === "error" ? "error" : "ready",
      meta: readFrameMeta(frame.meta),
      refs: readFrameRefs(frame.refs),
      gen: readFrameGen(frame.gen),
    } as Frame;
  });
  if (prepared.every((frame) => frame.version > 0)) return prepared;
  const order = prepared.slice().sort((a, b) => a.createdAt - b.createdAt);
  let next = prepared.reduce((max, frame) => Math.max(max, frame.version), 0);
  const assigned = new Map<string, number>();
  for (const frame of order) {
    if (frame.version > 0) assigned.set(frame.id, frame.version);
    else {
      next += 1;
      assigned.set(frame.id, next);
    }
  }
  return prepared.map((frame) => ({ ...frame, version: assigned.get(frame.id) ?? 1 }));
}

function roomFor(persona: Persona, kind: PhotoKind) {
  return Math.max(0, PHOTO_LIMIT - persona.photos.filter((photo) => photoKind(photo) === kind).length);
}

function limitNote(kind: PhotoKind) {
  return kind === "face"
    ? "Six face photos is the limit. Remove one to add another."
    : "Six body photos is the limit. Remove one to add another.";
}

async function commitPhotos(
  get: () => { personas: Persona[] },
  set: (partial: { personas: Persona[] }) => void,
  id: string,
  kind: PhotoKind,
  items: { blob: Blob; sourceUrl?: string; view?: string }[],
  extra: { overflow: boolean; skipped: number },
): Promise<string | null> {
  if (!items.length) throw new Error("Couldn’t read those photos. Use a JPEG, PNG, or a photo link.");
  const latest = get().personas.find((persona) => persona.id === id);
  if (!latest) return null;
  const made: Persona["photos"] = [];
  for (const item of items) {
    const blobId = crypto.randomUUID();
    await db.putBlob(blobId, item.blob);
    const photo: Persona["photos"][number] = { id: crypto.randomUUID(), blobId, kind };
    if (item.sourceUrl) photo.sourceUrl = item.sourceUrl;
    if (item.view) {
      photo.view = item.view;
      photo.viewBy = "person";
    }
    made.push(photo);
  }
  const next: Persona = {
    ...latest,
    photos: [...latest.photos, ...made],
    coverPhotoId: kind === "face" ? (latest.coverPhotoId ?? made[0]?.id ?? null) : latest.coverPhotoId,
    updatedAt: Date.now(),
  };
  await db.putPersona(next);
  set({
    personas: sortByRecent(get().personas.map((persona) => (persona.id === id ? next : persona))),
  });
  const notes: string[] = [];
  if (extra.overflow) {
    notes.push(kind === "face" ? "Only six face photos are kept." : "Only six body photos are kept.");
  }
  if (extra.skipped) notes.push(`${extra.skipped} photo${extra.skipped === 1 ? "" : "s"} couldn’t be read.`);
  return notes.length ? notes.join(" ") : null;
}
