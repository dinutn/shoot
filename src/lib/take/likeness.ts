import { getBlob } from "@/lib/take/db";
import { findFaces, likeness, type FoundFace } from "@/lib/take/face-match";
import { spaceName } from "@/lib/take/space";
import { useStudio } from "@/lib/take/store";
import {
  chosenPersonaIds,
  photosOf,
  type FaceMatch,
  viewIsOpen,
  type Persona,
  type PhotoKind,
  type Post,
} from "@/lib/take/types";

/** SFace's published line between the same person and someone else. */
const SAME_PERSON = 0.363;
/** Nose offset from the middle of the eyes, in eye distances. */
const FRONT = 0.15;
const PROFILE = 0.7;
/** Smaller faces than this don't hold enough detail to compare. */
const SMALLEST = 48;
const WAIT = 45_000;

/**
 * Cosine to the percentage people see. 50% is the published line between two
 * people. 80% is where almost every pair of real photos of one person lands
 * (measured on 300 labelled pairs), so 80% means "as alike as another photo".
 */
const SCALE = [
  [0, 0],
  [SAME_PERSON, 50],
  [0.57, 80],
  [0.8, 95],
  [1, 100],
] as const;

export function toPercent(cosine: number): number {
  for (let i = 1; i < SCALE.length; i += 1) {
    const [low, from] = SCALE[i - 1]!;
    const [high, to] = SCALE[i]!;
    if (cosine <= high)
      return Math.max(0, Math.round(from + ((cosine - low) / (high - low)) * (to - from)));
  }
  return 100;
}

export const FACE_LINES = [75, 80, 85] as const;

export function faceLine(): number {
  try {
    const saved = Number(localStorage.getItem(spaceName("studio-face-line")));
    return FACE_LINES.find((line) => line === saved) ?? 80;
  } catch {
    return 80;
  }
}

export function setFaceLine(line: number): void {
  try {
    localStorage.setItem(spaceName("studio-face-line"), String(line));
  } catch {
    // Storage refused. 80 stays.
  }
}

/** Which face photos a score was measured against. It changes when they do. */
export function faceKey(persona: Persona): string {
  return photosOf(persona, "face")
    .map((photo) => photo.blobId.slice(0, 8))
    .sort()
    .join(".");
}

function soon<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("The face check took too long.")), WAIT);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

// Kept in memory only. Face prints are never saved or sent.
const seen = new Map<string, FoundFace[]>();

async function facesIn(blobId: string): Promise<FoundFace[]> {
  const known = seen.get(blobId);
  if (known) return known;
  const blob = await getBlob(blobId);
  const found = blob ? await findFaces(blob) : [];
  seen.set(blobId, found);
  return found;
}

export type PhotoProblem = "none" | "small" | "two" | "other";
export type FaceCheck = {
  /** Photos with something wrong, by photo id. */
  problems: Map<string, PhotoProblem>;
  views: ("front" | "left" | "right")[];
  usable: number;
};

/** Look at a model's face photos: is there a face, is it big enough, is it one person? */
export async function checkFaces(persona: Persona): Promise<FaceCheck> {
  return soon(
    (async () => {
      const photos = photosOf(persona, "face");
      const problems = new Map<string, PhotoProblem>();
      const read: { id: string; face: FoundFace }[] = [];
      for (const photo of photos) {
        const [face, second] = await facesIn(photo.blobId);
        if (!face) problems.set(photo.id, "none");
        else {
          if (face.width < 100) problems.set(photo.id, "small");
          if (second && second.width > face.width * 0.5) problems.set(photo.id, "two");
          if (face.width >= SMALLEST) read.push({ id: photo.id, face });
        }
      }
      // Start from the main photo and gather everyone who matches someone already in.
      const start = read.find((item) => item.id === persona.coverPhotoId) ?? read[0];
      const same = start ? [start] : [];
      let rest = read.filter((item) => item !== start);
      for (let grew = true; grew;) {
        const joined = rest.filter((item) =>
          same.some((one) => {
            const turned = Math.max(Math.abs(one.face.turn), Math.abs(item.face.turn)) > 0.35;
            return likeness(one.face.print, item.face.print) >= (turned ? 0.2 : SAME_PERSON);
          }),
        );
        same.push(...joined);
        rest = rest.filter((item) => !joined.includes(item));
        grew = joined.length > 0;
      }
      for (const item of rest) problems.set(item.id, "other");
      const views = new Set(
        same.map(({ face }) =>
          face.turn < -FRONT ? ("left" as const) : face.turn > FRONT ? ("right" as const) : "front",
        ),
      );
      return {
        problems,
        views: (["front", "left", "right"] as const).filter((view) => views.has(view)),
        usable: same.length,
      };
    })(),
  );
}

/**
 * Which way the person faces in photos nobody has marked. For a body this is
 * only a first guess from the face; Check photos reads the body itself.
 */
export async function guessViews(persona: Persona, kind: PhotoKind): Promise<Map<string, string>> {
  const views = new Map<string, string>();
  try {
    await soon(
      (async () => {
        for (const photo of photosOf(persona, kind)) {
          if (photo.view || !viewIsOpen(photo)) continue;
          const face = (await facesIn(photo.blobId))[0];
          if (!face) continue;
          const turn = Math.abs(face.turn);
          if (turn < FRONT) views.set(photo.id, "front");
          else if (kind === "body") {
            if (turn > PROFILE) views.set(photo.id, "side");
          } else
            views.set(photo.id, turn < PROFILE ? "threequarter" : face.turn < 0 ? "left" : "right");
        }
      })(),
    );
  } catch (error) {
    console.warn("[likeness]", error);
  }
  return views;
}

/**
 * Compare the faces in a finished photo with every face photo of its models.
 * Quiet on failure: a photo that can't be measured simply has no score.
 */
export async function measureFrame(postId: string, frameId: string): Promise<FaceMatch[] | null> {
  const find = () => {
    const post = useStudio.getState().posts.find((item) => item.id === postId);
    return { post, frame: post?.frames.find((item) => item.id === frameId) };
  };
  try {
    const { post, frame } = find();
    const blobId = frame?.blobId;
    if (!post || !blobId) return null;
    const people = chosenPersonaIds(post)
      .map((id) => useStudio.getState().personas.find((item) => item.id === id))
      .filter((item): item is Persona => Boolean(item) && photosOf(item!, "face").length > 0);
    if (!people.length) return null;
    const match = await soon(
      (async () => {
        const faces = (await facesIn(blobId)).filter((face) => face.width >= SMALLEST);
        const pairs: { person: Persona; face: FoundFace; cosine: number }[] = [];
        for (const person of people)
          for (const photo of photosOf(person, "face")) {
            const own = (await facesIn(photo.blobId))[0];
            if (!own) continue;
            for (const face of faces)
              pairs.push({ person, face, cosine: likeness(own.print, face.print) });
          }
        // Closest pair first, each person and each face used once.
        pairs.sort((a, b) => b.cosine - a.cosine);
        const given = new Map<Persona, { face: FoundFace; cosine: number }>();
        for (const pair of pairs) {
          if (given.has(pair.person)) continue;
          if ([...given.values()].some((item) => item.face === pair.face)) continue;
          given.set(pair.person, pair);
        }
        return people.map((person): FaceMatch => {
          const best = given.get(person);
          return {
            personaId: person.id,
            key: faceKey(person),
            score: best ? toPercent(best.cosine) : null,
          };
        });
      })(),
    );
    // It may have been shot again or removed meanwhile.
    if (find().frame?.blobId !== blobId) return null;
    await useStudio.getState().patchFrame(postId, frameId, { match });
    return match;
  } catch (error) {
    console.warn("[likeness]", error);
    return null;
  }
}

export type MeasuredFace = { score: number; count: number };

/** The middle score of this model's last five photos made with the face photos they have now. */
export function measuredFace(persona: Persona, posts: Post[]): MeasuredFace | null {
  const key = faceKey(persona);
  const scores = posts
    .flatMap((post) => post.frames)
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((frame) => frame.match ?? [])
    .filter((item) => item.personaId === persona.id && item.key === key)
    .flatMap((item) => (item.score === null ? [] : [item.score]))
    .slice(0, 5)
    .sort((a, b) => a - b);
  if (!scores.length) return null;
  const middle = scores.length / 2;
  const score =
    scores.length % 2
      ? scores[Math.floor(middle)]!
      : Math.round((scores[middle - 1]! + scores[middle]!) / 2);
  return { score, count: scores.length };
}

/** This model's finished photos with no score against the face photos they have now. */
export function unmeasured(persona: Persona, posts: Post[]): { postId: string; frameId: string }[] {
  const key = faceKey(persona);
  return posts
    .filter((post) => chosenPersonaIds(post).includes(persona.id))
    .flatMap((post) => post.frames.map((frame) => ({ postId: post.id, frame })))
    .filter(
      ({ frame }) =>
        frame.status === "ready" &&
        frame.blobId &&
        !frame.match?.some((item) => item.personaId === persona.id && item.key === key),
    )
    .sort((a, b) => b.frame.createdAt - a.frame.createdAt)
    .slice(0, 10)
    .map(({ postId, frame }) => ({ postId, frameId: frame.id }));
}

/** Why this model's face may not come out right, or "" when nothing says so. */
export async function faceWarning(persona: Persona): Promise<string> {
  const past = measuredFace(persona, useStudio.getState().posts);
  const line = faceLine();
  if (past && past.score < line)
    return `${persona.name}’s last ${past.count === 1 ? "photo" : `${past.count} photos`} came out at ${past.score}% face match. Your line is ${line}%.`;
  try {
    const check = await checkFaces(persona);
    const kinds = [...check.problems.values()];
    if (!check.usable) return `No clear face was found in ${persona.name}’s face photos.`;
    if (kinds.includes("other"))
      return `One of ${persona.name}’s face photos looks like a different person.`;
    if (kinds.includes("two"))
      return `One of ${persona.name}’s face photos has two people in it. Crop it to one.`;
    if (photosOf(persona, "face").every((photo) => check.problems.has(photo.id)))
      return `The face is too small in all of ${persona.name}’s photos. Add a closer one.`;
  } catch (error) {
    // The check couldn't load. Shoot as usual; the photo still tries to measure later.
    console.warn("[likeness]", error);
  }
  return "";
}

export function lowMatch(match: FaceMatch[] | null | undefined, line: number): FaceMatch | null {
  return (match ?? []).find((item) => item.score !== null && item.score < line) ?? null;
}
