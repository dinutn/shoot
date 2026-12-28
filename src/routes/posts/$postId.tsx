import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { OverrideCard } from "@/components/take/override-card";
import { ExportSheet } from "@/components/take/transfer";
import { PhotoPicker, type LinkPhoto } from "@/components/take/photo-picker";
import { CropScreen } from "@/components/take/crop-image";
import { LightPreview } from "@/components/take/light-preview";
import { ArrowIcon, CrossIcon, MinusIcon, PlusIcon, TickIcon } from "@/components/take/icons";
import {
  Choice,
  ConfirmBox,
  Fold,
  Lightbox,
  LinkField,
  Sheet,
  Switch,
  UndoBar,
  lightboxButton,
  useUndo,
} from "@/components/take/parts";
import { BackButton, BackLink, Label, PageTitle, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { TextArea, TextField } from "@/components/ui/field";
import { getBlob, putBlob } from "@/lib/take/db";
import {
  analyzePersona,
  beginTake,
  draftCaption,
  fetchInstagram,
  pullImage,
  pullPublicImage,
  readTake,
  stopTake,
  suggestInteractions,
} from "@/lib/take/functions";
import { instagramTarget, isInstagramHost } from "@/lib/take/ig-parse";
import {
  blobToApiDataUrl,
  viewSheet,
  blobToDataUrl,
  coverOverridePerson,
  dataUrlToBlob,
  downloadBlob,
  fileToJpegBlob,
} from "@/lib/take/images";
import { readStep, useCurrentShoot, type Step, useKind } from "@/lib/take/current";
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
  shotPictureCount,
  emptyCostume,
  personaCanTake,
  photosOf,
  pickBodyPhotos,
  PHOTO_LIMIT,
  bodyViewLabel,
  bodySizeLine,
  slugName,
  stampConfidence,
  viewIsOpen,
  withViews,
  type PersonaPhoto,
  nextVersion,
  versionName,
  type AspectId,
  type Frame,
  type Persona,
  type ScenePartId,
} from "@/lib/take/types";
import { readTags } from "@/lib/take/photo-tags";
import {
  faceLine,
  faceWarning,
  lowMatch,
  measuredFace,
  measureFrame,
  type MeasuredFace,
} from "@/lib/take/likeness";
import { fullCaption, Mentions } from "@/components/take/mentions";
import { PostPreview } from "@/components/take/post-preview";
import { SavedShoots } from "@/components/take/saved-shoots";
import { LeftToday } from "@/components/take/account";
import { EmptyBox } from "@/components/take/parts";
import { KindSwitch } from "@/components/take/kind-switch";
import { errorWords, refreshUsage } from "@/lib/take/usage";

export const Route = createFileRoute("/posts/$postId")({
  validateSearch: (search: Record<string, unknown>): { step?: Step; frame?: string } => ({
    step: readStep(search.step),
    ...(typeof search.frame === "string" ? { frame: search.frame } : {}),
  }),
  component: PostPage,
});

function frameAspect(aspect: AspectId): string {
  if (aspect === "1:1") return "aspect-square";
  if (aspect === "9:16") return "aspect-[9/16]";
  return "aspect-[3/4]";
}

function personStatus(person: Persona, measured: MeasuredFace | null): string {
  if (!photosOf(person, "face").length) return "Needs a face";
  if (!photosOf(person, "body").length) return "Needs a body";
  if (!personaCanTake(person)) return "Needs a reading";
  return measured ? `${measured.score}% face match` : "Face not measured yet";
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
  return errorWords(error);
}

function interrupted(error: unknown): boolean {
  const text = message(error);
  return /load failed|failed to fetch|network|abort|interrupted|not an object|timed out/i.test(
    text,
  );
}

function shootError(error: unknown): string {
  const text = message(error);
  if (interrupted(error))
    return "GEN-NET · The connection dropped before the photograph came back.";
  if (/^GEN-/.test(text)) return text;
  return `GEN-CLIENT · ${text}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const CHECKING = "Checking the face";

const shootsInFlight = new Set<string>();

function whenActive(): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState !== "hidden")
    return Promise.resolve();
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

const CREATIVE = ["costume", "pose", "expression", "environment"] as const;

function PostPage() {
  const { postId } = Route.useParams();
  const ready = useStudio((state) => state.ready);
  const post = useStudio((state) => state.posts.find((item) => item.id === postId));
  if (!ready) return <p className="text-sm text-muted">Opening your desk…</p>;
  if (!post) {
    return (
      <>
        <BackLink to="/posts" label="Shoots" />
        <p className="text-sm text-muted">This shoot isn’t on this device.</p>
      </>
    );
  }
  return <PostStudio key={post.id} postId={post.id} />;
}

function PostStudio({ postId }: { postId: string }) {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const remember = useCurrentShoot((state) => state.remember);
  const post = useStudio((state) => state.posts.find((item) => item.id === postId));
  const personas = useStudio((state) => state.personas);
  const posts = useStudio((state) => state.posts);
  const patchPost = useStudio((state) => state.patchPost);
  const patchPersona = useStudio((state) => state.patchPersona);
  const addReferenceBlob = useStudio((state) => state.addReferenceBlob);
  const toggleReference = useStudio((state) => state.toggleReference);
  const replaceReferenceImage = useStudio((state) => state.replaceReferenceImage);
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
  const createPost = useStudio((state) => state.createPost);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [cropping, setCropping] = useState(false);
  const [cropped, setCropped] = useState<{ id: string; original: Blob } | null>(null);
  const cropTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(cropTimer.current), []);
  const referenceUndo = useUndo((id) => removeReference(postId, id));
  const frameUndo = useUndo((id) => removeFrame(postId, id));
  const [link, setLink] = useState("");
  const [overrideLinks, setOverrideLinks] = useState<Record<string, string>>({});
  const [linkingPart, setLinkingPart] = useState<string | null>(null);
  const [loadingLink, setLoadingLink] = useState(false);
  /** Every photo on the last link with more than one, so more can be added later. */
  const [stacked, setStacked] = useState<{
    photos: LinkPhoto[];
    coming: number;
    url: string;
    caption: string;
    handle: string;
  } | null>(null);
  const [takingNow, setTaking] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [stack, setStack] = useState(() =>
    Math.max(
      0,
      (post?.frames ?? [])
        .slice()
        .sort((a, b) => a.createdAt - b.createdAt)
        .findIndex((frame) => frame.id === search.frame),
    ),
  );
  const [question, setQuestion] = useState<{
    title: string;
    body: string;
    keep: string;
    confirm: string;
    answer: (yes: boolean) => void;
  } | null>(null);
  const [busyFrame, setBusyFrame] = useState<string | null>(null);
  const [readingPair, setReadingPair] = useState(false);
  const [creativeTab, setCreativeTab] = useState<(typeof CREATIVE)[number]>("costume");
  const resumeRef = useRef<() => void>(() => undefined);
  const stopRequested = useRef(false);

  useEffect(() => {
    remember(postId);
    useKind.getState().use("photo");
  }, [postId, remember]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [search.step]);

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

  if (!post) return <p className="text-sm text-muted">This shoot isn’t on this device.</p>;

  const personaIds = chosenPersonaIds(post);
  const pickedPeople = personaIds
    .map((id) => personas.find((item) => item.id === id))
    .filter((item): item is Persona => Boolean(item));
  const stackFrames = post.frames.slice().sort((a, b) => a.createdAt - b.createdAt);
  const pictured = shotPictureCount(post.overrides, post.costumes ?? []);

  async function loadLink(event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = form instanceof HTMLFormElement ? form.elements.namedItem("ig-link") : null;
    const typed = field instanceof HTMLInputElement ? field.value : link;
    const url = typed.trim();
    if (!url) {
      setError("Paste a link first.");
      return;
    }
    setLink(url);
    setLoadingLink(true);
    setError("");
    setNotice("");
    try {
      if (!isInstagramHost(url) && !instagramTarget(url).ok) {
        const pulled = await pullPublicImage({ data: { url } });
        if (!pulled.ok) {
          setError(pulled.error);
          return;
        }
        await addReferenceBlob(
          postId,
          await fileToJpegBlob(dataUrlToBlob(pulled.dataUrl), 1280, 0.86),
          "upload",
          url,
        );
        setLink("");
        setAdding(false);
        return;
      }
      const result = await fetchInstagram({ data: { url } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const pulledUp: LinkPhoto[] = [];
      let failed = 0;
      const many = result.images.length > 1;
      if (many) {
        setLink("");
        setStacked({
          photos: [],
          coming: result.images.length,
          url,
          caption: result.caption,
          handle: result.handle,
        });
        setAdding(true);
      }
      for (const [index, imageUrl] of result.images.entries()) {
        const pulled = await pullImage({ data: { url: imageUrl } }).catch(() => null);
        if (pulled?.ok)
          pulledUp.push({
            key: imageUrl,
            blob: await fileToJpegBlob(dataUrlToBlob(pulled.dataUrl), 1280, 0.86),
          });
        else failed += 1;
        const photos = pulledUp.slice();
        if (many)
          setStacked((current) =>
            current?.url === url
              ? { ...current, photos, coming: result.images.length - index - 1 }
              : current,
          );
      }
      const only = pulledUp[0];
      if (!only) {
        setStacked((current) => (current?.url === url ? null : current));
        setError("Those pictures wouldn’t download. Upload them instead.");
      } else if (!many) {
        await addFromLink([only], url, result.caption, result.handle);
        setLink("");
        setAdding(false);
        setNotice("Loaded 1 picture. If the link has more and they’re missing, upload them.");
      } else if (failed)
        setError(`${failed} wouldn’t download. Upload ${failed === 1 ? "it" : "them"} instead.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setLoadingLink(false);
      setStacked((current) => (current ? { ...current, coming: 0 } : current));
    }
  }

  async function addFromLink(photos: LinkPhoto[], url: string, caption: string, handle: string) {
    for (const photo of photos) await addReferenceBlob(postId, photo.blob, "instagram", photo.key);
    const current = useStudio.getState().posts.find((item) => item.id === postId);
    await patchPost(postId, {
      instagramUrl: url,
      sourceCaption: caption || current?.sourceCaption || "",
      caption: current?.caption || caption || "",
      title:
        current && !/^New (post|shoot)$/.test(current.title)
          ? current.title
          : handle || current?.title || "New shoot",
    });
  }

  async function addStacked(photos: LinkPhoto[]) {
    if (!stacked) return;
    setError("");
    try {
      await addFromLink(photos, stacked.url, stacked.caption, stacked.handle);
      setAdding(false);
      setNotice("");
    } catch (err) {
      setError(message(err));
    }
  }

  async function onUpload(list: FileList | null) {
    if (!list?.length) return;
    // The input is emptied once this returns, so keep the files first.
    const files = [...list].slice(0, 20);
    setAdding(false);
    setError("");
    setNotice("");
    let added = 0;
    let failed = 0;
    for (const file of files) {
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
        await patchFrame(postId, frame.id, {
          status: "error",
          error: `Add a face photo for ${person.name}.`,
        });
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
    const people: {
      name: string;
      imagePrompt: string;
      faceDataUrls: string[];
      bodyDataUrl: string;
      bodyRefs: { dataUrl: string; view: string }[];
      faceSheet: { dataUrl: string; count: number } | null;
      /** The main face was cropped by hand, so the server must not trim it again. */
      faceWhole: boolean;
      bodySheet: { dataUrl: string; count: number; views: string[] } | null;
      costumeNote: string;
      costumeDataUrl: string;
      defaults: { name: string; note: string; dataUrl: string }[];
    }[] = [];
    for (const person of selected) {
      const faces = photosOf(person, "face");
      const coverId = coverBlobId(person);
      const cover = faces.find((photo) => photo.blobId === coverId) ?? faces[0];
      const ordered = [cover, ...faces.filter((photo) => photo.id !== cover?.id)].filter(
        (photo): photo is NonNullable<typeof photo> => Boolean(photo),
      );
      const faceBlobs: Blob[] = [];
      const whole: boolean[] = [];
      for (const photo of ordered) {
        const blob = await getBlob(photo.blobId);
        if (!blob) continue;
        faceBlobs.push(blob);
        whole.push(photo.cropped === true);
      }
      const faceDataUrls = faceBlobs[0] ? [await blobToApiDataUrl(faceBlobs[0])] : [];
      const faceSheet =
        faceBlobs.length > 1
          ? {
              dataUrl: await blobToDataUrl(await viewSheet(faceBlobs, "face", whole)),
              count: faceBlobs.length,
            }
          : null;
      if (!faceDataUrls.length) {
        await patchFrame(postId, frame.id, {
          status: "error",
          error: `The face photos for ${person.name} are missing.`,
        });
        return;
      }
      const bodyViews: { blob: Blob; view: string }[] = [];
      for (const photo of pickBodyPhotos(photosOf(person, "body"), PHOTO_LIMIT)) {
        const blob = await getBlob(photo.blobId);
        if (blob) bodyViews.push({ blob, view: photo.view ?? "" });
      }
      const bodyRefs = bodyViews[0]
        ? [{ dataUrl: await blobToApiDataUrl(bodyViews[0].blob), view: bodyViews[0].view }]
        : [];
      const bodySheet =
        bodyViews.length > 1
          ? {
              dataUrl: await blobToDataUrl(
                await viewSheet(
                  bodyViews.map((item) => item.blob),
                  "body",
                ),
              ),
              count: bodyViews.length,
              views: bodyViews.map((item) => item.view),
            }
          : null;
      if (!continuing && !bodyRefs.length) {
        await patchFrame(postId, frame.id, {
          status: "error",
          error: `Add a clothed body photo for ${person.name}.`,
        });
        return;
      }
      const costume = (livePost?.costumes ?? []).find(
        (item) => item.personaId === person.id && item.enabled,
      );
      let costumeDataUrl = "";
      if (!continuing && costume?.blobId) {
        const costumeBlob = await getBlob(costume.blobId);
        if (costumeBlob)
          costumeDataUrl = await blobToApiDataUrl(await coverOverridePerson(costumeBlob));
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
        faceSheet,
        faceWhole: whole[0] === true,
        bodySheet,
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
        await patchFrame(postId, frame.id, {
          status: "error",
          error: "The photograph to continue is missing.",
        });
        return;
      }
      anchorDataUrl = await blobToApiDataUrl(anchorBlob);
    }
    const sceneBlob = continuing ? null : await getBlob(sceneBlobId);
    if (!continuing && !sceneBlob) {
      await patchFrame(postId, frame.id, { status: "error", error: "That reference is missing." });
      return;
    }
    const costumeOn = (livePost?.costumes ?? []).some(
      (item) => item.enabled && (item.note.trim() || item.blobId),
    );
    const overrides = continuing
      ? []
      : liveOverrides(livePost?.overrides ?? []).filter(
          (item) => !(costumeOn && item.id === "costume"),
        );
    if (
      shotPictureCount(
        overrides,
        continuing ? [] : (livePost?.costumes ?? []).filter((item) => item.enabled),
      ) > MAX_OVERRIDE_IMAGES
    ) {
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
      const stored = useStudio
        .getState()
        .posts.find((item) => item.id === postId)
        ?.frames.find((item) => item.id === frame.id);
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
      if (started && !started.ok) {
        await patchFrame(postId, frame.id, { status: "error", error: started.error });
        return;
      }
      if (!started?.jobId) throw new Error("The shoot didn’t start.");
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
        if (
          stopRequested.current ||
          (status && "status" in status && status.status === "stopped")
        ) {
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
          await patchFrame(postId, frame.id, {
            status: "ready",
            blobId,
            error: undefined,
            tags: undefined,
            words: undefined,
            match: undefined,
          });
          void readTags(postId, frame.id);
          await measureFrame(postId, frame.id);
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
      void refreshUsage();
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
      setError("Select a model.");
      return false;
    }
    const faces = photosOf(person, "face");
    const bodies = photosOf(person, "body");
    if (!faces.length) {
      setError(`Add a face photo for ${person.name}.`);
      return false;
    }
    if (!bodies.length) {
      setError(`Add a clothed body photo for ${person.name}.`);
      return false;
    }
    if (person.analysis && !person.analysis.refused && person.analysis.imagePrompt.trim())
      return true;
    setProgress("Reading the person…");
    const cover = faces.find((photo) => photo.id === person.coverPhotoId) ?? faces[0];
    const facePick = [...(cover ? [cover] : []), ...faces.filter((photo) => photo !== cover)];
    const ordered = [...facePick, ...pickBodyPhotos(bodies, PHOTO_LIMIT)];
    const images: string[] = [];
    const views: string[] = [];
    const sent: PersonaPhoto[] = [];
    let loadedFaces = 0;
    for (const photo of ordered) {
      const blob = await getBlob(photo.blobId);
      if (!blob) continue;
      images.push(await blobToDataUrl(await fileToJpegBlob(blob, 420, 0.52)));
      sent.push(photo);
      views.push(
        photo.kind === "face"
          ? "face"
          : (!viewIsOpen(photo) && bodyViewLabel(photo.view).toLowerCase()) || "body",
      );
      if (photo.kind === "face") loadedFaces += 1;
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
    const result = await analyzePersona({ data: { images, faceCount: loadedFaces, note, views } });
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    await patchPersona(person.id, {
      analysis: stampConfidence(result.analysis, person),
      photos: withViews(
        useStudio.getState().personas.find((item) => item.id === person.id)?.photos ??
          person.photos,
        new Map(sent.map((photo, index) => [photo.id, result.views[index] ?? ""])),
      ),
    });
    return true;
  }

  function ask(words: { title: string; body: string; keep: string; confirm: string }) {
    return new Promise<boolean>((resolve) =>
      setQuestion({
        ...words,
        answer: (yes) => {
          setQuestion(null);
          resolve(yes);
        },
      }),
    );
  }

  /** Before anything is spent: is there a reason to think the face won't come out right? */
  async function faceLooksRight(ids: string[]): Promise<boolean> {
    setProgress(CHECKING);
    const reasons: string[] = [];
    for (const id of ids) {
      const person = useStudio.getState().personas.find((item) => item.id === id);
      if (!person || !photosOf(person, "face").length) continue;
      const reason = await faceWarning(person);
      if (reason) reasons.push(reason);
    }
    if (!reasons.length) return true;
    return ask({
      title: "The face may not match",
      body: `${reasons.join(" ")} Do you want to continue?`,
      keep: "Don’t shoot",
      confirm: "Shoot anyway",
    });
  }

  /** After a photo below the line, stop before spending on the rest. True means keep going. */
  async function keepGoing(frameId: string, left: number): Promise<boolean> {
    if (left <= 0 || stopRequested.current) return true;
    const frame = useStudio
      .getState()
      .posts.find((item) => item.id === postId)
      ?.frames.find((item) => item.id === frameId);
    const low = lowMatch(frame?.match, faceLine());
    if (!low || !frame) return true;
    const name = useStudio.getState().personas.find((item) => item.id === low.personaId)?.name;
    return ask({
      title: "The face doesn’t match well",
      body: `${name ?? "The model"} came out at ${low.score}% in ${versionName(frame.version)}. Your line is ${faceLine()}%. ${left === 1 ? "One more photo is" : `${left} more photos are`} waiting. Do you want to continue?`,
      keep: "Stop here",
      confirm: "Continue",
    });
  }

  function isLow(frameId: string): boolean {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const frame = live?.frames.find((item) => item.id === frameId);
    return Boolean(lowMatch(frame?.match, faceLine()));
  }

  async function takeSelected() {
    const livePost = useStudio.getState().posts.find((item) => item.id === postId);
    if (!livePost) return;
    const ids = chosenPersonaIds(livePost);
    if (!ids.length) {
      setError("Select a model.");
      return;
    }
    if (shotPictureCount(livePost.overrides, livePost.costumes ?? []) > MAX_OVERRIDE_IMAGES) {
      setError(
        "Only two override pictures can go with the face, the body, and the main reference.",
      );
      return;
    }
    const present = livePost.references.filter(
      (reference) => reference.id !== referenceUndo.hidden,
    );
    const picked = present.filter((reference) => reference.selected);
    const chosen = picked.length ? picked : present;
    if (!chosen.length) {
      setError("Add a reference picture first.");
      return;
    }
    if (chosen.length > 6) {
      setError("Shoot up to six pictures at a time. Untick some.");
      return;
    }
    setTaking(true);
    setError("");
    setNotice("");
    stopRequested.current = false;
    try {
      if (!(await faceLooksRight(ids))) return;
      for (const id of ids) {
        const ready = await ensureReadable(id);
        if (!ready) return;
      }
      let version = nextVersion(livePost.frames);
      // Ask about a poor match once in a run, not after every photo.
      let asked = false;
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
        if (index === 0) {
          setStack(livePost.frames.length);
          void navigate({ to: "/posts/$postId", params: { postId }, search: { step: "edit" } });
        }
        await runTake(frame, reference.blobId);
        if (!asked) {
          if (!(await keepGoing(frame.id, chosen.length - index - 1))) break;
          asked = isLow(frame.id);
        }
      }
      setNotice(stopRequested.current ? "Shoot stopped." : "");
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
      setError("That reference was removed, so this photo can’t be shot again.");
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
      if (!(await faceLooksRight(ids))) return;
      for (const id of ids) {
        const ready = await ensureReadable(id);
        if (!ready) return;
      }
      let version = nextVersion(live.frames);
      // Ask about a poor match once in a run, not after every photo.
      let asked = false;
      for (let index = 0; index < total; index += 1) {
        if (stopRequested.current) break;
        setProgress(`Photograph ${index + 1} of ${total}`);
        const frame: Frame = {
          id: crypto.randomUUID(),
          referenceId: source.referenceId,
          fromFrameId: source.id,
          note: `A variation of this selected photograph, in the same scene. Moment ${index + 1} of ${total}. Same person, clothes, and place. A different pose, expression, and camera angle.`,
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
        if (!asked) {
          if (!(await keepGoing(frame.id, total - index - 1))) break;
          asked = isLow(frame.id);
        }
      }
      setNotice(stopRequested.current ? "Shoot stopped." : "");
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
    setNotice("Saved. You’ll find it under Saved shoots.");
  }

  async function onOverrideFile(id: string, list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    setError("");
    try {
      const blob = await fileToJpegBlob(file, 1280, 0.86);
      if (id.startsWith("costume:"))
        await setCostumeImage(postId, id.slice("costume:".length), blob);
      else await setOverrideImage(postId, id as ScenePartId, blob);
    } catch (err) {
      setError(message(err));
    }
  }

  async function onOverrideLink(id: string, event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const field =
      form instanceof HTMLFormElement ? form.elements.namedItem(`over-link-${id}`) : null;
    const raw = (
      field instanceof HTMLInputElement ? field.value : (overrideLinks[id] ?? "")
    ).trim();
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
      if (id.startsWith("costume:"))
        await setCostumeImage(postId, id.slice("costume:".length), blob, raw);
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
    const livePersona = useStudio
      .getState()
      .personas.find((item) => item.id === livePost?.personaId);
    if (!livePersona) {
      setError("Select a model before writing a caption.");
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
    const text = fullCaption(post?.caption ?? "", post?.mentions);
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
    const frames = (
      live?.frames.filter(
        (frame) =>
          frame.status === "ready" &&
          frame.blobId &&
          frame.keep !== false &&
          frame.id !== frameUndo.hidden,
      ) ?? []
    )
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
    const name = slugName(live?.title || "post");
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (!frame?.blobId) continue;
      const blob = await getBlob(frame.blobId);
      if (!blob) continue;
      downloadBlob(blob, `studio-${name}-${versionName(frame.version || index + 1)}.jpg`);
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    }
  }

  async function sharePost() {
    const live = useStudio.getState().posts.find((item) => item.id === postId);
    const frames = (
      live?.frames.filter(
        (frame) =>
          frame.status === "ready" &&
          frame.blobId &&
          frame.keep !== false &&
          frame.id !== frameUndo.hidden,
      ) ?? []
    )
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
    const files: File[] = [];
    const name = slugName(live?.title || "post");
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (!frame?.blobId) continue;
      const blob = await getBlob(frame.blobId);
      if (!blob) continue;
      files.push(
        new File([blob], `studio-${name}-${versionName(frame.version || index + 1)}.jpg`, {
          type: "image/jpeg",
        }),
      );
    }
    const text = fullCaption(live?.caption ?? "", live?.mentions);
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        /* the pictures still go out */
      }
    }
    try {
      if (files.length && navigator.canShare?.({ files })) {
        await navigator.share({ files, title: live?.title || "STUDIO" });
        setNotice(
          text ? "The caption is copied. Paste it in Instagram." : "Finish the post in Instagram.",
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
    setError(
      "This device can’t share straight to Instagram. Download the photos and add them there.",
    );
  }

  async function suggestPair() {
    const reference = post?.references.find((item) => item.selected) ?? post?.references[0];
    if (!reference) return;
    setReadingPair(true);
    setError("");
    try {
      const blob = await getBlob(reference.blobId);
      if (!blob) throw new Error("That reference is missing.");
      const result = await suggestInteractions({
        data: { sceneDataUrl: await blobToApiDataUrl(blob) },
      });
      if (!result.ok) throw new Error(result.error);
      await patchPost(postId, { interactionTags: result.tags });
      if (!result.tags.length)
        setNotice("The reference shows one person, so there was nothing to suggest.");
    } catch (err) {
      setError(message(err));
    } finally {
      setReadingPair(false);
    }
  }

  const linkField = (
    <LinkField
      name="ig-link"
      label="Paste image link"
      placeholder="Paste image link"
      value={link}
      busy={loadingLink}
      action="Show photos"
      multiple
      onChange={setLink}
      onSubmit={(event) => void loadLink(event)}
      onFiles={(files) => void onUpload(files)}
    />
  );

  const step: Step = search.step ?? "shoot";
  const references = post.references.filter((item) => item.id !== referenceUndo.hidden);
  const frames = stackFrames.filter((item) => item.id !== frameUndo.hidden);
  const chosenCount = references.filter((item) => item.selected).length || references.length;
  const readyFrames = frames.filter((frame) => frame.status === "ready" && frame.blobId);
  const kept = readyFrames.filter((frame) => frame.keep !== false);
  const viewing = frames[Math.min(stack, Math.max(0, frames.length - 1))];
  const go = (next: Step) =>
    void navigate({ to: "/posts/$postId", params: { postId }, search: { step: next } });

  const undoToast = referenceUndo.hidden ? (
    <UndoBar text="Image removed" onUndo={referenceUndo.undo} />
  ) : cropped ? (
    <UndoBar
      text="Image cropped"
      onUndo={() => {
        window.clearTimeout(cropTimer.current);
        void replaceReferenceImage(postId, cropped.id, cropped.original);
        setCropped(null);
      }}
    />
  ) : frameUndo.hidden ? (
    <UndoBar text="Photo removed" onUndo={frameUndo.undo} />
  ) : null;
  const undoBar = (
    <>
      {undoToast}
      {exporting ? <ExportSheet only={postId} onClose={() => setExporting(false)} /> : null}
      {question ? (
        <ConfirmBox
          calm
          title={question.title}
          body={question.body}
          keep={question.keep}
          confirm={question.confirm}
          onKeep={() => question.answer(false)}
          onConfirm={() => question.answer(true)}
        />
      ) : null}
    </>
  );

  const messages = (
    <>
      {error ? (
        <p role="alert" className="text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
      {notice && !error ? (
        <p role="status" className="text-sm leading-5 text-ink-soft">
          {notice}
        </p>
      ) : null}
    </>
  );

  if (step === "edit") {
    const taking = frames.find((frame) => frame.status === "taking");
    return (
      <>
        <PageTitle
          title="Review & refine."
          lede="Compare your photos and pick the ones for your post."
        />
        <KindSwitch kind="photo" />
        <div className="grid gap-5">
          {messages}
          {frames.length === 0 ? (
            <EmptyBox title="No photos yet" body="What you shoot shows up here.">
              <Button variant="secondary" data-explore="" onClick={() => go("shoot")}>
                Go to Shoot
              </Button>
            </EmptyBox>
          ) : (
            <>
              <Panel>
                <div className="mb-1 flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-base font-semibold leading-5">{post.title}</p>
                  <SaveButton
                    saved={Boolean(post.savedAt)}
                    label="Save shoot"
                    onSave={() => void saveForLater()}
                  />
                </div>
                <p className="mb-2.5 text-[13px] leading-[18px] text-muted">
                  {readyFrames.length} of {frames.length} {frames.length === 1 ? "photo" : "photos"}{" "}
                  ready
                </p>
                {taking ? (
                  <ShootProgress startedAt={taking?.startedAt} label={progress || "Shooting"} />
                ) : (
                  <div className="h-1.5 overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full rounded-full bg-ink"
                      style={{ width: `${(100 * readyFrames.length) / frames.length}%` }}
                    />
                  </div>
                )}
                {takingNow ? (
                  <Button
                    className="mt-3"
                    full
                    variant="secondary"
                    disabled={progress === "Stopping"}
                    onClick={() => {
                      stopRequested.current = true;
                      setProgress("Stopping");
                    }}
                  >
                    {progress === "Stopping" ? "Stopping after this one" : "Stop"}
                  </Button>
                ) : null}
              </Panel>

              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
                <section className="min-w-0">
                  <Label>Photos</Label>
                  {viewing ? (
                    <>
                      <div
                        className={`relative overflow-hidden rounded-lg md:mx-auto ${viewing.aspect === "9:16" ? "md:max-w-[19rem]" : "md:max-w-md"} ${viewing.keep !== false && viewing.blobId ? "ring-[2.5px] ring-ink" : ""}`}
                      >
                        <FramePicture frame={viewing} label={versionName(viewing.version)} />
                        {viewing.status === "ready" && viewing.blobId ? (
                          <KeepButton
                            on={viewing.keep !== false}
                            label={versionName(viewing.version)}
                            onToggle={() =>
                              void patchFrame(postId, viewing.id, { keep: viewing.keep === false })
                            }
                          />
                        ) : null}
                      </div>
                      <div className="-mx-[18px] mt-2.5 flex gap-2.5 overflow-x-auto px-[18px] py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-1">
                        {frames.map((frame, index) => (
                          <button
                            key={frame.id}
                            type="button"
                            data-explore=""
                            aria-label={`Show ${versionName(frame.version)}`}
                            aria-pressed={frame.id === viewing.id}
                            onClick={() => setStack(index)}
                            className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-md bg-paper-2 ${
                              frame.id === viewing.id ? "ring-[2.5px] ring-ink" : ""
                            }`}
                          >
                            {frame.blobId ? (
                              <BlobImage blobId={frame.blobId} alt="" className="size-full" />
                            ) : null}
                            <span className="absolute bottom-1 left-1 rounded bg-card px-1 text-[11px] font-semibold leading-4">
                              {frame.status === "taking"
                                ? "…"
                                : frame.status === "error"
                                  ? "Failed"
                                  : versionName(frame.version)}
                            </span>
                            {frame.status === "ready" && frame.keep !== false ? (
                              <span className="absolute right-1 top-1 flex size-[18px] items-center justify-center rounded-full bg-ink text-card">
                                <TickIcon size={12} />
                              </span>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                </section>

                <div className="grid gap-5">
                  {viewing?.status === "ready" && viewing.blobId ? (
                    <FaceMatchPanel
                      key={`${viewing.id}-match`}
                      frame={viewing}
                      people={pickedPeople}
                      onMeasure={() => measureFrame(postId, viewing.id)}
                    />
                  ) : null}
                  {viewing ? (
                    <FrameTools
                      key={viewing.id}
                      frame={viewing}
                      busy={busyFrame === viewing.id || viewing.status === "taking"}
                      blocked={takingNow || busyFrame !== null}
                      onNote={(note) => void patchFrame(postId, viewing.id, { note })}
                      onAspect={(aspect) => void patchFrame(postId, viewing.id, { aspect })}
                      onRegenerate={() => {
                        setStack(frames.length);
                        void regenerate(viewing.id);
                      }}
                      onRemove={() => frameUndo.remove(viewing.id)}
                      onMore={(count) => {
                        setStack(frames.length);
                        void moreFrom(viewing.id, count);
                      }}
                      onDownload={async () => {
                        if (!viewing.blobId) return;
                        const blob = await getBlob(viewing.blobId);
                        if (blob)
                          downloadBlob(
                            blob,
                            `studio-${slugName(post.title)}-${versionName(viewing.version || 1)}.jpg`,
                          );
                      }}
                    />
                  ) : null}
                  <Button full disabled={!kept.length} data-explore="" onClick={() => go("post")}>
                    {kept.length ? "Continue to Post" : "Tick a photo to continue"}
                    {kept.length ? <ArrowIcon /> : null}
                  </Button>
                  <div className="flex justify-center gap-4">
                    <Button variant="ghost" onClick={() => setExporting(true)}>
                      Export shoot
                    </Button>
                    <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                      Delete shoot
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
        {undoBar}
        {confirmDelete ? (
          <ConfirmBox
            title="Delete this shoot?"
            body="This removes its references, its photos and its caption from this device. The photos also leave your Gallery. You can’t undo this."
            onKeep={() => setConfirmDelete(false)}
            onConfirm={() => void removePost(postId).then(() => navigate({ to: "/posts" }))}
          />
        ) : null}
      </>
    );
  }

  if (step === "post") {
    const many = kept.length > 1;
    return (
      <>
        <BackButton label="Edit" onClick={() => go("edit")} />
        <PageTitle title="Ready to share." lede="Check how your post will look, then share it." />
        <div className="mb-5 empty:hidden">{messages}</div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
          <section className="mx-auto w-full max-w-md">
            <Label side={kept.length ? `${kept.length} ${many ? "photos" : "photo"}` : undefined}>
              Preview
            </Label>
            {kept.length === 0 ? (
              <EmptyBox title="No photos picked" body="Tick the photos you want in Edit.">
                <Button variant="secondary" data-explore="" onClick={() => go("edit")}>
                  Go to Edit
                </Button>
              </EmptyBox>
            ) : (
              <PostPreview
                items={kept.map((frame) => ({ id: frame.id, blobId: frame.blobId as string }))}
                caption={post.caption}
                mentions={post.mentions}
              />
            )}
          </section>

          <div className="grid gap-5">
            <section>
              <Label id="caption-label">Caption</Label>
              <TextArea
                aria-labelledby="caption-label"
                value={post.caption}
                onChange={(event) => void patchPost(postId, { caption: event.target.value })}
                placeholder="Write a caption for your post. Add hashtags or mention accounts."
              />
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <Button
                  variant="secondary"
                  disabled={busyFrame === "caption"}
                  onClick={() => void writeCaption()}
                >
                  {busyFrame === "caption" ? "Writing" : "Write it for me"}
                </Button>
                <Button variant="secondary" onClick={() => void copyCaption()}>
                  Copy caption
                </Button>
              </div>
            </section>

            <Mentions
              value={post.mentions ?? []}
              onChange={(mentions) => void patchPost(postId, { mentions })}
            />

            <section>
              <Button full disabled={!kept.length} onClick={() => void sharePost()}>
                Share to Instagram
              </Button>
              <p className="mt-2 px-1 text-[13px] leading-[18px] text-muted">
                This opens your device’s share sheet and copies the caption. You finish the post in
                Instagram.
              </p>
            </section>

            <section>
              <Label>Or keep a copy</Label>
              <Button
                full
                variant="secondary"
                disabled={!kept.length}
                onClick={() => void downloadReady()}
              >
                Download {many ? `${kept.length} photos` : "photo"}
              </Button>
            </section>

            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="secondary" onClick={() => void saveForLater(true)}>
                Save and close
              </Button>
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete shoot
              </Button>
            </div>
          </div>
        </div>
        {confirmDelete ? (
          <ConfirmBox
            title="Delete this shoot?"
            body="This removes its references, its photos and its caption from this device. The photos also leave your Gallery. You can’t undo this."
            onKeep={() => setConfirmDelete(false)}
            onConfirm={() => void removePost(postId).then(() => navigate({ to: "/posts" }))}
          />
        ) : null}
        {undoBar}
      </>
    );
  }

  const partName = (id: string) =>
    id === "costume"
      ? "costume"
      : (SCENE_PARTS.find((part) => part.id === id)?.label ?? id).toLowerCase();
  const live = (id: ScenePartId) => liveOverrides(post.overrides).some((item) => item.id === id);
  const costumesOn = (post.costumes ?? []).some(
    (item) =>
      personaIds.includes(item.personaId) && item.enabled && (item.note.trim() || item.blobId),
  );
  const creativeStatus = [
    costumesOn ? "Costume" : "",
    ...(["pose", "expression", "environment"] as const).map((id) =>
      live(id) ? (SCENE_PARTS.find((part) => part.id === id)?.label ?? "") : "",
    ),
  ]
    .filter(Boolean)
    .join(", ");
  const lookStatus = [
    post.realistic ? "Realistic look" : "",
    post.amateur ? "Amateur photography" : "",
    post.bio ? "Biorealism" : "",
    post.photo ? "Photo realism" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const lightStatus =
    post.light === "studio"
      ? `Studio, ${post.lightRatio}`
      : post.light === "ambient"
        ? "Only the light in the place"
        : post.light === "natural-soft"
          ? "Natural, soft"
          : post.light === "natural-hard"
            ? "Natural, hard"
            : "";
  const cameraStatus = [live("camera") ? "Angle" : "", live("framing") ? "Framing" : ""]
    .filter(Boolean)
    .join(", ");

  const partEditor = (id: ScenePartId) => {
    const part = SCENE_PARTS.find((entry) => entry.id === id);
    const item = post.overrides.find((entry) => entry.id === id);
    if (!part) return null;
    return (
      <OverrideCard
        key={id}
        id={id}
        label={part.label}
        enabled={Boolean(item?.enabled)}
        note={item?.note ?? ""}
        blobId={item?.blobId ?? null}
        link={overrideLinks[id] ?? ""}
        linking={linkingPart === id}
        onToggle={(enabled) => void togglePart(id, enabled)}
        onNote={(note) =>
          void setOverride(postId, id, {
            note,
            enabled: note.trim() || item?.blobId ? true : false,
          }).catch((err) => setError(message(err)))
        }
        onFiles={(files) => void onOverrideFile(id, files)}
        onRemove={() =>
          void setOverrideImage(postId, id, null).catch((err) => setError(message(err)))
        }
        onLinkChange={(value) => setOverrideLinks((current) => ({ ...current, [id]: value }))}
        onLink={(event) => void onOverrideLink(id, event)}
      />
    );
  };

  const limitNote =
    pictured >= MAX_OVERRIDE_IMAGES ? (
      <p className="mt-3 text-[13px] leading-[18px] text-muted">
        {MAX_OVERRIDE_IMAGES} pictures is the most one shoot can take here. You can still describe
        the rest in words.
      </p>
    ) : null;

  return (
    <>
      <PageTitle
        title="Prepare your shoot."
        lede="Define who is in the frame and what guides the result."
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
        <div className="grid min-w-0 gap-5">
          <div className="flex items-center gap-2.5">
            <TextField
              aria-label="Shoot name"
              value={post.title}
              maxLength={80}
              onFocus={(event) => event.target.select()}
              onChange={(event) => void patchPost(postId, { title: event.target.value })}
            />
            <SaveButton
              saved={Boolean(post.savedAt)}
              label="Save"
              onSave={() => void saveForLater()}
            />
          </div>
          <div>
            <Button
              full
              variant="secondary"
              onClick={() =>
                void createPost().then((id) =>
                  navigate({
                    to: "/posts/$postId",
                    params: { postId: id },
                    search: { step: "shoot" },
                  }),
                )
              }
            >
              <PlusIcon />
              New shoot
            </Button>
          </div>
          <SavedShoots currentId={postId} />

          <section>
            <Label>01 Create</Label>
            <div className="grid grid-cols-2 gap-2">
              <Choice explore on onClick={() => undefined}>
                Image
              </Choice>
              <Choice explore on={false} onClick={() => void navigate({ to: "/video" })}>
                Video
              </Choice>
            </div>
          </section>

          <section>
            <Label side={personaIds.length > 1 ? "2 selected" : undefined}>
              02 Select model(s)
            </Label>
            <ul className="grid grid-cols-3 gap-2.5 md:grid-cols-4">
              {personas.map((item) => {
                const on = personaIds.includes(item.id);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const next = on
                          ? personaIds.filter((id) => id !== item.id)
                          : personaIds.length >= MAX_PERSONAS
                            ? [personaIds[0] ?? item.id, item.id]
                            : [...personaIds, item.id];
                        void patchPost(postId, { personaIds: next, personaId: next[0] ?? null });
                      }}
                      className={`relative block w-full overflow-hidden rounded-lg border bg-card text-left ${
                        on ? "border-ink ring-[1.5px] ring-ink" : "border-line"
                      }`}
                    >
                      <BlobImage
                        blobId={coverBlobId(item)}
                        alt=""
                        className="aspect-square w-full"
                      />
                      {on ? (
                        <span className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-ink text-card">
                          <TickIcon />
                        </span>
                      ) : null}
                      <span className="block px-2.5 py-2">
                        <span className="block truncate text-sm font-semibold">{item.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {personStatus(item, measuredFace(item, posts))}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
              <li>
                <Link
                  to="/people"
                  className="flex h-full min-h-28 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#b8b8b8] text-sm font-semibold hover:bg-paper-2"
                >
                  <PlusIcon />
                  Add model
                </Link>
              </li>
            </ul>
            {pickedPeople.map((person) =>
              !photosOf(person, "face").length || !photosOf(person, "body").length ? (
                <p key={person.id} className="mt-2 px-1 text-[13px] leading-[18px] text-muted">
                  {person.name} needs{" "}
                  {photosOf(person, "face").length ? "a body photo" : "face photos"} before this
                  shoot.{" "}
                  <Link
                    to="/people/$personaId"
                    params={{ personaId: person.id }}
                    search={{ item: photosOf(person, "face").length ? "body" : "face" }}
                    className="font-semibold text-ink underline underline-offset-2"
                  >
                    Add {photosOf(person, "face").length ? "one" : "them"}
                  </Link>
                </p>
              ) : null,
            )}
            {pickedPeople.length > 1 ? (
              <div className="mt-4">
                <h3 className="mb-2 px-1 text-sm font-semibold">How they relate</h3>
                <div className="flex flex-wrap gap-2">
                  {INTERACTIONS.map((item) => (
                    <Choice
                      key={item.id}
                      on={(post.interaction || "reference") === item.id}
                      onClick={() => void patchPost(postId, { interaction: item.id })}
                    >
                      {item.label}
                    </Choice>
                  ))}
                  {(post.interactionTags ?? []).map((tag) => (
                    <Choice
                      key={tag}
                      on={post.interaction === tag}
                      onClick={() => void patchPost(postId, { interaction: tag })}
                    >
                      {tag}
                    </Choice>
                  ))}
                </div>
                <Button
                  variant="ghost"
                  className="mt-1 px-1"
                  disabled={readingPair || references.length === 0}
                  onClick={() => void suggestPair()}
                >
                  {readingPair ? "Reading the reference" : "Suggest from the reference"}
                </Button>
              </div>
            ) : null}
          </section>

          <section>
            <Label
              side={
                references.length
                  ? `${references.length} ${references.length === 1 ? "image" : "images"}`
                  : undefined
              }
            >
              03 Main reference
            </Label>
            {references.length ? (
              <>
                <ul
                  className={`grid gap-2 ${references.length === 1 ? "grid-cols-[200px]" : references.length === 2 ? "grid-cols-2 md:grid-cols-4" : "grid-cols-3 md:grid-cols-4"}`}
                >
                  {references.map((reference, index) => (
                    <li
                      key={reference.id}
                      className={`relative rounded-lg ${reference.selected ? "ring-[2.5px] ring-ink" : ""}`}
                    >
                      <button
                        type="button"
                        data-explore=""
                        aria-label={`View reference ${index + 1} large`}
                        className="block w-full"
                        onClick={() => setPreview(index)}
                      >
                        <BlobImage
                          blobId={reference.blobId}
                          alt=""
                          className={`aspect-[4/5] w-full rounded-lg ${reference.selected ? "" : "opacity-50"}`}
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`Use reference ${index + 1}`}
                        aria-pressed={reference.selected}
                        className="absolute left-0 top-0 flex size-11 items-center justify-center"
                        onClick={() => void toggleReference(postId, reference.id)}
                      >
                        <span
                          className={`flex size-6 items-center justify-center rounded-full border-[1.5px] border-ink ${
                            reference.selected ? "bg-ink text-card" : "bg-card text-transparent"
                          }`}
                        >
                          <TickIcon />
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove reference ${index + 1}`}
                        className="absolute right-0 top-0 flex size-11 items-center justify-center"
                        onClick={() => referenceUndo.remove(reference.id)}
                      >
                        <span className="flex size-6 items-center justify-center rounded-full bg-ink text-card">
                          <CrossIcon size={14} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-1 flex items-center justify-between">
                  <Button variant="ghost" className="px-1" onClick={() => setAdding(true)}>
                    <PlusIcon />
                    Add more images
                  </Button>
                  {references.length > 1 ? (
                    <Button
                      variant="ghost"
                      className="px-1"
                      onClick={() =>
                        void setAllReferences(postId, !references.every((item) => item.selected))
                      }
                    >
                      {references.every((item) => item.selected) ? "Clear all" : "Select all"}
                    </Button>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                {linkField}
                <p className="mt-2 px-1 text-[13px] leading-[18px] text-muted">
                  The place, clothes, pose and light come from this picture. The face and body
                  always come from your model.
                </p>
              </>
            )}
          </section>

          <section>
            <Label>04 Picture shape</Label>
            <div className="grid grid-cols-3 gap-2">
              {ASPECTS.map((aspect) => (
                <button
                  key={aspect.id}
                  type="button"
                  aria-label={`${aspect.label}, ${aspect.id}`}
                  aria-pressed={post.aspect === aspect.id}
                  onClick={() => void patchPost(postId, { aspect: aspect.id })}
                  className={`flex h-[72px] flex-col items-center justify-end gap-1.5 rounded-lg border bg-card pb-2 text-sm font-semibold ${
                    post.aspect === aspect.id ? "border-ink ring-[1.5px] ring-ink" : "border-line"
                  }`}
                >
                  <span
                    className="block rounded-[3px] border-[1.5px] border-ink"
                    style={
                      aspect.id === "1:1"
                        ? { width: 25, height: 25 }
                        : aspect.id === "3:4"
                          ? { width: 22, height: 29 }
                          : { width: 17, height: 30 }
                    }
                  />
                  {aspect.id}
                </button>
              ))}
            </div>
          </section>
        </div>
        <section>
          <Label>Optional</Label>
          <p className="-mt-1 mb-2 px-1 text-[13px] leading-[18px] text-muted">
            Leave these alone and the shoot follows your reference.
          </p>
          <div className="overflow-hidden rounded-lg border border-line bg-card">
            <Fold title="Creative overrides" status={creativeStatus}>
              <div className="mb-3 grid grid-cols-2 gap-1.5">
                {CREATIVE.map((id) => (
                  <Choice
                    key={id}
                    on={creativeTab === id}
                    explore
                    onClick={() => setCreativeTab(id)}
                    className="px-1"
                  >
                    <span className="capitalize">{partName(id)}</span>
                    {(id === "costume" ? costumesOn : live(id)) ? (
                      <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-current" />
                    ) : null}
                  </Choice>
                ))}
              </div>
              {creativeTab === "costume" ? (
                pickedPeople.length === 0 ? (
                  <p className="text-sm text-muted">
                    Select a model first. Each model has their own costume.
                  </p>
                ) : (
                  <div className="grid gap-5">
                    {pickedPeople.map((person) => {
                      const item =
                        (post.costumes ?? []).find((entry) => entry.personaId === person.id) ??
                        emptyCostume(person.id);
                      const key = `costume:${person.id}`;
                      return (
                        <OverrideCard
                          key={key}
                          id={key}
                          label={`${person.name}’s costume`}
                          enabled={item.enabled}
                          note={item.note}
                          blobId={item.blobId}
                          link={overrideLinks[key] ?? ""}
                          linking={linkingPart === key}
                          onToggle={(enabled) => void toggleCostume(person.id, enabled)}
                          onNote={(note) =>
                            void setCostume(postId, person.id, {
                              note,
                              enabled: note.trim() || item.blobId ? true : false,
                            }).catch((err) => setError(message(err)))
                          }
                          onFiles={(files) => void onOverrideFile(key, files)}
                          onRemove={() =>
                            void setCostumeImage(postId, person.id, null).catch((err) =>
                              setError(message(err)),
                            )
                          }
                          onLinkChange={(value) =>
                            setOverrideLinks((current) => ({ ...current, [key]: value }))
                          }
                          onLink={(event) => void onOverrideLink(key, event)}
                        />
                      );
                    })}
                  </div>
                )
              ) : (
                partEditor(creativeTab)
              )}
              {limitNote}
            </Fold>
            <Fold title="Look" status={lookStatus}>
              <Switch
                label="Realistic look"
                note="Keeps pores and uneven features."
                on={post.realistic}
                onToggle={() => void patchPost(postId, { realistic: !post.realistic })}
              />
              <Switch
                label="Amateur photography"
                note="A phone snapshot at night, with flash and grain."
                on={post.amateur}
                onToggle={() => void patchPost(postId, { amateur: !post.amateur })}
              />
              <Switch
                label="Biorealism"
                note="Keeps the face anatomically natural."
                on={post.bio}
                onToggle={() => void patchPost(postId, { bio: !post.bio })}
              />
              <Switch
                label="Photo realism"
                note="Matches the person to the light and lens of the place."
                on={post.photo}
                onToggle={() => void patchPost(postId, { photo: !post.photo })}
              />
            </Fold>
            <Fold title="Lighting" status={lightStatus}>
              <LightPreview
                blobId={(references.find((item) => item.selected) ?? references[0])?.blobId ?? null}
                light={post.light}
                ratio={post.lightRatio}
                onPick={(light) => void patchPost(postId, { light })}
                onRatio={(lightRatio) => void patchPost(postId, { light: "studio", lightRatio })}
              />
            </Fold>
            <Fold title="Camera" status={cameraStatus}>
              <div className="grid gap-5">
                {partEditor("camera")}
                {partEditor("framing")}
              </div>
              {limitNote}
            </Fold>
          </div>
        </section>
      </div>

      <div className="mt-6 flex justify-center gap-4">
        {references.length || readyFrames.length ? (
          <Button variant="ghost" onClick={() => setExporting(true)}>
            Export shoot
          </Button>
        ) : null}
        <Button variant="danger" onClick={() => setConfirmDelete(true)}>
          Delete shoot
        </Button>
      </div>
      <div className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 -mx-[18px] -mb-8 mt-6 grid gap-2 border-t border-line bg-card px-[18px] py-3 md:bottom-0 md:mx-0 md:mb-0 md:rounded-t-lg md:border-x md:px-4 lg:[&>button]:w-96 lg:[&>button]:justify-self-end">
        {messages}
        {takingNow ? (
          <Button full disabled={progress === CHECKING} onClick={() => go("edit")}>
            {progress === CHECKING ? progress : `${progress || "Shooting"}. See it in Edit`}
          </Button>
        ) : (
          <Button
            full
            disabled={!references.length || !personaIds.length}
            onClick={() => void takeSelected()}
          >
            {!personaIds.length
              ? "Select a model"
              : !references.length
                ? "Add a reference"
                : `Shoot ${chosenCount} ${chosenCount === 1 ? "image" : "images"}`}
            {references.length && personaIds.length ? <ArrowIcon /> : null}
          </Button>
        )}
        {!takingNow &&
        chosenCount > 1 &&
        pickedPeople.some((person) => !measuredFace(person, posts)) ? (
          <p className="text-[13px] leading-[18px] text-muted lg:w-96 lg:justify-self-end">
            The first photo’s face is measured. If it’s below your line, you’re asked before the
            rest are made.
          </p>
        ) : null}
        <div className="empty:hidden lg:w-96 lg:justify-self-end">
          <LeftToday />
        </div>
      </div>

      {adding ? (
        <Sheet
          title={references.length ? "Add more images" : "Choose photos"}
          onClose={() => setAdding(false)}
        >
          {linkField}
          {error ? (
            <p role="alert" className="mt-2 px-1 text-sm font-semibold leading-5 text-danger">
              {error}
            </p>
          ) : null}
          {stacked ? (
            <PhotoPicker
              key={stacked.url}
              photos={stacked.photos}
              coming={stacked.coming}
              added={references.map((item) => item.remoteUrl ?? "")}
              room={Math.max(0, 20 - references.length)}
              onAdd={addStacked}
            />
          ) : null}
        </Sheet>
      ) : null}
      {preview !== null && references[preview] && cropping ? (
        <CropScreen
          blobId={references[preview].blobId}
          onCancel={() => setCropping(false)}
          onSave={async (blob) => {
            const reference = references[preview];
            const original = await getBlob(reference.blobId);
            await replaceReferenceImage(postId, reference.id, blob);
            setCropping(false);
            window.clearTimeout(cropTimer.current);
            if (!original) return;
            setCropped({ id: reference.id, original });
            cropTimer.current = window.setTimeout(() => setCropped(null), 8000);
          }}
        />
      ) : null}
      {preview !== null && references[preview] && !cropping ? (
        <Lightbox
          blobIds={references.map((item) => item.blobId)}
          index={preview}
          label="Reference"
          onIndex={(index) => {
            setCropping(false);
            setPreview(index);
          }}
          onClose={() => {
            setCropping(false);
            setPreview(null);
          }}
        >
          <button type="button" className={lightboxButton} onClick={() => setCropping(true)}>
            Crop
          </button>
          <button
            type="button"
            className={lightboxButton}
            onClick={() => void toggleReference(postId, references[preview].id)}
          >
            {references[preview].selected ? "Leave out" : "Use this one"}
          </button>
          <button
            type="button"
            className={lightboxButton}
            onClick={() => {
              referenceUndo.remove(references[preview].id);
              setPreview(null);
            }}
          >
            Remove
          </button>
        </Lightbox>
      ) : null}
      {undoBar}
      {confirmDelete ? (
        <ConfirmBox
          title="Delete this shoot?"
          body="This removes its references, its photos and its caption from this device. The photos also leave your Gallery. You can’t undo this."
          onKeep={() => setConfirmDelete(false)}
          onConfirm={() => void removePost(postId).then(() => navigate({ to: "/posts" }))}
        />
      ) : null}
    </>
  );
}

/** Beside the shoot's name. Once kept, later changes save by themselves. */
function SaveButton({
  saved,
  label,
  onSave,
}: {
  saved: boolean;
  label: string;
  onSave: () => void;
}) {
  if (saved)
    return (
      <span className="flex min-h-12 shrink-0 items-center gap-1.5 px-2 text-sm font-semibold text-ink-soft">
        <TickIcon />
        Saved
      </span>
    );
  return (
    <Button variant="secondary" className="shrink-0" onClick={onSave}>
      {label}
    </Button>
  );
}

function KeepButton({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Use ${label} in the post`}
      aria-pressed={on}
      onClick={onToggle}
      className="absolute right-1 top-1 flex size-11 items-center justify-center"
    >
      <span
        className={`flex size-7 items-center justify-center rounded-full border-[1.5px] border-ink ${on ? "bg-ink text-card" : "bg-card text-transparent"}`}
      >
        <TickIcon size={18} />
      </span>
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
      <div className="mb-2 flex items-center justify-between gap-3 text-[13px] text-muted">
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

function FramePicture({ frame, label }: { frame: Frame; label: string }) {
  if (frame.status === "taking") {
    return (
      <div
        className={`flex ${frameAspect(frame.aspect)} max-h-[70vh] w-full items-center justify-center bg-paper-2 px-6`}
      >
        <div className="w-full max-w-xs">
          <ShootProgress startedAt={frame.startedAt ?? frame.createdAt} label="Shooting" />
        </div>
      </div>
    );
  }
  if (frame.blobId)
    return (
      <BlobImage
        blobId={frame.blobId}
        alt={`Photo ${label}`}
        className={`${frameAspect(frame.aspect)} w-full`}
      />
    );
  return (
    <div className="flex min-h-64 w-full items-center justify-center bg-paper-2 px-6 text-center text-sm font-semibold leading-5 text-danger">
      {frame.error || "This photo didn’t come back."}
    </div>
  );
}

/** How closely the face in this photo matches the model's own photos. */
function FaceMatchPanel({
  frame,
  people,
  onMeasure,
}: {
  frame: Frame;
  people: Persona[];
  onMeasure: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const line = faceLine();
  const match = frame.match;
  const low = lowMatch(match, line);
  if (!match && !people.length) return null;
  return (
    <Panel>
      <h2 className="text-base font-semibold leading-5">Face match</h2>
      {match ? (
        <ul className="mt-1.5 grid gap-1.5">
          {match.map((item) => (
            <li key={item.personaId} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm text-ink-soft">
                {people.find((person) => person.id === item.personaId)?.name ?? "Model"}
              </span>
              {item.score === null ? (
                <span className="text-[13px] text-muted">Face not clear enough to measure</span>
              ) : (
                <span className="text-[22px] font-bold leading-7 tabular-nums">{item.score}%</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Button
          className="mt-3"
          full
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            void onMeasure().then((done) => {
              setBusy(false);
              setFailed(!done);
            });
          }}
        >
          {busy ? "Measuring" : "Measure the face"}
        </Button>
      )}
      <p
        role={low || failed ? "alert" : undefined}
        className={`mt-1.5 text-[13px] leading-[18px] ${low || failed ? "font-semibold text-danger" : "text-muted"}`}
      >
        {failed
          ? "The face check didn’t load. Try again."
          : low
            ? `Below your ${line}% line. The face may not look like them. Shoot it again, or keep it if you’re happy.`
            : "Measured against every face photo of the model, on this device."}
      </p>
    </Panel>
  );
}

function FrameTools({
  frame,
  busy,
  blocked,
  onNote,
  onAspect,
  onRegenerate,
  onRemove,
  onDownload,
  onMore,
}: {
  frame: Frame;
  busy: boolean;
  blocked: boolean;
  onNote: (note: string) => void;
  onAspect: (aspect: AspectId) => void;
  onRegenerate: () => void;
  onRemove: () => void;
  onDownload: () => void;
  onMore: (count: number) => void;
}) {
  const [count, setCount] = useState(3);
  const ready = frame.status === "ready" && Boolean(frame.blobId);
  const stepper = "flex size-11 items-center justify-center disabled:text-[#b8b8b8]";
  // Photos added with More from this scene carry their own instruction. It is not the person’s edit.
  const auto = frame.note.startsWith("A variation of this selected photograph");
  return (
    <>
      {ready ? (
        <Panel>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold leading-5">More from this scene</h2>
              <p className="text-[13px] leading-[18px] text-muted">
                New poses and angles, minutes apart
              </p>
            </div>
            <div className="flex items-center rounded-md border border-[#b8b8b8]">
              <button
                type="button"
                aria-label="Fewer"
                className={stepper}
                disabled={count <= 1}
                onClick={() => setCount(count - 1)}
              >
                <MinusIcon />
              </button>
              <span
                aria-live="polite"
                className="w-5 text-center text-base font-semibold tabular-nums"
              >
                {count}
              </span>
              <button
                type="button"
                aria-label="More"
                className={stepper}
                disabled={count >= 6}
                onClick={() => setCount(count + 1)}
              >
                <PlusIcon />
              </button>
            </div>
          </div>
          <Button
            className="mt-3"
            full
            variant="secondary"
            disabled={blocked}
            onClick={() => onMore(count)}
          >
            Add {count} {count === 1 ? "photo" : "photos"}
          </Button>
        </Panel>
      ) : null}
      <section>
        <Label>Change this photo</Label>
        <TextArea
          aria-label="Describe a change"
          className="min-h-20"
          value={auto ? "" : frame.note}
          placeholder="Describe a small change, such as a softer smile"
          maxLength={400}
          disabled={busy}
          onChange={(event) => onNote(event.target.value)}
        />
        <div className="mt-2 grid grid-cols-3 gap-2">
          {ASPECTS.map((aspect) => (
            <Choice
              key={aspect.id}
              on={frame.aspect === aspect.id}
              onClick={() => onAspect(aspect.id)}
            >
              {aspect.id}
            </Choice>
          ))}
        </div>
        <Button
          className="mt-2.5"
          full
          variant="secondary"
          disabled={busy || blocked}
          onClick={onRegenerate}
        >
          {busy ? "Shooting" : frame.note.trim() && !auto ? "Shoot this change" : "Shoot again"}
        </Button>
        <div className="mt-1 flex justify-between">
          <Button variant="ghost" className="px-1" disabled={!ready} onClick={onDownload}>
            Download
          </Button>
          <Button variant="danger" className="px-1" disabled={busy} onClick={onRemove}>
            Remove photo
          </Button>
        </div>
      </section>
    </>
  );
}
