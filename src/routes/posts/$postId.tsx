import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { OverrideCard } from "@/components/take/override-card";
import { LightPreview } from "@/components/take/light-preview";
import { BackLink, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea, TextField } from "@/components/ui/field";
import { getBlob, putBlob } from "@/lib/take/db";
import { analyzePersona, beginTake, draftCaption, fetchInstagram, pullImage, pullPublicImage, readTake, stopTake, suggestInteractions } from "@/lib/take/functions";
import { instagramTarget } from "@/lib/take/ig-parse";
import { blobToApiDataUrl, blobToDataUrl, coverOverridePerson, dataUrlToBlob, downloadBlob, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import { onResume } from "@/lib/take/resume";
import {
  ASPECTS,
  INTERACTIONS,
  MAX_OVERRIDE_IMAGES,
  MAX_PERSONAS,
  SCENE_PARTS,
  chosenPersonaIds,
  coverBlobId,
  liveOverrides,
  matchReport,
  overrideImageCount,
  shotPictureCount,
  emptyCostume,
  personaCanTake,
  photosOf,
  pickBodyPhotos,
  bodySizeLine,
  slugName,
  stampConfidence,
  nextVersion,
  versionName,
  type AspectId,
  type Frame,
  type Persona,
  type ScenePartId,
} from "@/lib/take/types";

export const Route = createFileRoute("/posts/$postId")({
  component: PostPage,
});

function frameAspect(aspect: AspectId): string {
  if (aspect === "1:1") return "aspect-square";
  if (aspect === "9:16") return "aspect-[9/16]";
  return "aspect-[3/4]";
}

function personStatus(person: Persona): string {
  if (!photosOf(person, "face").length) return "Needs a face";
  if (!photosOf(person, "body").length) return "Needs a body";
  if (!personaCanTake(person)) return "Needs a reading";
  return `Angles ${matchReport(person).face}`;
}

function identityLine(person: Persona): string {
  const face = person.analysis?.face;
  const hair = person.analysis?.hair;
  const measured = face
    ? `Shape: ${face.shape}. Eyes: ${face.eyes}. Brows: ${face.brows}. Nose: ${face.nose}. Lips: ${face.lips}. Skin: ${face.skin}. Marks: ${face.marks}. Hair: ${[hair?.length, hair?.color, hair?.style].filter(Boolean).join(" ")}.`
    : "";
  const sizes = bodySizeLine(person.analysis?.body?.form);
  const kept = (person.defaults ?? []).filter((item) => item.enabled);
  const defaults = kept.length
    ? `Always keep these on this person: ${kept.map((item) => (item.note ? `${item.name}, ${item.note}` : item.name)).join(". ")}.`
    : "";
  const parts = [measured, sizes, defaults, person.analysis?.imagePrompt ?? ""];
  for (const source of person.grokSources ?? []) {
    const line = source.visualIdentity.trim();
    if (!line || parts.some((part) => part.includes(line.slice(0, 48)))) continue;
    parts.push(line);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 1400);
}

function message(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong.";
}

function interrupted(error: unknown): boolean {
  const text = message(error);
  return /load failed|failed to fetch|network|abort|interrupted|not an object|timed out/i.test(text);
}

function shootError(error: unknown): string {
  const text = message(error);
  if (interrupted(error)) return "GEN-NET · The connection dropped before the photograph came back.";
  if (/^GEN-/.test(text)) return text;
  return `GEN-CLIENT · ${text}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const shootsInFlight = new Set<string>();

function whenActive(): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState !== "hidden") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (document.visibilityState === "hidden") return;
      document.removeEventListener("visibilitychange", done);
      window.removeEventListener("focus", done);
      resolve();
    };
    document.addEventListener("visibilitychange", done);
    window.addEventListener("focus", done);
  });
}

function PostPage() {
  const { postId } = Route.useParams();
  const ready = useStudio((state) => state.ready);
  const post = useStudio((state) => state.posts.find((item) => item.id === postId));
  if (!ready) return <p className="text-sm text-muted">Opening your desk…</p>;
  if (!post) {
    return (
      <>
        <BackLink to="/posts" label="Posts" />
        <p className="text-sm text-muted">This post isn’t on this phone.</p>
      </>
    );
  }
  return <PostStudio key={post.id} postId={post.id} />;
}

function PostStudio({ postId }: { postId: string }) {
  const navigate = useNavigate();
  const post = useStudio((state) => state.posts.find((item) => item.id === postId));
  const personas = useStudio((state) => state.personas);
  const patchPost = useStudio((state) => state.patchPost);
  const patchPersona = useStudio((state) => state.patchPersona);
  const addReferenceBlob = useStudio((state) => state.addReferenceBlob);
  const toggleReference = useStudio((state) => state.toggleReference);
  const setAllReferences = useStudio((state) => state.setAllReferences);
  const removeReference = useStudio((state) => state.removeReference);
  const addFrame = useStudio((state) => state.addFrame);
  const patchFrame = useStudio((state) => state.patchFrame);
  const removeFrame = useStudio((state) => state.removeFrame);
  const removePost = useStudio((state) => state.removePost);
  const setOverride = useStudio((state) => state.setOverride);
  const setOverrideImage = useStudio((state) => state.setOverrideImage);
  const setCostume = useStudio((state) => state.setCostume);
  const setCostumeImage = useStudio((state) => state.setCostumeImage);
  const uploadRef = useRef<HTMLInputElement>(null);
  const overrideFile = useRef<HTMLInputElement>(null);
  const overrideTarget = useRef<string | null>(null);
  const [link, setLink] = useState(post?.instagramUrl ?? "");
  const [overrideLinks, setOverrideLinks] = useState<Record<string, string>>({});
  const [linkingPart, setLinkingPart] = useState<string | null>(null);
  const [loadingLink, setLoadingLink] = useState(false);
  const [taking, setTaking] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [stack, setStack] = useState(0);
  const [busyFrame, setBusyFrame] = useState<string | null>(null);
  const [readingPair, setReadingPair] = useState(false);
  const [overrideTab, setOverrideTab] = useState<ScenePartId>("pose");
  const resumeRef = useRef<() => void>(() => undefined);
  const stopRequested = useRef(false);

  useEffect(() => {
    const kick = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      resumeRef.current();
    };
    kick();
    const stop = onResume(kick);
    const timer = window.setInterval(kick, 2000);
    return () => {
      stop();
      window.clearInterval(timer);
    };
  }, [postId]);

  if (!post) return <p className="text-sm text-muted">This post isn’t on this phone.</p>;

  const persona = personas.find((item) => item.id === post.personaId) ?? null;
  const personaIds = chosenPersonaIds(post);
  const pickedPeople = personaIds
    .map((id) => personas.find((item) => item.id === id))
    .filter((item): item is Persona => Boolean(item));
  const selected = post.references.filter((reference) => reference.selected);
  const stackFrames = post.frames.slice().sort((a, b) => a.createdAt - b.createdAt);
  const stackIndex = Math.min(stack, Math.max(0, stackFrames.length - 1));
  const currentFrame = stackFrames[stackIndex];
  const pictured = shotPictureCount(post.overrides, post.costumes ?? []);

  async function loadLink(event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = form instanceof HTMLFormElement ? form.elements.namedItem("ig-link") : null;
    const typed = field instanceof HTMLInputElement ? field.value : link;
    const url = typed.trim();
    if (!url) {
      setError("Paste an Instagram link.");
      return;
    }
    setLink(url);
    setLoadingLink(true);
    setError("");
    setNotice("");
    try {
      const result = await fetchInstagram({ data: { url } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const before = useStudio.getState().posts.find((item) => item.id === postId)?.references.length ?? 0;
      let failed = 0;
      for (const imageUrl of result.images) {
        const pulled = await pullImage({ data: { url: imageUrl } });
        if (!pulled.ok) {
          failed += 1;
          continue;
        }
        const blob = await fileToJpegBlob(dataUrlToBlob(pulled.dataUrl), 1280, 0.86);
        await addReferenceBlob(postId, blob, "instagram", imageUrl);
      }
      const after = useStudio.getState().posts.find((item) => item.id === postId)?.references.length ?? before;
      const added = after - before;
      const current = useStudio.getState().posts.find((item) => item.id === postId);
      await patchPost(postId, {
        instagramUrl: url,
        sourceCaption: result.caption || current?.sourceCaption || "",
        caption: current?.caption || result.caption || "",
        title: current && current.title !== "New post" ? current.title : result.handle || current?.title || "New post",
      });
      if (!added && !failed) setNotice("Those frames are already in this post.");
      else if (!added) setError("Those frames wouldn’t download. Upload them instead.");
      else if (failed) setNotice(`Added ${added}. ${failed} wouldn’t download.`);
      else if (result.images.length === 1) {
        setNotice("Loaded 1 frame. If this post is a carousel and the rest are missing, upload those pictures.");
      } else setNotice(`Loaded ${added} frame${added === 1 ? "" : "s"}. Tap the ones to use.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setLoadingLink(false);
    }
  }

  async function onUpload(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    setNotice("");
    let added = 0;
    let failed = 0;
    for (const file of [...list].slice(0, 20)) {
      try {
        const blob = await fileToJpegBlob(file, 1280, 0.86);
        await addReferenceBlob(postId, blob, "upload");
        added += 1;
      } catch {
        failed += 1;
      }
    }
    if (!added) setError("Couldn’t read those pictures. Use JPEG or PNG.");
    else if (failed) setNotice(`Added ${added}. ${failed} couldn’t be read.`);
  }

  async function runTake(frame: Frame, sceneBlobId: string) {
    const livePost = useStudio.getState().posts.find((item) => item.id === postId);
    const ids = chosenPersonaIds(livePost ?? { personaId: null });
    const selected = ids
      .map((id) => useStudio.getState().personas.find((item) => item.id === id))
      .filter((item): item is Persona => Boolean(item));
    if (!selected.length) {
      await patchFrame(postId, frame.id, { status: "error", error: "Choose a person." });
      return;
    }
    for (const person of selected) {
      if (!photosOf(person, "face").length) {
        await patchFrame(postId, frame.id, { status: "error", error: `Add a face photo for ${person.name}.` });
        return;
      }
      if (!photosOf(person, "body").length || !personaCanTake(person)) {
        await patchFrame(postId, frame.id, {
          status: "error",
          error: photosOf(person, "body").length
            ? `Read ${person.name} before a take.`
            : `Add a clothed body photo for ${person.name}.`,
        });
        return;
      }
    }
    const continuing = Boolean(frame.fromFrameId);
    const faceLimit = selected.length > 1 ? 1 : 3;
    const people: { name: string; imagePrompt: string; faceDataUrls: string[]; bodyDataUrl: string; bodyRefs: { dataUrl: string; view: string }[]; costumeNote: string; costumeDataUrl: string; defaults: { name: string; note: string; dataUrl: string }[] }[] = [];
    for (const person of selected) {
      const faces = photosOf(person, "face");
      const coverId = coverBlobId(person);
      const cover = faces.find((photo) => photo.blobId === coverId) ?? faces[0];
      const ordered = [cover, ...faces.filter((photo) => photo.id !== cover?.id)].filter((photo): photo is NonNullable<typeof photo> => Boolean(photo)).slice(0, faceLimit);
      const faceDataUrls: string[] = [];
      for (const photo of ordered) {
        const blob = await getBlob(photo.blobId);
        if (blob) faceDataUrls.push(await blobToApiDataUrl(blob));
      }
      if (!faceDataUrls.length) {
        await patchFrame(postId, frame.id, { status: "error", error: `The face photos for ${person.name} are missing.` });
        return;
      }
      const bodyPhotos = pickBodyPhotos(photosOf(person, "body"), selected.length > 1 ? 2 : 3);
      const bodyRefs: { dataUrl: string; view: string }[] = [];
      for (const photo of bodyPhotos) {
        const blob = await getBlob(photo.blobId);
        if (blob) bodyRefs.push({ dataUrl: await blobToApiDataUrl(blob), view: photo.view ?? "" });
      }
      if (!continuing && !bodyRefs.length) {
        await patchFrame(postId, frame.id, { status: "error", error: `Add a clothed body photo for ${person.name}.` });
        return;
      }
      const costume = (livePost?.costumes ?? []).find((item) => item.personaId === person.id && item.enabled);
      let costumeDataUrl = "";
      if (!continuing && costume?.blobId) {
        const costumeBlob = await getBlob(costume.blobId);
        if (costumeBlob) costumeDataUrl = await blobToApiDataUrl(await coverOverridePerson(costumeBlob));
      }
      const defaults: { name: string; note: string; dataUrl: string }[] = [];
      for (const item of (person.defaults ?? []).filter((entry) => entry.enabled).slice(0, 8)) {
        let dataUrl = "";
        if (item.blobId && defaults.filter((entry) => entry.dataUrl).length < 2) {
          const blob = await getBlob(item.blobId);
          if (blob) dataUrl = await blobToApiDataUrl(blob);
        }
        defaults.push({ name: item.name, note: item.note, dataUrl });
      }
      people.push({
        name: person.name,
        imagePrompt: identityLine(person),
        faceDataUrls,
        bodyDataUrl: bodyRefs[0]?.dataUrl ?? "",
        bodyRefs,
        costumeNote: continuing ? "" : (costume?.note.trim() ?? ""),
        costumeDataUrl,
        defaults,
      });
    }
    let anchorDataUrl = "";
    if (continuing) {
      const source = livePost?.frames.find((item) => item.id === frame.fromFrameId);
      const anchorBlob = source?.blobId ? await getBlob(source.blobId) : null;
      if (!anchorBlob) {
        await patchFrame(postId, frame.id, { status: "error", error: "The photograph to continue is missing." });
        return;
      }
      anchorDataUrl = await blobToApiDataUrl(anchorBlob);
    }
    const sceneBlob = continuing ? null : await getBlob(sceneBlobId);
    if (!continuing && !sceneBlob) {
      await patchFrame(postId, frame.id, { status: "error", error: "That reference is missing." });
      return;
    }
    const costumeOn = (livePost?.costumes ?? []).some((item) => item.enabled && (item.note.trim() || item.blobId));
    const overrides = continuing
      ? []
      : liveOverrides(livePost?.overrides ?? []).filter((item) => !(costumeOn && item.id === "costume"));
    if (shotPictureCount(overrides, continuing ? [] : (livePost?.costumes ?? []).filter((item) => item.enabled)) > MAX_OVERRIDE_IMAGES) {
      await patchFrame(postId, frame.id, {
        status: "error",
        error: "Only two override pictures can go with the face, the body, and the main reference.",
      });
      return;
    }
    const overridePayload: { id: ScenePartId; note: string; dataUrl?: string }[] = [];
    for (const item of overrides) {
      if (!item.blobId) {
        overridePayload.push({ id: item.id, note: item.note.trim() });
        continue;
      }
      const blob = await getBlob(item.blobId);
      if (!blob) {
        await patchFrame(postId, frame.id, {
          status: "error",
          error: `The ${item.id} picture is missing. Add it again.`,
        });
        return;
      }
      overridePayload.push({
        id: item.id,
        note: item.note.trim(),
        dataUrl: await blobToApiDataUrl(await coverOverridePerson(blob)),
      });
    }
    if (shootsInFlight.has(frame.id)) return;
    shootsInFlight.add(frame.id);
    let restart = false;
    try {
      const first = people[0];
      const payload = {
        faceDataUrls: first?.faceDataUrls ?? [],
        bodyDataUrl: first?.bodyDataUrl ?? "",
        people,
        interaction: livePost?.interaction ?? "reference",
        sceneDataUrl: sceneBlob ? await blobToApiDataUrl(sceneBlob) : "",
        anchorDataUrl,
        imagePrompt: first?.imagePrompt ?? "",
        note: frame.note,
        aspect: frame.aspect,
        overrides: overridePayload,
        realistic: livePost?.realistic === true,
        amateur: livePost?.amateur === true,
        bio: livePost?.bio === true,
        photo: livePost?.photo === true,
        light: livePost?.light ?? "reference",
        lightRatio: livePost?.lightRatio ?? "4:1",
      };
      const stored = useStudio.getState().posts.find((item) => item.id === postId)?.frames.find((item) => item.id === frame.id);
      let jobId = stored?.jobId;
      if (stopRequested.current) {
        await patchFrame(postId, frame.id, { status: "error", error: "Stopped." });
        await removeFrame(postId, frame.id);
        return;
      }
      if (!jobId) {
        jobId = crypto.randomUUID();
        await patchFrame(postId, frame.id, { jobId, status: "taking", error: undefined });
      }
      await whenActive();
      if (stopRequested.current) {
        await stopTake({ data: { jobId } }).catch(() => undefined);
        await patchFrame(postId, frame.id, { status: "error", error: "Stopped." });
        await removeFrame(postId, frame.id);
        return;
      }
      const started = await beginTake({ data: { ...payload, jobId } });
      if (stopRequested.current || (started && "stopped" in started && started.stopped)) {
        await stopTake({ data: { jobId } }).catch(() => undefined);
        await patchFrame(postId, frame.id, { status: "error", error: "Stopped." });
        await removeFrame(postId, frame.id);
        return;
      }
      if (!started?.ok || !started.jobId) throw new Error("The shoot didn’t start.");
      jobId = started.jobId;
      for (let beat = 0; beat < 160; beat += 1) {
        if (stopRequested.current) {
          await stopTake({ data: { jobId } }).catch(() => undefined);
          await patchFrame(postId, frame.id, { status: "error", error: "Stopped." });
          await removeFrame(postId, frame.id);
          return;
        }
        await whenActive();
        const status = await readTake({ data: { jobId } });
        if (stopRequested.current || (status && "status" in status && status.status === "stopped")) {
          await stopTake({ data: { jobId } }).catch(() => undefined);
          await patchFrame(postId, frame.id, { status: "error", error: "Stopped." });
          await removeFrame(postId, frame.id);
          return;
        }
        if (status && "missing" in status && status.missing) {
          restart = true;
          return;
        }
        if (status && "status" in status && status.status === "ready" && status.dataUrl) {
          const blob = await fileToJpegBlob(dataUrlToBlob(status.dataUrl), 1440, 0.9);
          const blobId = crypto.randomUUID();
          await putBlob(blobId, blob);
          await patchFrame(postId, frame.id, { status: "ready", blobId, error: undefined });
          return;
        }
        if (status && "error" in status && status.error) {
          await patchFrame(postId, frame.id, { status: "error", error: status.error });
          return;
        }
        await sleep(1000);
      }
      restart = true;
    } catch (err) {
      if (interrupted(err)) {
        await patchFrame(postId, frame.id, { status: "taking", error: undefined });
        restart = true;
        return;
      }
      await patchFrame(postId, frame.id, { status: "error", error: shootError(err) });
    } finally {
      shootsInFlight.delete(frame.id);
    }
    if (restart) {
      await sleep(1200);
      void runTake(frame, sceneBlobId);
    }
  }

  resumeRef.current = () => {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    if (!live) return;
    for (const frame of live.frames) {
      if (frame.status !== "taking") continue;
      const reference = live.references.find((item) => item.id === frame.referenceId);
      if (!reference && !frame.fromFrameId) continue;
      void runTake(frame, reference?.blobId ?? "");
    }
  };

  async function ensureReadable(personId: string): Promise<boolean> {
    const person = useStudio.getState().personas.find((item) => item.id === personId);
    if (!person) {
      setError("Choose a person.");
      return false;
    }
    const faces = photosOf(person, "face");
    const bodies = photosOf(person, "body");
    if (!faces.length) {
      setError(`Add a face photo for ${person.name}. The take uses that face only.`);
      return false;
    }
    if (!bodies.length) {
      setError(`Add a clothed body photo for ${person.name}. The take uses that body, not the person in the main reference.`);
      return false;
    }
    if (person.analysis && !person.analysis.refused && person.analysis.imagePrompt.trim()) return true;
    setProgress("Reading the person…");
    const cover = faces.find((photo) => photo.id === person.coverPhotoId) ?? faces[0];
    const facePick = cover ? [cover] : [];
    for (const photo of faces) {
      if (facePick.length >= 2) break;
      if (!facePick.some((item) => item.id === photo.id)) facePick.push(photo);
    }
    const ordered = [...facePick, ...bodies.slice(0, 2)].slice(0, 4);
    const images: string[] = [];
    let loadedFaces = 0;
    for (const photo of ordered) {
      const blob = await getBlob(photo.blobId);
      if (!blob) continue;
      images.push(await blobToApiDataUrl(blob));
      if (facePick.some((item) => item.id === photo.id)) loadedFaces += 1;
    }
    if (!images.length) {
      setError("Those photos couldn’t be read. Add them again.");
      return false;
    }
    const note = (person.grokSources ?? [])
      .map((source) => source.visualIdentity)
      .filter(Boolean)
      .join("\n")
      .slice(0, 700);
    const result = await analyzePersona({ data: { images, faceCount: loadedFaces, note } });
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    await patchPersona(person.id, { analysis: stampConfidence(result.analysis, person) });
    return true;
  }

  async function takeSelected() {
    const livePost = useStudio.getState().posts.find((item) => item.id === postId);
    if (!livePost) return;
    const ids = chosenPersonaIds(livePost);
    if (!ids.length) {
      setError("Choose a person.");
      return;
    }
    if (shotPictureCount(livePost.overrides, livePost.costumes ?? []) > MAX_OVERRIDE_IMAGES) {
      setError("Only two override pictures can go with the face, the body, and the main reference.");
      return;
    }
    const picked = livePost.references.filter((reference) => reference.selected);
    const chosen = picked.length ? picked : livePost.references;
    if (!chosen.length) {
      setError("Show frames from the Instagram link, or upload pictures.");
      return;
    }
    if (chosen.length > 6) {
      setError("Shoot up to six frames at a time.");
      return;
    }
    setTaking(true);
    setError("");
    setNotice("");
    stopRequested.current = false;
    try {
      for (const id of ids) {
        const ready = await ensureReadable(id);
        if (!ready) return;
      }
      let version = nextVersion(livePost.frames);
      for (let index = 0; index < chosen.length; index += 1) {
        if (stopRequested.current) break;
        const reference = chosen[index];
        if (!reference) continue;
        setProgress(`Shooting ${index + 1} of ${chosen.length}`);
        const frame: Frame = {
          id: crypto.randomUUID(),
          referenceId: reference.id,
          note: "",
          aspect: livePost.aspect,
          blobId: null,
          status: "taking",
          createdAt: Date.now(),
          startedAt: Date.now(),
          version,
        };
        version += 1;
        await addFrame(postId, frame);
        await runTake(frame, reference.blobId);
      }
      setNotice(stopRequested.current ? "Shoot stopped." : "New shoots are below. You can leave and come back.");
    } finally {
      setTaking(false);
      setProgress("");
    }
  }

  async function regenerate(frameId: string) {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const frame = live?.frames.find((item) => item.id === frameId);
    const reference = live?.references.find((item) => item.id === frame?.referenceId);
    if (!live || !frame || (!reference && !frame.fromFrameId)) {
      setError("That reference was removed.");
      return;
    }
    const next: Frame = {
      id: crypto.randomUUID(),
      referenceId: frame.referenceId,
      note: frame.note,
      aspect: frame.aspect,
      blobId: null,
      status: "taking",
      createdAt: Date.now(),
      startedAt: Date.now(),
      version: nextVersion(live.frames),
      fromFrameId: frame.fromFrameId,
    };
    setBusyFrame(next.id);
    setError("");
    await addFrame(postId, next);
    await runTake(next, reference?.blobId ?? "");
    setBusyFrame(null);
  }

  async function moreFrom(frameId: string, count: number) {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const source = live?.frames.find((item) => item.id === frameId);
    const total = Math.min(6, Math.max(1, Math.round(count) || 1));
    if (!live || !source) {
      setError("Use a finished photograph.");
      return;
    }
    const ids = chosenPersonaIds(live);
    if (!ids.length || !source.blobId || source.status !== "ready") {
      setError("Use a finished photograph.");
      return;
    }
    setTaking(true);
    setError("");
    setNotice("");
    stopRequested.current = false;
    try {
      for (const id of ids) {
        const ready = await ensureReadable(id);
        if (!ready) return;
      }
      let version = nextVersion(live.frames);
      for (let index = 0; index < total; index += 1) {
        if (stopRequested.current) break;
        setProgress(`Photograph ${index + 1} of ${total}`);
        const frame: Frame = {
          id: crypto.randomUUID(),
          referenceId: source.referenceId,
          fromFrameId: source.id,
          note: `Another photograph from this same photoshoot, a few minutes later. Moment ${index + 1} of ${total}. A different pose, expression, and camera angle.`,
          aspect: source.aspect,
          blobId: null,
          status: "taking",
          createdAt: Date.now(),
          startedAt: Date.now(),
          version,
        };
        version += 1;
        await addFrame(postId, frame);
        await runTake(frame, "");
      }
      setNotice(stopRequested.current ? "Shoot stopped." : "More photographs from that shoot are below.");
    } finally {
      setTaking(false);
      setProgress("");
    }
  }

  async function saveForLater(close = false) {
    await patchPost(postId, { savedAt: Date.now() });
    if (close) {
      await navigate({ to: "/posts" });
      return;
    }
    setError("");
    setNotice("Saved on this phone. Open it from Posts whenever you want to edit.");
  }

  async function onOverrideFile(id: string, list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    setError("");
    try {
      const blob = await fileToJpegBlob(file, 1280, 0.86);
      if (id.startsWith("costume:")) await setCostumeImage(postId, id.slice("costume:".length), blob);
      else await setOverrideImage(postId, id as ScenePartId, blob);
    } catch (err) {
      setError(message(err));
    }
  }

  async function onOverrideLink(id: string, event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = form instanceof HTMLFormElement ? form.elements.namedItem(`over-link-${id}`) : null;
    const raw = (field instanceof HTMLInputElement ? field.value : overrideLinks[id] ?? "").trim();
    if (!raw) {
      setError("Paste an image link for that variable.");
      return;
    }
    setLinkingPart(id);
    setError("");
    try {
      const target = instagramTarget(raw);
      let dataUrl = "";
      if (target.ok && target.type === "post") {
        const fetched = await fetchInstagram({ data: { url: raw } });
        if (!fetched.ok) {
          setError(fetched.error);
          return;
        }
        const imageUrl = fetched.images[0];
        if (!imageUrl) {
          setError("That post had no photo to use for this variable.");
          return;
        }
        const pulled = await pullImage({ data: { url: imageUrl } });
        if (!pulled.ok) {
          setError(pulled.error);
          return;
        }
        dataUrl = pulled.dataUrl;
      } else {
        const imageUrl = target.ok && target.type === "cdn" ? target.imageUrl : raw;
        const pulled =
          target.ok && target.type === "cdn"
            ? await pullImage({ data: { url: imageUrl } })
            : await pullPublicImage({ data: { url: imageUrl } });
        if (!pulled.ok) {
          setError(pulled.error);
          return;
        }
        dataUrl = pulled.dataUrl;
      }
      const blob = await fileToJpegBlob(dataUrlToBlob(dataUrl), 1280, 0.86);
      if (id.startsWith("costume:")) await setCostumeImage(postId, id.slice("costume:".length), blob, raw);
      else await setOverrideImage(postId, id as ScenePartId, blob, raw);
      setOverrideLinks((current) => ({ ...current, [id]: "" }));
    } catch (err) {
      setError(message(err));
    } finally {
      setLinkingPart(null);
    }
  }

  async function togglePart(id: ScenePartId, enabled: boolean) {
    setError("");
    try {
      await setOverride(postId, id, { enabled });
    } catch (err) {
      setError(message(err));
    }
  }

  async function toggleCostume(personaId: string, enabled: boolean) {
    setError("");
    try {
      await setCostume(postId, personaId, { enabled });
    } catch (err) {
      setError(message(err));
    }
  }

  async function writeCaption() {
    const livePost = useStudio.getState().posts.find((item) => item.id === postId);
    const livePersona = useStudio.getState().personas.find((item) => item.id === livePost?.personaId);
    if (!livePersona) {
      setError("Choose a person before drafting a caption.");
      return;
    }
    setBusyFrame("caption");
    setError("");
    try {
      const result = await draftCaption({
        data: {
          name: livePersona.name,
          brief: livePersona.analysis?.brief ?? "",
          source: livePost?.sourceCaption ?? "",
        },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await patchPost(postId, { caption: result.caption });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyFrame(null);
    }
  }

  async function copyCaption() {
    const text = post?.caption.trim() ?? "";
    if (!text) {
      setError("Write a caption first.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Caption copied. Paste it into Instagram after the pictures land.");
      setError("");
    } catch {
      setError("Couldn’t copy. Select the caption and copy it yourself.");
    }
  }

  async function downloadReady() {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const frames = (live?.frames.filter((frame) => frame.status === "ready" && frame.blobId) ?? []).slice().sort(
      (a, b) => a.createdAt - b.createdAt,
    );
    const name = slugName(live?.title || "post");
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (!frame?.blobId) continue;
      const blob = await getBlob(frame.blobId);
      if (!blob) continue;
      downloadBlob(blob, `shoot-${name}-${versionName(frame.version || index + 1)}.jpg`);
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    }
  }

  async function sharePost() {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const frames = (live?.frames.filter((frame) => frame.status === "ready" && frame.blobId) ?? []).slice().sort(
      (a, b) => a.createdAt - b.createdAt,
    );
    const files: File[] = [];
    const name = slugName(live?.title || "post");
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (!frame?.blobId) continue;
      const blob = await getBlob(frame.blobId);
      if (!blob) continue;
      files.push(new File([blob], `shoot-${name}-${versionName(frame.version || index + 1)}.jpg`, { type: "image/jpeg" }));
    }
    const text = live?.caption.trim() ?? "";
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        /* the pictures still go out */
      }
    }
    try {
      if (files.length && navigator.canShare?.({ files })) {
        await navigator.share({ files, title: live?.title || "Shoot" });
        setNotice(
          text
            ? "Instagram can take this stack as one post. The caption is copied — paste it there."
            : "Instagram can take this stack as one post.",
        );
        setError("");
        return;
      }
      if (navigator.share && text) {
        await navigator.share({ title: live?.title, text });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(message(err));
      return;
    }
    setError("This phone can’t hand a stack to Instagram. Download the photographs and add them as one carousel.");
  }

  return (
    <>
      <BackLink to="/posts" label="Posts" />
      <div className="mb-8 max-w-xl">
        <FieldLabel htmlFor="post-title" hint="Stays on this phone">
          Post
        </FieldLabel>
        <TextField
          id="post-title"
          value={post.title}
          maxLength={80}
          onChange={(event) => void patchPost(postId, { title: event.target.value })}
          onBlur={() => {
            if (!post.title.trim()) void patchPost(postId, { title: "New post" });
          }}
        />
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button variant="secondary" onClick={() => void saveForLater(false)}>
            Save
          </Button>
          <Button variant="secondary" onClick={() => void saveForLater(true)}>
            Save and close
          </Button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-faint">
          {post.savedAt
            ? "Marked saved. Leave and open it from Posts to keep editing the frames, caption, and switches."
            : "Everything you change is kept on this phone. Save marks the post to come back to."}
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div>
          <section className="mb-8">
            <h2 className="mb-1 text-lg font-medium">Main reference</h2>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              Photos from the Instagram link, or frames you upload. Selected ones are the main reference.
              Environment, costume, pose, expression, camera angle, framing, focal length, aperture, and soft or hard light come from here unless you override one.
              The face and the body never come from these frames. Only the selected persona is used.
            </p>
            <form onSubmit={(event) => void loadLink(event)} className="mb-3">
              <FieldLabel htmlFor="ig-link">Instagram link</FieldLabel>
              <div className="flex flex-col gap-2">
                <TextField
                  id="ig-link"
                  name="ig-link"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder="https://www.instagram.com/p/…"
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                />
                <Button type="submit" variant="secondary" disabled={loadingLink}>
                  {loadingLink ? "Loading frames" : "Show frames"}
                </Button>
              </div>
            </form>
            <Button variant="secondary" onClick={() => uploadRef.current?.click()}>
              Upload frames
            </Button>
            <input
              ref={uploadRef}
              className="sr-only"
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                void onUpload(event.target.files);
                event.target.value = "";
              }}
            />
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Tap a thumbnail to use it as the main reference. A carousel link loads every still.
            </p>
            {post.references.length > 0 ? (
              <div className="mt-3 flex gap-2">
                <Button variant="ghost" className="px-2" onClick={() => void setAllReferences(postId, true)}>
                  Select all
                </Button>
                <Button variant="ghost" className="px-2" onClick={() => void setAllReferences(postId, false)}>
                  Select none
                </Button>
              </div>
            ) : null}
            {post.references.length > 0 ? (
              <div className="mt-3">
                <ReferenceStack
                  references={post.references}
                  onToggle={(id) => void toggleReference(postId, id)}
                  onRemove={(id) => void removeReference(postId, id)}
                />
              </div>
            ) : null}
          </section>

          <section className="mb-8">
            <h2 className="mb-1 text-lg font-medium">People</h2>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              Tap to add up to two people. Angles is the face-likeness score: it stays low with one photo and rises when several angles of the same face are saved.
            </p>
            {personas.length === 0 ? (
              <p className="text-sm text-muted">
                <Link to="/people" className="underline">
                  Save a person
                </Link>{" "}
                before a take.
              </p>
            ) : (
              <ul className="flex gap-2 overflow-x-auto pb-1">
                {personas.map((item) => {
                  const on = personaIds.includes(item.id);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          const has = personaIds.includes(item.id);
                          const next = has
                            ? personaIds.filter((id) => id !== item.id)
                            : personaIds.length >= MAX_PERSONAS
                              ? [personaIds[0] ?? item.id, item.id]
                              : [...personaIds, item.id];
                          void patchPost(postId, { personaIds: next, personaId: next[0] ?? null });
                        }}
                        className={`flex min-h-11 w-36 items-center gap-2 rounded-lg border px-2 text-left ${
                          on ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink"
                        }`}
                      >
                        <BlobImage blobId={coverBlobId(item)} alt="" className="size-8 shrink-0 rounded-sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{item.name}</span>
                          <span className={`block truncate text-xs ${on ? "text-paper" : "text-muted"}`}>
                            {personStatus(item)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {pickedPeople.map((person) =>
              !photosOf(person, "face").length ? (
                <p key={person.id} className="mt-2 text-sm text-muted">
                  <Link to="/people/$personaId" params={{ personaId: person.id }} className="underline">
                    Add face photos
                  </Link>{" "}
                  for {person.name}. Several angles raise the score and hold a turned head.
                </p>
              ) : !photosOf(person, "body").length ? (
                <p key={person.id} className="mt-2 text-sm text-muted">
                  <Link to="/people/$personaId" params={{ personaId: person.id }} className="underline">
                    Add a clothed body photo
                  </Link>{" "}
                  for {person.name}.
                </p>
              ) : null,
            )}
            {pickedPeople.length > 1 ? (
              <div className="mt-4">
                <h3 className="mb-2 text-sm font-medium">How they relate</h3>
                <div className="flex flex-wrap gap-2">
                  {INTERACTIONS.map((item) => {
                    const on = (post.interaction || "reference") === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => void patchPost(postId, { interaction: item.id })}
                        className={`min-h-11 rounded-full border px-3 text-sm ${on ? "border-ink bg-ink text-paper" : "border-line bg-card"}`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                  {(post.interactionTags ?? []).map((tag) => {
                    const on = post.interaction === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={on}
                        onClick={() => void patchPost(postId, { interaction: tag })}
                        className={`min-h-11 rounded-full border px-3 text-sm ${on ? "border-ink bg-ink text-paper" : "border-line bg-card"}`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-2"
                  disabled={readingPair || post.references.length === 0}
                  onClick={() => {
                    const reference = post.references.find((item) => item.selected) ?? post.references[0];
                    if (!reference) return;
                    setReadingPair(true);
                    setError("");
                    void (async () => {
                      try {
                        const blob = await getBlob(reference.blobId);
                        if (!blob) throw new Error("That reference is missing.");
                        const result = await suggestInteractions({ data: { sceneDataUrl: await blobToApiDataUrl(blob) } });
                        if (!result.ok) throw new Error(result.error);
                        await patchPost(postId, { interactionTags: result.tags });
                        if (!result.tags.length) setNotice("The reference shows one person, so no pairing was suggested.");
                      } catch (err) {
                        setError(message(err));
                      } finally {
                        setReadingPair(false);
                      }
                    })();
                  }}
                >
                  {readingPair ? "Reading the reference…" : "Suggest from the reference"}
                </Button>
              </div>
            ) : null}
          </section>

          <section className="mb-8">
            <h2 className="mb-1 text-lg font-medium">Look</h2>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              These stay off until you turn them on. They change how the photograph is made, not who the person is.
            </p>
            <div className="grid gap-2">
              <LookSwitch
                label="Realistic look"
                on={post.realistic === true}
                onToggle={() => void patchPost(postId, { realistic: post.realistic !== true })}
              />
              <LookSwitch
                label="Amateur photography"
                on={post.amateur === true}
                onToggle={() => void patchPost(postId, { amateur: post.amateur !== true })}
              />
              <LookSwitch
                label="Bio realism"
                on={post.bio === true}
                onToggle={() => void patchPost(postId, { bio: post.bio !== true })}
              />
              <LookSwitch
                label="Photo realism"
                on={post.photo === true}
                onToggle={() => void patchPost(postId, { photo: post.photo !== true })}
              />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint">
              Realistic look keeps pores and uneven features. Amateur photography is a night iPhone snapshot: flash on the face, grain, a slight tilt, and a dark background. Bio realism keeps the face anatomically alive. Photo realism matches the subject to the place: the same light, the same lens, and a real depth of field, so the person is not pasted onto the background.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="mb-1 text-lg font-medium">Light</h2>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              Tap a preview to choose. Off, the first tile, keeps the light in the reference. The tiles are graded on this phone.
            </p>
            <LightPreview
              blobId={(post.references.find((item) => item.selected) ?? post.references[0])?.blobId ?? null}
              light={post.light ?? "reference"}
              ratio={post.lightRatio ?? "4:1"}
              onPick={(light) => void patchPost(postId, { light })}
              onRatio={(lightRatio) => void patchPost(postId, { light: "studio", lightRatio })}
            />
            <div className="grid gap-2">
              <LookSwitch
                label="Studio lighting"
                on={post.light === "studio"}
                onToggle={() => void patchPost(postId, { light: post.light === "studio" ? "reference" : "studio" })}
              />
              <LookSwitch
                label="Only ambient light"
                on={post.light === "ambient"}
                onToggle={() => void patchPost(postId, { light: post.light === "ambient" ? "reference" : "ambient" })}
              />
              <LookSwitch
                label="Natural directional light"
                on={post.light === "natural-soft" || post.light === "natural-hard"}
                onToggle={() =>
                  void patchPost(postId, {
                    light: post.light === "natural-soft" || post.light === "natural-hard" ? "reference" : "natural-soft",
                  })
                }
              />
            </div>
            {post.light === "natural-soft" || post.light === "natural-hard" ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Button
                  variant={post.light === "natural-soft" ? "primary" : "secondary"}
                  aria-pressed={post.light === "natural-soft"}
                  onClick={() => void patchPost(postId, { light: "natural-soft" })}
                >
                  Soft
                </Button>
                <Button
                  variant={post.light === "natural-hard" ? "primary" : "secondary"}
                  aria-pressed={post.light === "natural-hard"}
                  onClick={() => void patchPost(postId, { light: "natural-hard" })}
                >
                  Hard
                </Button>
              </div>
            ) : null}
            <p className="mt-3 text-xs leading-relaxed text-faint">
              Studio is a key, a fill, and a rim. Ambient is only the light already in the place. Natural directional is daylight from one side, soft or hard.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="mb-1 text-lg font-medium">Overrides</h2>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              Environment is shared. Costume belongs to each person. Everything else starts from the main reference. Turn a switch on only to replace that one variable. The picture or link is used for that variable alone, never for a face or a body.
            </p>
            <p className="mb-3 text-xs leading-relaxed text-faint">
              Override pictures {pictured} of {MAX_OVERRIDE_IMAGES}. The face, the body, and the main reference already use pictures a take can carry.
            </p>
            <input
              ref={overrideFile}
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={(event) => {
                const id = overrideTarget.current;
                if (id) void onOverrideFile(id, event.target.files);
                event.target.value = "";
              }}
            />
            <h3 className="mb-2 text-sm font-medium">Common environment</h3>
            <ul className="mb-6 grid gap-3">
              {SCENE_PARTS.filter((part) => part.id === "environment").map((part) => {
                const item = post.overrides.find((entry) => entry.id === part.id);
                return (
                  <OverrideCard
                    key={part.id}
                    id={part.id}
                    label="Common environment"
                    uses={part.uses}
                    enabled={Boolean(item?.enabled)}
                    note={item?.note ?? ""}
                    blobId={item?.blobId ?? null}
                    sourceUrl={item?.sourceUrl ?? ""}
                    link={overrideLinks[part.id] ?? ""}
                    linking={linkingPart === part.id}
                    onToggle={(enabled) => void togglePart(part.id, enabled)}
                    onNote={(note) => void setOverride(postId, part.id, { note }).catch((err) => setError(message(err)))}
                    onPick={() => {
                      overrideTarget.current = part.id;
                      overrideFile.current?.click();
                    }}
                    onRemove={() => void setOverrideImage(postId, part.id, null).catch((err) => setError(message(err)))}
                    onLinkChange={(value) => setOverrideLinks((current) => ({ ...current, [part.id]: value }))}
                    onLink={(event) => void onOverrideLink(part.id, event)}
                  />
                );
              })}
            </ul>
            <h3 className="mb-2 text-sm font-medium">Costume</h3>
            {pickedPeople.length === 0 ? <p className="mb-6 text-sm text-muted">Choose a person to set a costume.</p> : null}
            <ul className="mb-6 grid gap-3">
              {pickedPeople.map((person) => {
                const item = (post.costumes ?? []).find((entry) => entry.personaId === person.id) ?? emptyCostume(person.id);
                const key = `costume:${person.id}`;
                return (
                  <OverrideCard
                    key={person.id}
                    id={key}
                    label={`${person.name}’s costume`}
                    uses="this person’s clothing and costume"
                    enabled={item.enabled}
                    note={item.note}
                    blobId={item.blobId}
                    sourceUrl={item.sourceUrl}
                    link={overrideLinks[key] ?? ""}
                    linking={linkingPart === key}
                    onToggle={(enabled) => void toggleCostume(person.id, enabled)}
                    onNote={(note) => void setCostume(postId, person.id, { note }).catch((err) => setError(message(err)))}
                    onPick={() => {
                      overrideTarget.current = key;
                      overrideFile.current?.click();
                    }}
                    onRemove={() => void setCostumeImage(postId, person.id, null).catch((err) => setError(message(err)))}
                    onLinkChange={(value) => setOverrideLinks((current) => ({ ...current, [key]: value }))}
                    onLink={(event) => void onOverrideLink(key, event)}
                  />
                );
              })}
            </ul>
            <div className="mb-3 flex gap-1 overflow-x-auto pb-1">
              {SCENE_PARTS.filter((part) => part.id !== "environment" && part.id !== "costume").map((part) => {
                const item = post.overrides.find((entry) => entry.id === part.id);
                const selectedTab = overrideTab === part.id;
                return (
                  <button
                    key={part.id}
                    type="button"
                    aria-selected={selectedTab}
                    onClick={() => setOverrideTab(part.id)}
                    className={`min-h-11 shrink-0 rounded-full border px-3 text-sm ${
                      selectedTab ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink"
                    }`}
                  >
                    {part.label}
                    {item?.enabled ? " ·" : ""}
                  </button>
                );
              })}
            </div>
            <ul className="grid gap-3">
              {SCENE_PARTS.filter((part) => part.id === overrideTab).map((part) => {
                const item = post.overrides.find((entry) => entry.id === part.id);
                const on = Boolean(item?.enabled);
                return (
                  <li key={part.id} className="rounded-lg border border-line bg-card p-3">
                    <button
                      type="button"
                      aria-pressed={on}
                      className={`flex min-h-11 w-full items-center justify-between rounded-md px-3 text-left text-sm font-medium ${
                        on ? "bg-ink text-paper" : "bg-paper text-ink"
                      }`}
                      onClick={() => void togglePart(part.id, !on)}
                    >
                      <span>{part.label}</span>
                      <span>{on ? "On" : "Off"}</span>
                    </button>
                    {on ? (
                      <div className="mt-3">
                        <FieldLabel htmlFor={`over-${part.id}`}>{`Describe ${part.label.toLowerCase()}`}</FieldLabel>
                        <TextArea
                          id={`over-${part.id}`}
                          value={item?.note ?? ""}
                          maxLength={400}
                          placeholder={`Only the ${part.uses}`}
                          onChange={(event) => {
                            void setOverride(postId, part.id, { note: event.target.value }).catch((err) =>
                              setError(message(err)),
                            );
                          }}
                        />
                        <div className="mt-3 flex items-center gap-3">
                          {item?.blobId ? (
                            <BlobImage blobId={item.blobId} alt="" className="size-16 shrink-0 rounded-md" />
                          ) : (
                            <div className="flex size-16 shrink-0 items-center justify-center rounded-md bg-paper-2 text-center text-xs text-muted">
                              No picture
                            </div>
                          )}
                          <div className="flex min-w-0 flex-col gap-2">
                            <Button
                              variant="secondary"
                              onClick={() => {
                                overrideTarget.current = part.id;
                                overrideFile.current?.click();
                              }}
                            >
                              {item?.blobId ? "Replace picture" : "Add picture"}
                            </Button>
                            {item?.blobId ? (
                              <Button
                                variant="ghost"
                                onClick={() => {
                                  void setOverrideImage(postId, part.id, null).catch((err) => setError(message(err)));
                                }}
                              >
                                Remove picture
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-faint">
                          Used only for {part.uses}. Not the face, the body, the lens, or any other variable.
                        </p>
                        <form className="mt-3 flex flex-col gap-2" onSubmit={(event) => void onOverrideLink(part.id, event)}>
                          <FieldLabel htmlFor={`over-link-${part.id}`}>Reference link</FieldLabel>
                          <TextField
                            id={`over-link-${part.id}`}
                            name={`over-link-${part.id}`}
                            inputMode="url"
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            placeholder="Instagram post, or a direct image link"
                            value={overrideLinks[part.id] ?? ""}
                            onChange={(event) =>
                              setOverrideLinks((current) => ({ ...current, [part.id]: event.target.value }))
                            }
                          />
                          <Button type="submit" variant="secondary" disabled={linkingPart !== null}>
                            {linkingPart === part.id ? "Reading link" : "Use link"}
                          </Button>
                        </form>
                        {item?.sourceUrl ? (
                          <p className="mt-2 truncate text-xs text-faint">{item.sourceUrl}</p>
                        ) : null}
                        {!item?.note.trim() && !item?.blobId ? (
                          <p className="mt-2 text-xs leading-relaxed text-faint">
                            Add a description, a picture, or a link. Until then, this stays with the main reference.
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="mb-3 text-lg font-medium">Shape</h2>
            <div className="grid grid-cols-3 gap-2">
              {ASPECTS.map((aspect) => (
                <Button
                  key={aspect.id}
                  variant={post.aspect === aspect.id ? "primary" : "secondary"}
                  aria-pressed={post.aspect === aspect.id}
                  onClick={() => void patchPost(postId, { aspect: aspect.id })}
                >
                  {aspect.label}
                </Button>
              ))}
            </div>
            <Button className="mt-3" full disabled={taking} onClick={() => void takeSelected()}>
              {taking ? progress || "Shooting" : `Shoot ${selected.length || post.references.length || ""}`.trim()}
            </Button>
            {taking ? (
              <div className="mt-3">
                <ShootProgress
                  startedAt={post.frames.find((frame) => frame.status === "taking")?.startedAt}
                  label={progress || "Shooting"}
                />
                <Button
                  className="mt-3"
                  full
                  variant="secondary"
                  onClick={() => {
                    stopRequested.current = true;
                    setProgress("Stopping");
                  }}
                >
                  Stop
                </Button>
              </div>
            ) : null}
            <p className="mt-2 text-xs leading-relaxed text-faint">
              Each selected frame is a new photograph of the saved person. The main reference sets the scene only, and its face is not used. You can leave while it shoots.
            </p>
          </section>
        </div>

        <div>
          {error ? (
            <p role="alert" className="mb-4 text-sm leading-relaxed text-danger">
              {error}
            </p>
          ) : null}
          {notice ? <p className="mb-4 text-sm leading-relaxed text-muted">{notice}</p> : null}

          <section className="mb-8">
            <h2 className="mb-3 text-lg font-medium">Stack</h2>
            {stackFrames.length === 0 ? (
              <p className="text-sm text-muted">Shoot a frame to start the stack. Every photograph from this post sits here.</p>
            ) : (
              <>
                <ShootStack frames={stackFrames} index={stackIndex} onIndex={setStack} />
                {currentFrame ? (
                  <div className="mt-4">
                    <FrameCard
                      frame={currentFrame}
                      busy={busyFrame === currentFrame.id || currentFrame.status === "taking"}
                      hideImage
                      onNote={(note) => void patchFrame(postId, currentFrame.id, { note })}
                      onAspect={(aspect) => void patchFrame(postId, currentFrame.id, { aspect })}
                      onRegenerate={() => void regenerate(currentFrame.id)}
                      onDelete={() => void removeFrame(postId, currentFrame.id)}
                      onMore={(count) => void moreFrom(currentFrame.id, count)}
                      onDownload={async () => {
                        if (!currentFrame.blobId) return;
                        const blob = await getBlob(currentFrame.blobId);
                        if (blob) {
                          downloadBlob(blob, `shoot-${slugName(post.title)}-${versionName(currentFrame.version || 1)}.jpg`);
                        }
                      }}
                    />
                  </div>
                ) : null}
                <Button
                  className="mt-4"
                  full
                  disabled={!stackFrames.some((frame) => frame.status === "ready" && frame.blobId)}
                  onClick={() => void sharePost()}
                >
                  Post stack to Instagram
                </Button>
                <p className="mt-2 text-xs leading-relaxed text-faint">
                  Swipe the stack. Post sends every finished photograph, in this order, as one Instagram carousel. Paste the caption after Instagram opens.
                </p>
              </>
            )}
          </section>

          <section className="mb-8">
            <h2 className="mb-3 text-lg font-medium">Caption</h2>
            <TextArea
              value={post.caption}
              onChange={(event) => void patchPost(postId, { caption: event.target.value })}
              placeholder="Write the caption that will travel with the pictures."
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busyFrame === "caption"} onClick={() => void writeCaption()}>
                {busyFrame === "caption" ? "Drafting" : "Draft caption"}
              </Button>
              <Button variant="secondary" onClick={() => void copyCaption()}>
                Copy caption
              </Button>
            </div>
          </section>

          <Panel>
            <h2 className="font-display text-2xl tracking-tight">Caption on the stack</h2>
            <p className="mt-1 text-sm text-muted">{persona?.name || "No person yet"}</p>
            {post.caption ? (
              <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed">{post.caption}</p>
            ) : (
              <p className="mt-4 text-sm text-muted">Write a caption, then post the stack.</p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              <Button
                disabled={!stackFrames.some((frame) => frame.status === "ready" && frame.blobId)}
                onClick={() => void sharePost()}
              >
                Post stack to Instagram
              </Button>
              <Button
                variant="secondary"
                disabled={!stackFrames.some((frame) => frame.status === "ready" && frame.blobId)}
                onClick={() => void downloadReady()}
              >
                Download stack
              </Button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint">
              Instagram has to open on this phone. Shoot can’t publish into the account by itself. The caption is copied so you can paste it.
            </p>
          </Panel>

          <div className="mt-8">
            {confirmDelete ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  onClick={() => {
                    void removePost(postId).then(() => navigate({ to: "/posts" }));
                  }}
                >
                  Confirm delete
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete post
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function ReferenceStack({
  references,
  onToggle,
  onRemove,
}: {
  references: { id: string; blobId: string; selected: boolean }[];
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (!references.length) return null;

  return (
    <ul className="grid grid-cols-3 gap-2">
      {references.map((reference, slide) => (
        <li key={reference.id}>
          <button
            type="button"
            aria-pressed={reference.selected}
            className={`block w-full rounded-md ${reference.selected ? "ring-2 ring-ink" : "opacity-70"}`}
            onClick={() => onToggle(reference.id)}
          >
            <BlobImage blobId={reference.blobId} alt={`Reference ${slide + 1}`} className="aspect-[3/4] w-full rounded-sm object-cover" />
          </button>
          <button type="button" className="mt-1 text-xs text-muted" onClick={() => onRemove(reference.id)}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}

function LookSwitch({ label, on, onToggle }: { label: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={`flex min-h-11 w-full items-center justify-between rounded-md border border-line px-3 text-left text-sm font-medium ${
        on ? "bg-ink text-paper" : "bg-card text-ink"
      }`}
      onClick={onToggle}
    >
      <span>{label}</span>
      <span>{on ? "On" : "Off"}</span>
    </button>
  );
}

function ShootProgress({ startedAt, label }: { startedAt?: number; label: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = startedAt ? Math.max(0, now - startedAt) : 0;
  const steady = Math.min(1, elapsed / 55_000);
  const creep = elapsed > 55_000 ? 1 - Math.exp(-(elapsed - 55_000) / 70_000) : 0;
  const value = Math.min(96, Math.round(4 + steady * 82 + creep * 10));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3 text-sm text-muted">
        <span>{label}</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function ShootStack({
  frames,
  index,
  onIndex,
}: {
  frames: Frame[];
  index: number;
  onIndex: (index: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const fromScroll = useRef(false);

  useEffect(() => {
    if (fromScroll.current) {
      fromScroll.current = false;
      return;
    }
    const el = scroller.current;
    if (!el) return;
    const left = index * el.clientWidth;
    if (Math.abs(el.scrollLeft - left) < 4) return;
    el.scrollTo({ left, behavior: "smooth" });
  }, [index, frames.length]);

  return (
    <div>
      <div
        ref={scroller}
        className="flex snap-x snap-mandatory overflow-x-auto rounded-lg border border-line bg-paper [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(event) => {
          const el = event.currentTarget;
          const width = el.clientWidth || 1;
          const next = Math.max(0, Math.min(frames.length - 1, Math.round(el.scrollLeft / width)));
          if (next !== index) {
            fromScroll.current = true;
            onIndex(next);
          }
        }}
      >
        {frames.map((frame, slide) => (
          <div key={frame.id} className="w-full shrink-0 snap-center">
            {frame.status === "taking" ? (
              <div className={`flex ${frameAspect(frame.aspect)} items-center justify-center bg-paper-2 px-6`}>
                <div className="w-full max-w-xs">
                  <ShootProgress startedAt={frame.startedAt ?? frame.createdAt} label="Shooting" />
                </div>
              </div>
            ) : frame.blobId ? (
              <BlobImage
                blobId={frame.blobId}
                alt={`Photograph ${slide + 1} of ${frames.length}`}
                className={`${frameAspect(frame.aspect)} w-full`}
              />
            ) : (
              <div
                className={`flex ${frameAspect(frame.aspect)} items-center justify-center bg-paper-2 px-4 text-center text-sm leading-relaxed text-danger`}
              >
                {frame.error || "This photograph didn’t come back."}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <Button variant="secondary" disabled={index <= 0} onClick={() => onIndex(index - 1)}>
          Previous
        </Button>
        <p className="text-sm tabular-nums text-muted">
          {index + 1} / {frames.length}
        </p>
        <Button variant="secondary" disabled={index >= frames.length - 1} onClick={() => onIndex(index + 1)}>
          Next
        </Button>
      </div>
      {frames.length > 1 ? (
        <div className="mt-1 flex items-center justify-center">
          {frames.map((frame, slide) => (
            <button
              key={frame.id}
              type="button"
              aria-label={`Photograph ${slide + 1}`}
              aria-current={slide === index}
              className="flex h-11 w-6 items-center justify-center"
              onClick={() => onIndex(slide)}
            >
              <span className={`h-2 w-2 rounded-full ${slide === index ? "bg-ink" : "bg-line"}`} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function FrameCard({
  frame,
  busy,
  onNote,
  onAspect,
  onRegenerate,
  onDelete,
  onDownload,
  onMore,
  hideImage = false,
}: {
  frame: Frame;
  busy: boolean;
  onNote: (note: string) => void;
  onAspect: (aspect: AspectId) => void;
  onRegenerate: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onMore: (count: number) => void;
  hideImage?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [more, setMore] = useState("3");
  return (
    <div className="rounded-xl border border-line bg-card p-3">
      {hideImage ? null : frame.status === "taking" ? (
        <div className={`flex ${frameAspect(frame.aspect)} items-center justify-center rounded-lg bg-paper-2 px-6`}>
          <div className="w-full max-w-xs">
            <ShootProgress startedAt={frame.startedAt ?? frame.createdAt} label="Shooting" />
          </div>
        </div>
      ) : frame.blobId ? (
        <BlobImage blobId={frame.blobId} alt="Shoot" className={`${frameAspect(frame.aspect)} w-full rounded-lg`} />
      ) : (
        <div
          className={`flex ${frameAspect(frame.aspect)} items-center justify-center rounded-lg bg-paper-2 px-4 text-center text-sm leading-relaxed text-danger`}
        >
          {frame.error || "This shoot didn’t come back."}
        </div>
      )}
      {frame.status === "error" && frame.blobId ? <p className="mt-2 text-sm text-danger">{frame.error}</p> : null}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {ASPECTS.map((aspect) => (
          <Button
            key={aspect.id}
            variant={frame.aspect === aspect.id ? "primary" : "secondary"}
            className="px-2"
            onClick={() => onAspect(aspect.id)}
          >
            {aspect.label}
          </Button>
        ))}
      </div>
      <label className="mt-3 block text-sm font-medium" htmlFor={`note-${frame.id}`}>
        Edit note
      </label>
      <TextField
        id={`note-${frame.id}`}
        className="mt-2"
        value={frame.note}
        placeholder="A small change that doesn’t switch a whole part"
        maxLength={400}
        onChange={(event) => onNote(event.target.value)}
      />
      {frame.blobId && frame.status === "ready" ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            const count = Number(more);
            if (!Number.isFinite(count) || count < 1) return;
            onMore(count);
          }}
        >
          <FieldLabel htmlFor={`more-${frame.id}`} hint="1 to 6">
            More from this photoshoot
          </FieldLabel>
          <div className="flex gap-2">
            <TextField
              id={`more-${frame.id}`}
              type="number"
              inputMode="numeric"
              min={1}
              max={6}
              value={more}
              onChange={(event) => setMore(event.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={busy} className="shrink-0">
              Add
            </Button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-faint">
            Same person, outfit, place, and light. New poses, expressions, and angles, minutes apart.
          </p>
        </form>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={onRegenerate}>
          {busy ? "Shooting" : frame.note.trim() ? "Shoot this change" : "Shoot again"}
        </Button>
        {frame.blobId ? (
          <Button variant="secondary" onClick={onDownload}>
            Download
          </Button>
        ) : null}
        {confirm ? (
          <Button variant="danger" onClick={onDelete}>
            Confirm delete
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => setConfirm(true)}>
            Delete this photo
          </Button>
        )}
      </div>
    </div>
  );
}

