import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { OverrideCard } from "@/components/take/override-card";
import { CrossIcon } from "@/components/take/icons";
import { Choice, ConfirmBox } from "@/components/take/parts";
import { ShotEditor, ShotSummary } from "@/components/take/shot-list";
import { Label, PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea, TextField } from "@/components/ui/field";
import { getBlob, putBlob, deleteBlob } from "@/lib/take/db";
import {
  beginClip,
  editClip,
  fetchInstagram,
  pullImage,
  pullPublicImage,
  pullReferenceVideo,
} from "@/lib/take/functions";
import {
  blobToApiDataUrl,
  viewSheet,
  blobToDataUrl,
  coverOverridePerson,
  cropHead,
  dataUrlToBlob,
  fileToJpegBlob,
} from "@/lib/take/images";
import { instagramTarget } from "@/lib/take/ig-parse";
import { useStudio } from "@/lib/take/store";
import { emptyDraft, filledShots, useClipDraft, type ClipDraft } from "@/lib/take/clip-draft";
import { useKind } from "@/lib/take/current";
import { CLIP_LENGTHS, clipLength, shotScript, totalSecs } from "@/lib/take/shots";
import { loadClips, saveClips, type Clip } from "@/lib/take/clips";
import {
  emptyCostume,
  photosOf,
  bodySizeLine,
  viewScore,
  VOICE_TONES,
  type PersonaCostume,
  type SceneOverride,
} from "@/lib/take/types";
import { LeftToday } from "@/components/take/account";
import { errorWords, refreshUsage } from "@/lib/take/usage";

/** Reference pictures one clip can take. */
const MAX_REFERENCES = 7;

export const Route = createFileRoute("/video")({
  component: VideoPage,
  validateSearch: (search: Record<string, unknown>): { shots?: boolean } =>
    search.shots ? { shots: true } : {},
});

function VideoPage() {
  const { shots: editingShots } = Route.useSearch();
  const draft = useClipDraft((state) => state.draft);
  const openDraft = useClipDraft((state) => state.open);
  useEffect(() => {
    openDraft();
    useKind.getState().use("clip");
  }, [openDraft]);
  if (!draft) return <p className="text-sm text-muted">Opening your clip…</p>;
  return <ClipForm draft={draft} editingShots={Boolean(editingShots)} />;
}

function ClipForm({ draft, editingShots }: { draft: ClipDraft; editingShots: boolean }) {
  const navigate = useNavigate();
  const posts = useStudio((state) => state.posts);
  const personas = useStudio((state) => state.personas);
  const patch = useClipDraft((state) => state.patch);
  const {
    mode,
    motion,
    description,
    environment,
    costumes,
    tone,
    voiceId,
    productBlobId,
    productNote,
    videoRefId,
  } = draft;
  const personaIds = draft.personaIds.filter((id) => personas.some((item) => item.id === id));
  const [slot, setSlot] = useState<"start" | "end" | null>(null);
  const [overrideLinks, setOverrideLinks] = useState<Record<string, string>>({});
  const [videoLink, setVideoLink] = useState("");
  const [readingVideo, setReadingVideo] = useState(false);
  const [linkingPart, setLinkingPart] = useState<string | null>(null);
  const [toneFor, setToneFor] = useState("");
  const productRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmNew, setConfirmNew] = useState(false);

  const frames = posts.flatMap((post) =>
    post.frames
      .filter((frame) => frame.status === "ready" && frame.blobId)
      .map((frame) => ({ id: frame.id, blobId: frame.blobId, title: post.title })),
  );

  // A photo picked earlier may have been deleted since.
  const still = (id: string | null) => (frames.some((frame) => frame.blobId === id) ? id : null);
  const startId = still(draft.startId);
  const endId = still(draft.endId);
  const shots = filledShots(draft);
  const duration = clipLength(shots, draft.length);

  const chosen = personas.filter((person) => personaIds.includes(person.id));
  const speakers = mode === "act" ? chosen : [];
  const each = speakers.length > 1;
  const speaking = speakers.find((person) => person.id === toneFor) ?? speakers[0];

  /** The tone a character uses in shots set to Default. */
  function toneOf(character: string): string {
    const person = personas.find(
      (item) => item.name.trim().toLowerCase() === character.trim().toLowerCase(),
    );
    const own = each ? (person ? draft.tones[person.id] : "") : tone;
    return own || person?.voices.find((voice) => voice.isDefault)?.tone || "";
  }

  function setCostumes(update: (current: PersonaCostume[]) => PersonaCostume[]) {
    patch((current) => ({ costumes: update(current.costumes) }));
  }
  function setEnvironment(update: SceneOverride | ((current: SceneOverride) => SceneOverride)) {
    patch((current) => ({
      environment: typeof update === "function" ? update(current.environment) : update,
    }));
  }

  async function storeActImage(id: string, blob: Blob, sourceUrl = "") {
    const blobId = crypto.randomUUID();
    await putBlob(blobId, blob);
    if (id.startsWith("costume:")) {
      const personaId = id.slice("costume:".length);
      const previous = costumes.find((item) => item.personaId === personaId)?.blobId;
      if (previous) await deleteBlob(previous);
      setCostumes((current) => {
        const existing =
          current.find((item) => item.personaId === personaId) ?? emptyCostume(personaId);
        return [
          ...current.filter((item) => item.personaId !== personaId),
          { ...existing, enabled: true, blobId, sourceUrl: sourceUrl || existing.sourceUrl },
        ];
      });
      return;
    }
    if (environment.blobId) await deleteBlob(environment.blobId);
    setEnvironment((current) => ({
      ...current,
      enabled: true,
      blobId,
      sourceUrl: sourceUrl || current.sourceUrl,
    }));
  }

  async function saveActFile(id: string, list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    setError("");
    try {
      await storeActImage(id, await fileToJpegBlob(file, 1280, 0.86));
    } catch (err) {
      setError(errorWords(err, "Couldn’t use that picture."));
    }
  }

  async function clearActImage(id: string) {
    if (id.startsWith("costume:")) {
      const personaId = id.slice("costume:".length);
      const previous = costumes.find((item) => item.personaId === personaId);
      if (previous?.blobId) await deleteBlob(previous.blobId);
      setCostumes((current) =>
        current.map((item) =>
          item.personaId === personaId ? { ...item, blobId: null, sourceUrl: "" } : item,
        ),
      );
      return;
    }
    if (environment.blobId) await deleteBlob(environment.blobId);
    setEnvironment((current) => ({ ...current, blobId: null, sourceUrl: "" }));
  }

  async function readActLink(id: string, event: FormEvent) {
    event.preventDefault();
    const raw = (overrideLinks[id] ?? "").trim();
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
      await storeActImage(id, await fileToJpegBlob(dataUrlToBlob(dataUrl), 1280, 0.86), raw);
      setOverrideLinks((current) => ({ ...current, [id]: "" }));
    } catch (err) {
      setError(errorWords(err, "Couldn’t read that link."));
    } finally {
      setLinkingPart(null);
    }
  }

  async function storeVideoBlob(blob: Blob) {
    if (blob.size > 8_000_000) {
      setError("That video is too long to use as a reference. Keep it under about 8 seconds.");
      return;
    }
    const blobId = crypto.randomUUID();
    await putBlob(blobId, blob);
    if (videoRefId) await deleteBlob(videoRefId);
    patch({ videoRefId: blobId });
    setVideoLink("");
  }

  async function readVideoLink(event: FormEvent) {
    event.preventDefault();
    const raw = videoLink.trim();
    if (!raw) {
      setError("Paste a video link.");
      return;
    }
    setReadingVideo(true);
    setError("");
    try {
      const pulled = await pullReferenceVideo({ data: { url: raw } });
      if (!pulled.ok) {
        setError(pulled.error);
        return;
      }
      await storeVideoBlob(dataUrlToBlob(pulled.dataUrl));
    } catch (err) {
      setError(errorWords(err, "Couldn’t read that video link."));
    } finally {
      setReadingVideo(false);
    }
  }

  async function storeVideoFile(file: File) {
    if (!file.type.startsWith("video/")) {
      setError("Choose a video.");
      return;
    }
    setError("");
    try {
      await storeVideoBlob(file);
    } catch (err) {
      setError(errorWords(err, "Couldn’t use that video."));
    }
  }

  async function setProduct(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Choose a product picture.");
      return;
    }
    setError("");
    try {
      const blobId = crypto.randomUUID();
      await putBlob(blobId, await fileToJpegBlob(file, 1600, 0.9));
      if (productBlobId) await deleteBlob(productBlobId);
      patch({ productBlobId: blobId });
    } catch (err) {
      setError(errorWords(err, "Couldn’t use that picture."));
    }
  }

  function chooseFrame(blobId: string) {
    patch(slot === "end" ? { endId: blobId } : { startId: blobId });
    setSlot(null);
  }

  async function makeFromVideo() {
    const blob = videoRefId ? await getBlob(videoRefId) : null;
    if (!blob) {
      setError("That video isn’t on this device. Paste the link again.");
      return;
    }
    const people =
      mode === "act" ? personas.filter((person) => personaIds.includes(person.id)) : [];
    const script = shotScript(shots, duration, toneOf);
    const ask = [motion.trim(), description.trim(), script].filter(Boolean).join(" ");
    const names = people.map((person) => person.name).filter(Boolean);
    const sizes = people
      .map((person) => bodySizeLine(person.analysis?.body?.form))
      .filter(Boolean)
      .join(" ");
    const prompt = [
      "The attached video is the reference. Follow its motion, timing, and camera.",
      names.length ? `The people should be ${names.join(" and ")}.` : "",
      sizes,
      ask || "Keep the action of the reference video.",
      productNote.trim() ? `Product: ${productNote.trim()}` : "",
      "Change only what this asks. Keep everything else.",
    ]
      .filter(Boolean)
      .join(" ");
    setBusy(true);
    try {
      const video = await blobToDataUrl(blob);
      if (!video.startsWith("data:video/") || video.length > 12_000_000) {
        setError("That video is too long to use as a reference. Keep it under about 8 seconds.");
        return;
      }
      const started = await editClip({ data: { prompt, video } });
      if (!started.ok) {
        setError(started.error);
        return;
      }
      const clip: Clip = {
        id: crypto.randomUUID(),
        name: draft.name.trim() || "Clip",
        mode,
        prompt,
        status: "making",
        error: "",
        blobId: null,
        thumbId: startId,
        requestId: started.requestId,
        createdAt: Date.now(),
        startedAt: Date.now(),
        frozenMs: 0,
        stackId: "",
        version: 1,
        secs: duration,
        people: (mode === "act" ? chosen : []).map((person) => person.name),
      };
      clip.stackId = clip.id;
      saveClips([clip, ...loadClips()]);
      await navigate({ to: "/clips", search: { clip: clip.stackId } });
    } catch (err) {
      setError(errorWords(err, "The video didn’t start."));
    } finally {
      void refreshUsage();
      setBusy(false);
    }
  }

  async function make() {
    setError("");
    if (videoRefId) {
      await makeFromVideo();
      return;
    }
    const script = shotScript(shots, duration, toneOf);
    const productBlob = productBlobId ? await getBlob(productBlobId) : null;
    let imageId = startId;
    let endImage = endId;
    let prompt = motion.trim();
    if (mode === "act") {
      const people = personas.filter((person) => personaIds.includes(person.id));
      const first = people[0];
      const face = first
        ? (photosOf(first, "face").find((photo) => photo.id === first.coverPhotoId) ??
          photosOf(first, "face")[0])
        : null;
      if (!first || !face) {
        setError("Choose a person who has a face photo.");
        return;
      }
      if (!description.trim() && !shots.length) {
        setError("Describe the scene or add a shot.");
        return;
      }
      imageId = face.blobId;
      endImage = null;
      const second = people[1];
      const secondFace = second
        ? (photosOf(second, "face").find((photo) => photo.id === second.coverPhotoId) ??
          photosOf(second, "face")[0])
        : null;
      if (second && !secondFace) {
        setError(`Add a face photo for ${second.name}.`);
        return;
      }
      const missingBody = people.find((person) => !photosOf(person, "body")[0]);
      if (missingBody) {
        setError(
          `Add a clothed body photo for ${missingBody.name}. The body shape is taken from that photo.`,
        );
        return;
      }
      prompt = [description.trim(), script].filter(Boolean).join(" ");
    } else if (!imageId) {
      setError("Choose a start picture.");
      return;
    } else {
      prompt =
        [motion.trim(), description.trim(), script].filter(Boolean).join(" ") ||
        "A short natural movement, as if the camera kept rolling for a few seconds. Same person, same clothes, same place.";
    }
    if (!imageId) {
      setError("Choose a start photograph.");
      return;
    }
    const people = personas.filter((person) => personaIds.includes(person.id));
    const voices = (mode === "act" ? people : personas).flatMap((person) => person.voices ?? []);
    const voice =
      voices.find((item) => item.id === voiceId) ?? voices.find((item) => item.isDefault);
    const spoken = [
      !shots.length && !each && (tone || voice) ? `Tone of voice: ${tone || voice?.tone}.` : "",
      !shots.length && each
        ? speakers
            .map((person) => {
              const own = toneOf(person.name);
              return own ? `${person.name} speaks in a ${own} tone.` : "";
            })
            .filter(Boolean)
            .join(" ")
        : "",
      voice ? `Speak as the saved voice ${voice.name}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    prompt = `${prompt} ${spoken}`.trim();
    // Photos cropped by hand are sent whole.
    const byHand = new Set(
      personas.flatMap((person) =>
        person.photos.filter((photo) => photo.cropped).map((photo) => photo.blobId),
      ),
    );
    const references: string[] = [];
    const referenceLines: string[] = [];
    async function addReference(
      blobId: string | null,
      what: string,
      options?: { hide?: boolean; crop?: boolean },
    ) {
      if (!blobId || references.length >= MAX_REFERENCES) return false;
      const blob = await getBlob(blobId);
      if (!blob) return false;
      const prepared = options?.crop
        ? byHand.has(blobId)
          ? blob
          : await cropHead(blob)
        : options?.hide
          ? await coverOverridePerson(blob)
          : blob;
      return pushReference(await blobToApiDataUrl(prepared), what);
    }
    function pushReference(dataUrl: string, what: string) {
      if (references.length >= MAX_REFERENCES) return false;
      references.push(dataUrl);
      referenceLines.push(`Reference picture ${references.length} is ${what}.`);
      return true;
    }
    /** Every photo of one kind for a person, on one picture. */
    async function addViews(person: (typeof people)[number], kind: "face" | "body", what: string) {
      const blobs: Blob[] = [];
      const whole: boolean[] = [];
      for (const photo of photosOf(person, kind)) {
        const blob = await getBlob(photo.blobId);
        if (!blob) continue;
        blobs.push(kind === "body" ? await coverOverridePerson(blob) : blob);
        whole.push(photo.cropped === true);
      }
      if (blobs.length < 2) return false;
      return pushReference(
        await blobToDataUrl(await viewSheet(blobs, kind, whole)),
        `a sheet of ${blobs.length} photographs of ${person.name} from different angles, ${what}. Study all of them together and follow the ones closest to the camera angle at each moment. Never show the sheet or a grid`,
      );
    }
    if (mode === "act") {
      const queue: { blobId: string | null; what: string; hide?: boolean; crop?: boolean }[] = [];
      const second = people[1];
      const secondSheet =
        second && (await addViews(second, "face", `the face of ${second.name} and nobody else`));
      if (people[0])
        await addViews(
          people[0],
          "face",
          `the same person as the start photograph. Use it for ${people[0].name}'s face and nobody else`,
        );
      if (second && !secondSheet) {
        const secondFace =
          photosOf(second, "face").find((photo) => photo.id === second.coverPhotoId) ??
          photosOf(second, "face")[0];
        queue.push({
          blobId: secondFace?.blobId ?? null,
          what: `${second.name}'s face only. Use this face for ${second.name} and nobody else`,
          crop: true,
        });
      }
      if (environment.enabled && environment.blobId) {
        queue.push({
          blobId: environment.blobId,
          what: "the place only. Use this setting. Do not copy a person from it",
          hide: true,
        });
      }
      for (const person of people) {
        const costume = costumes.find((item) => item.personaId === person.id);
        if (!costume?.enabled || !costume.blobId) continue;
        queue.push({
          blobId: costume.blobId,
          what: `${person.name}'s costume only. Use the clothing on ${person.name}. Do not copy a person from it`,
          hide: true,
        });
      }
      const viewText = `${description} ${shots.map((shot) => `${shot.camera} ${shot.action}`).join(" ")}`;
      // Faces, place and costumes go first. Body views fill what is left.
      const later: typeof queue = [];
      for (const person of people) {
        if (photosOf(person, "body").length > 1) continue;
        const body = photosOf(person, "body")
          .map((photo, index) => ({ photo, index, score: viewScore(photo.view, viewText) }))
          .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.photo;
        if (!body) continue;
        later.push({
          blobId: body.blobId,
          what: `${person.name}'s body shape only. The face is covered. Do not take a face from it`,
          hide: true,
        });
      }
      for (const person of people) {
        for (const item of (person.defaults ?? []).filter(
          (entry) => entry.enabled && entry.blobId,
        )) {
          later.push({
            blobId: item.blobId,
            what: `${person.name}'s ${item.name} only. Do not copy a face or a body`,
            hide: true,
          });
        }
      }
      for (const item of queue)
        await addReference(item.blobId, item.what, { hide: item.hide, crop: item.crop });
      for (const person of people)
        await addViews(
          person,
          "body",
          `${person.name}'s body shape only. The faces are covered. Do not take a face from it`,
        );
      for (const item of later)
        await addReference(item.blobId, item.what, { hide: item.hide, crop: item.crop });
      const firstName = people[0]?.name ?? "The first person";
      const faceLine = second
        ? `${firstName}'s face is the start photograph. ${second.name}'s face is the face reference. Do not give them the same face. Do not take either face from a body, costume, or place picture.`
        : `${firstName}'s face is the start photograph. Do not replace that face.`;
      const placeLine = environment.enabled
        ? `Place: ${environment.note.trim() || "the environment reference"}. Use that place, not the room in the start photograph.`
        : "";
      const dress = people
        .map((person) => {
          const costume = costumes.find((item) => item.personaId === person.id);
          if (!costume?.enabled || (!costume.note.trim() && !costume.blobId)) return "";
          return `${person.name} wears ${costume.note.trim() || "their costume reference"}. Clothing only.`;
        })
        .filter(Boolean)
        .join(" ");
      const sizes = people
        .map((person) => {
          const kept = (person.defaults ?? []).filter((item) => item.enabled);
          const line = kept.length
            ? `Always keep these on ${person.name}: ${kept.map((item) => (item.note ? `${item.name}, ${item.note}` : item.name)).join(". ")}.`
            : "";
          return [bodySizeLine(person.analysis?.body?.form), line].filter(Boolean).join(" ");
        })
        .filter(Boolean)
        .join(" ");
      prompt = [
        faceLine,
        placeLine,
        dress,
        prompt,
        sizes,
        referenceLines.join(" "),
        "Show them in the scene. The start photograph is a face, not the place and not the clothes.",
      ]
        .filter(Boolean)
        .join(" ");
    }
    if (productBlob) {
      const use = productNote.trim() || "Use this product naturally in the scene.";
      prompt += ` Product, exactly as in the product photograph: ${use} Keep its shape, label, and color.`;
      if (references.length < MAX_REFERENCES) {
        references.push(await blobToApiDataUrl(productBlob));
        referenceLines.push(
          `Reference picture ${references.length} is the product. Keep its shape, label, and color.`,
        );
      }
    } else if (productNote.trim()) {
      prompt += ` Product: ${productNote.trim()}`;
    }
    if (mode !== "act") prompt = `${prompt} ${referenceLines.join(" ")}`.trim();
    const startBlob = await getBlob(imageId);
    if (!startBlob) {
      setError("That photograph isn’t on this device.");
      return;
    }
    setBusy(true);
    try {
      const image = await blobToApiDataUrl(
        mode === "act" && !byHand.has(imageId) ? await cropHead(startBlob) : startBlob,
      );
      let end = "";
      if (mode === "frames" && endImage) {
        const endBlob = await getBlob(endImage);
        if (endBlob) end = await blobToApiDataUrl(endBlob);
      }
      const started = await beginClip({ data: { prompt, image, end, duration, references } });
      if (!started.ok) {
        setError(started.error);
        return;
      }
      const clip: Clip = {
        id: crypto.randomUUID(),
        name: draft.name.trim() || (mode === "act" ? "Act" : "Clip"),
        mode,
        prompt,
        status: "making",
        error: "",
        blobId: null,
        thumbId: imageId,
        requestId: started.requestId,
        createdAt: Date.now(),
        startedAt: Date.now(),
        frozenMs: 0,
        stackId: "",
        version: 1,
        secs: duration,
        people: (mode === "act" ? chosen : []).map((person) => person.name),
      };
      clip.stackId = clip.id;
      saveClips([clip, ...loadClips()]);
      await navigate({ to: "/clips", search: { clip: clip.stackId } });
    } catch (err) {
      setError(errorWords(err, "The video didn’t start."));
    } finally {
      void refreshUsage();
      setBusy(false);
    }
  }

  const total = totalSecs(shots);
  const over = shots.length ? total - duration : 0;
  const lengthNote =
    over > 0
      ? `Shots add up to ${total} sec${draft.length ? "" : `. Clips can be up to ${duration} sec`}, so the last ${over} sec will be cut.`
      : over < 0
        ? `Shots add up to ${total} sec, so the last shot will run ${-over} sec longer.`
        : "";

  if (editingShots)
    return (
      <ShotEditor
        shots={draft.shots}
        length={draft.length}
        people={(mode === "act" && chosen.length ? chosen : personas.slice(0, 3)).map((person) =>
          person.name.trim(),
        )}
        hasProduct={Boolean(productBlobId || productNote.trim())}
        toneOf={toneOf}
        onShots={(update) => patch((current) => ({ shots: update(current.shots) }))}
      />
    );

  return (
    <>
      <PageTitle
        title="Prepare your clip."
        lede="Set the pictures, the scene and how it should sound."
      />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
        <div>
          <Label>01 Create</Label>
          <div className="mb-5 grid grid-cols-2 gap-2">
            <Choice
              explore
              on={false}
              onClick={() => {
                useKind.getState().use("photo");
                void navigate({ to: "/shoot" });
              }}
            >
              Image
            </Choice>
            <Choice explore on onClick={() => undefined}>
              Video
            </Choice>
          </div>
          <Label>02 Make video from</Label>
          <div className="mb-5 grid grid-cols-2 gap-2.5">
            {(
              [
                ["frames", "Start and end", "Two pictures"],
                ["act", "Models", "One or two people"],
              ] as const
            ).map(([id, title, note]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                data-explore=""
                onClick={() => patch({ mode: id })}
                className={`rounded-lg border bg-card p-3 text-left ${mode === id ? "border-ink ring-[1.5px] ring-ink" : "border-line"}`}
              >
                <span className="block text-[15px] font-semibold leading-5">{title}</span>
                <span className="block text-[13px] leading-[18px] text-muted">{note}</span>
              </button>
            ))}
          </div>
          <form
            className="relative mb-3"
            onSubmit={(event) => void readVideoLink(event)}
            onPaste={(event) => {
              const file = [...event.clipboardData.files].find((item) =>
                item.type.startsWith("video/"),
              );
              if (!file) return;
              event.preventDefault();
              void storeVideoFile(file);
            }}
          >
            <input
              id="video-link"
              name="video-link"
              aria-label="Paste video or Instagram link"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="Paste video or Instagram link"
              value={videoLink}
              onChange={(event) => setVideoLink(event.target.value)}
              className={`h-12 w-full rounded-md border border-[#b8b8b8] bg-card pl-4 text-base placeholder:text-faint ${videoLink.trim() || readingVideo ? "pr-32" : "pr-20"}`}
            />
            {videoLink.trim() || readingVideo ? (
              <button
                type="submit"
                disabled={readingVideo}
                className="absolute right-0.5 top-0.5 h-11 rounded-sm bg-ink px-3 text-sm font-semibold text-card disabled:opacity-60"
              >
                {readingVideo ? "Reading" : "Use video"}
              </button>
            ) : (
              <label
                title="Upload a video"
                className="absolute right-0.5 top-0.5 flex h-11 cursor-pointer items-center rounded-sm px-3 text-sm font-semibold hover:bg-paper-2"
              >
                File
                <input
                  className="sr-only"
                  type="file"
                  accept="video/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void storeVideoFile(file);
                    event.target.value = "";
                  }}
                />
              </label>
            )}
          </form>
          {videoRefId ? (
            <div className="mb-5">
              <VideoReference blobId={videoRefId} />
              <p className="mt-2 text-sm leading-relaxed text-muted">
                The new clip follows this video. It can be about 8 seconds. Start and end pictures
                are not used.
              </p>
              <Button
                variant="ghost"
                className="mt-1 px-2"
                onClick={() => {
                  void deleteBlob(videoRefId);
                  patch({ videoRefId: null });
                }}
              >
                Remove video
              </Button>
            </div>
          ) : (
            <p className="mb-5 text-sm leading-relaxed text-muted">
              A Grok video, an Instagram reel, or a public mp4. The new clip follows it, the same
              way a photo follows an image link.
            </p>
          )}
          <Label>{mode === "frames" ? "03 Frames" : "03 Models"}</Label>

          {mode === "frames" ? (
            <section className="mb-6">
              <p className="mb-3 text-sm leading-relaxed text-muted">
                Tap Start or End, then choose a photo. The clip moves from the first to the second.
              </p>
              <div className="grid max-w-sm grid-cols-2 gap-3">
                <FrameSlot
                  label="Start"
                  blobId={startId}
                  onOpen={() => setSlot("start")}
                  onClear={() => patch({ startId: null })}
                />
                <FrameSlot
                  label="End"
                  blobId={endId}
                  onOpen={() => setSlot("end")}
                  onClear={() => patch({ endId: null })}
                />
              </div>
              {slot ? (
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p className="text-sm font-medium">Choose the {slot}</p>
                    <Button variant="ghost" className="px-2" onClick={() => setSlot(null)}>
                      Close
                    </Button>
                  </div>
                  {frames.length === 0 ? (
                    <p className="text-sm text-muted">
                      Shoot some photos first. They show up here.
                    </p>
                  ) : (
                    <ul className="grid grid-cols-3 gap-2">
                      {frames.map((frame) => {
                        if (!frame.blobId) return null;
                        const blobId = frame.blobId;
                        const on = blobId === (slot === "start" ? startId : endId);
                        return (
                          <li key={frame.id}>
                            <button
                              type="button"
                              aria-pressed={on}
                              onClick={() => chooseFrame(blobId)}
                              className={`block w-full overflow-hidden rounded-md border text-left ${on ? "border-ink" : "border-line"}`}
                            >
                              <BlobImage
                                blobId={blobId}
                                alt=""
                                className="aspect-[3/4] w-full object-cover"
                              />
                              <span className="block truncate px-1.5 py-1 text-xs">
                                {frame.title}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
              <div className="mt-4">
                <FieldLabel htmlFor="motion">Motion</FieldLabel>
                <TextArea
                  id="motion"
                  value={motion}
                  maxLength={400}
                  placeholder="She turns toward the window and the pallu shifts."
                  onChange={(event) => patch({ motion: event.target.value })}
                />
              </div>
            </section>
          ) : (
            <section className="mb-6">
              <p className="mb-3 text-sm leading-relaxed text-muted">
                Choose one or two. Each needs a face and a body photo.
              </p>
              <ul className="mb-4 flex gap-2 overflow-x-auto">
                {personas.map((person) => {
                  const on = personaIds.includes(person.id);
                  return (
                    <li key={person.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        className={`min-h-11 rounded-full border px-3 text-sm ${on ? "border-ink bg-ink text-paper" : "border-line"}`}
                        onClick={() =>
                          patch({
                            personaIds: on
                              ? personaIds.filter((id) => id !== person.id)
                              : [...personaIds, person.id].slice(0, 2),
                          })
                        }
                      >
                        {person.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ActLook
                people={chosen}
                environment={environment}
                costumes={costumes}
                links={overrideLinks}
                linking={linkingPart}
                onEnvironment={setEnvironment}
                onCostume={(personaId, patch) =>
                  setCostumes((current) => {
                    const existing =
                      current.find((item) => item.personaId === personaId) ??
                      emptyCostume(personaId);
                    return [
                      ...current.filter((item) => item.personaId !== personaId),
                      { ...existing, ...patch },
                    ];
                  })
                }
                onLinkChange={(id, value) =>
                  setOverrideLinks((current) => ({ ...current, [id]: value }))
                }
                onFiles={(id, files) => void saveActFile(id, files)}
                onRemove={(id) => void clearActImage(id)}
                onLink={(id, event) => void readActLink(id, event)}
              />
            </section>
          )}

          <div className="mb-4">
            <Label side="Optional">04 Product or props</Label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => productRef.current?.click()}
                onPaste={(event) => {
                  const file = [...event.clipboardData.files].find((item) =>
                    item.type.startsWith("image/"),
                  );
                  if (!file) return;
                  event.preventDefault();
                  void setProduct(file);
                }}
                className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-line bg-paper-2 text-center text-sm text-muted"
              >
                {productBlobId ? (
                  <BlobImage
                    blobId={productBlobId}
                    alt="Product"
                    className="size-full object-cover"
                  />
                ) : (
                  "Add product"
                )}
              </button>
              <div className="min-w-0 flex-1">
                <FieldLabel htmlFor="product-note">How it’s used</FieldLabel>
                <TextArea
                  id="product-note"
                  value={productNote}
                  maxLength={300}
                  placeholder="She holds the bottle and turns the label to the camera."
                  onChange={(event) => patch({ productNote: event.target.value })}
                />
              </div>
            </div>
            <input
              ref={productRef}
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void setProduct(file);
                event.target.value = "";
              }}
            />
            {productBlobId ? (
              <Button
                variant="ghost"
                className="mt-2 px-2"
                onClick={() => {
                  void deleteBlob(productBlobId);
                  patch({ productBlobId: null });
                }}
              >
                Remove product
              </Button>
            ) : null}
          </div>
          <div className="mb-4">
            <Label>05 Scene</Label>
            <TextArea
              id="description"
              aria-label="Describe the scene"
              value={description}
              maxLength={500}
              placeholder="Describe the scene and what happens in it"
              onChange={(event) => patch({ description: event.target.value })}
            />
          </div>
          <ShotSummary
            shots={shots}
            length={draft.length}
            hasProduct={Boolean(productBlobId || productNote.trim())}
            toneOf={toneOf}
            onShots={(next) => patch({ shots: next })}
          />
        </div>
        <div className="lg:sticky lg:top-24">
          <div className="mb-5">
            <Label>07 Tone of voice</Label>
            <p className="mb-2.5 px-1 text-[13px] leading-[18px] text-muted">
              Used in every shot set to Default.
            </p>
            {each ? (
              <div className="mb-2.5 grid grid-cols-2 gap-2">
                {speakers.map((person) => (
                  <Choice
                    key={person.id}
                    explore
                    on={person.id === speaking?.id}
                    className="truncate"
                    onClick={() => setToneFor(person.id)}
                  >
                    {person.name}
                  </Choice>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {VOICE_TONES.map((item) => {
                const current = each && speaking ? draft.tones[speaking.id] : tone;
                const next = current === item.id ? "" : item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={current === item.id}
                    className={`min-h-11 rounded-full border px-3 text-sm ${current === item.id ? "border-ink bg-ink text-paper" : "border-line"}`}
                    onClick={() =>
                      patch(
                        each && speaking
                          ? { tones: { ...draft.tones, [speaking.id]: next } }
                          : { tone: next },
                      )
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
          <VoicePick
            personas={mode === "act" ? chosen : personas}
            voiceId={voiceId}
            onPick={(id) => patch({ voiceId: id })}
          />
          <div className="mb-4">
            <FieldLabel htmlFor="clip-name">Name</FieldLabel>
            <TextField
              id="clip-name"
              value={draft.name}
              maxLength={60}
              placeholder="Window turn"
              onChange={(event) => patch({ name: event.target.value })}
            />
          </div>
          <div className="mb-5">
            <Label>08 Length</Label>
            <select
              aria-label="Clip length"
              value={draft.length}
              onChange={(event) => patch({ length: Number(event.target.value) })}
              className="h-12 w-full rounded-md border border-[#b8b8b8] bg-card px-2.5 text-base"
            >
              <option value={0}>
                {shots.length
                  ? `Match shots, ${clipLength(shots, 0)} sec`
                  : `${clipLength(shots, 0)} sec, until you add shots`}
              </option>
              {CLIP_LENGTHS.map((secs) => (
                <option key={secs} value={secs}>
                  {secs} sec
                </option>
              ))}
            </select>
            {lengthNote ? (
              <p
                className={`mt-1.5 px-1 text-[13px] leading-[18px] ${over > 0 ? "font-semibold text-danger" : "text-muted"}`}
              >
                {lengthNote}
              </p>
            ) : null}
          </div>
          <Button full disabled={busy} onClick={() => void make()}>
            {busy ? "Starting" : `Shoot ${duration}-second clip`}
          </Button>
          <div className="mt-2 empty:hidden">
            <LeftToday />
          </div>
          {error ? (
            <p role="alert" className="mt-3 text-sm leading-relaxed text-danger">
              {error}
            </p>
          ) : null}
          <Button variant="ghost" className="mt-2 px-1" onClick={() => setConfirmNew(true)}>
            Clear and start a new clip
          </Button>
        </div>
      </div>
      {confirmNew ? (
        <ConfirmBox
          title="Start a new clip?"
          body="This clears the pictures, scene and shot list on this page. Clips you’ve already made stay in Edit."
          confirm="Clear"
          onKeep={() => setConfirmNew(false)}
          onConfirm={() => {
            const old = [
              productBlobId,
              environment.blobId,
              videoRefId,
              ...costumes.map((costume) => costume.blobId),
            ];
            for (const id of old) if (id) void deleteBlob(id);
            patch({ ...emptyDraft(), mode });
            setConfirmNew(false);
            window.scrollTo(0, 0);
          }}
        />
      ) : null}
    </>
  );
}

function VideoReference({ blobId }: { blobId: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let revoke = "";
    let dead = false;
    void getBlob(blobId).then((blob) => {
      if (!blob || dead) return;
      revoke = URL.createObjectURL(blob);
      setUrl(revoke);
    });
    return () => {
      dead = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [blobId]);
  if (!url) return <p className="text-sm text-muted">Opening the video…</p>;
  return (
    <video
      src={url}
      controls
      playsInline
      className="aspect-[9/16] max-h-72 w-full rounded-md bg-ink object-contain"
    />
  );
}

function VoicePick({
  personas,
  voiceId,
  onPick,
}: {
  personas: {
    id: string;
    name: string;
    voices?: { id: string; name: string; tone: string; isDefault: boolean }[];
  }[];
  voiceId: string | null;
  onPick: (id: string | null) => void;
}) {
  const voices = personas.flatMap((person) =>
    (person.voices ?? []).map((voice) => ({ ...voice, person: person.name })),
  );
  if (!voices.length) return null;
  return (
    <div className="mb-4">
      <p className="mb-2 text-sm font-medium">Saved voice</p>
      <div className="flex flex-wrap gap-2">
        {voices.map((voice) => {
          const on = voiceId ? voiceId === voice.id : voice.isDefault;
          return (
            <button
              key={voice.id}
              type="button"
              aria-pressed={on}
              className={`min-h-11 rounded-full border px-3 text-sm ${on ? "border-ink bg-ink text-paper" : "border-line"}`}
              onClick={() => onPick(voiceId === voice.id ? null : voice.id)}
            >
              {voice.person} · {voice.name}
              {voice.isDefault ? " · Default" : ""}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ActLook({
  people,
  environment,
  costumes,
  links,
  linking,
  onEnvironment,
  onCostume,
  onLinkChange,
  onFiles,
  onRemove,
  onLink,
}: {
  people: { id: string; name: string }[];
  environment: SceneOverride;
  costumes: PersonaCostume[];
  links: Record<string, string>;
  linking: string | null;
  onEnvironment: (next: SceneOverride) => void;
  onCostume: (personaId: string, patch: Partial<PersonaCostume>) => void;
  onLinkChange: (id: string, value: string) => void;
  onFiles: (id: string, files: FileList | null) => void;
  onRemove: (id: string) => void;
  onLink: (id: string, event: FormEvent) => void;
}) {
  return (
    <div className="mb-4">
      <div className="mb-5">
        <OverrideCard
          id="environment"
          label="Environment"
          enabled={environment.enabled}
          note={environment.note}
          blobId={environment.blobId}
          link={links.environment ?? ""}
          linking={linking === "environment"}
          onToggle={(enabled) => onEnvironment({ ...environment, enabled })}
          onNote={(note) =>
            onEnvironment({
              ...environment,
              note,
              enabled: Boolean(note.trim() || environment.blobId),
            })
          }
          onFiles={(files) => onFiles("environment", files)}
          onRemove={() => onRemove("environment")}
          onLinkChange={(value) => onLinkChange("environment", value)}
          onLink={(event) => onLink("environment", event)}
        />
      </div>
      {people.length === 0 ? (
        <p className="mb-4 text-sm text-muted">Select a model to set a costume.</p>
      ) : null}
      <div className="grid gap-5">
        {people.map((person) => {
          const item =
            costumes.find((entry) => entry.personaId === person.id) ?? emptyCostume(person.id);
          const key = `costume:${person.id}`;
          return (
            <OverrideCard
              key={person.id}
              id={key}
              label={`${person.name}’s costume`}
              enabled={item.enabled}
              note={item.note}
              blobId={item.blobId}
              link={links[key] ?? ""}
              linking={linking === key}
              onToggle={(enabled) => onCostume(person.id, { enabled })}
              onNote={(note) =>
                onCostume(person.id, { note, enabled: Boolean(note.trim() || item.blobId) })
              }
              onFiles={(files) => onFiles(key, files)}
              onRemove={() => onRemove(key)}
              onLinkChange={(value) => onLinkChange(key, value)}
              onLink={(event) => onLink(key, event)}
            />
          );
        })}
      </div>
    </div>
  );
}

function FrameSlot({
  label,
  blobId,
  onOpen,
  onClear,
}: {
  label: string;
  blobId: string | null;
  onOpen: () => void;
  onClear: () => void;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onOpen}
        className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-md border border-dashed border-[#b8b8b8] bg-card text-sm font-semibold"
      >
        {blobId ? <BlobImage blobId={blobId} alt="" className="size-full object-cover" /> : label}
      </button>
      {blobId ? (
        <button
          type="button"
          aria-label={`Remove ${label.toLowerCase()} picture`}
          className="absolute right-0 top-0 flex size-11 items-center justify-center"
          onClick={onClear}
        >
          <span className="flex size-6 items-center justify-center rounded-full bg-ink text-card">
            <CrossIcon size={14} />
          </span>
        </button>
      ) : null}
      {blobId ? <span className="mt-1 block text-center text-xs text-muted">{label}</span> : null}
    </div>
  );
}
