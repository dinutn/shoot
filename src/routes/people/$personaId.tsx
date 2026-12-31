import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { BodyFigure } from "@/components/take/body-figure";
import { ArrowIcon, CrossIcon, NextIcon, CropIcon } from "@/components/take/icons";
import {
  checkFaces,
  FACE_LINES,
  faceKey,
  faceLine,
  guessViews,
  measuredFace,
  measureFrame,
  setFaceLine,
  unmeasured,
  type FaceCheck,
  type PhotoProblem,
} from "@/lib/take/likeness";
import { useAdmin } from "@/lib/take/admin";
import { applyShape, readBodyShape, shownShape, silhouettes } from "@/lib/take/shape";
import { isSampleSpace } from "@/lib/take/space";
import { PhotoPicker, type LinkPhoto } from "@/components/take/photo-picker";
import { ExportSheet } from "@/components/take/transfer";
import { ViewSlots } from "@/components/take/view-slots";
import { CropScreen } from "@/components/take/crop-image";
import {
  Choice,
  ConfirmBox,
  Sheet,
  Lightbox,
  lightboxButton,
  LinkField,
  UndoBar,
  useUndo,
} from "@/components/take/parts";
import { BackButton, BackLink, Label, PageTitle, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField, useCaretValue } from "@/components/ui/field";
import { deleteBlob, getBlob, putBlob } from "@/lib/take/db";
import {
  analyzePersona,
  fetchInstagram,
  measureDefault,
  pullImage,
  pullPublicImage,
  readGrokImagine,
  speakVoice,
} from "@/lib/take/functions";
import { instagramTarget } from "@/lib/take/ig-parse";
import { grokPostTarget } from "@/lib/take/grok-link";
import { blobToDataUrl, bodyOutline, dataUrlToBlob, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import {
  BODY_VIEWS,
  DEFAULT_SUGGESTIONS,
  GENERATED_VOICES,
  PHOTO_LIMIT,
  VOICE_TONES,
  bodyViewLabel,
  coverBlobId,
  photoTips,
  photoKey,
  BODY_SIZES,
  BUST_SHAPES,
  bustShapeLabel,
  bustMeasureLine,
  bustMath,
  cupInches,
  CUP_SIZES,
  gluteShapes,
  gluteMath,
  modelSex,
  type ModelSex,
  viewIsOpen,
  viewsFor,
  withViews,
  photosOf,
  pickBodyPhotos,
  printDefaultScale,
  stampConfidence,
  type Analysis,
  type BodyForm,
  type Persona,
  type PersonaDefault,
  type PersonaPhoto,
  type PersonaVoice,
  type PhotoKind,
  type VoiceTone,
} from "@/lib/take/types";

const ITEMS = ["face", "body", "defaults", "voice", "measurements"] as const;
type Item = (typeof ITEMS)[number];
import { errorWords, refreshUsage } from "@/lib/take/usage";

export const Route = createFileRoute("/people/$personaId")({
  validateSearch: (search: Record<string, unknown>): { item?: Item } => ({
    item: ITEMS.find((item) => item === search.item),
  }),
  component: PersonaPage,
});

function message(error: unknown): string {
  return errorWords(error);
}

function PersonaPage() {
  const { personaId } = Route.useParams();
  const ready = useStudio((state) => state.ready);
  const persona = useStudio((state) => state.personas.find((item) => item.id === personaId));
  if (!ready) return <p className="text-sm text-muted">Opening your desk…</p>;
  if (!persona) {
    return (
      <>
        <BackLink to="/people" label="Models" />
        <p className="text-sm text-muted">This model isn’t on this device.</p>
      </>
    );
  }
  return <PersonaEditor key={persona.id} personaId={persona.id} />;
}

function PersonaEditor({ personaId }: { personaId: string }) {
  const navigate = useNavigate();
  const { item } = Route.useSearch();
  const persona = useStudio((state) => state.personas.find((item) => item.id === personaId));
  const patchPersona = useStudio((state) => state.patchPersona);
  const addPhotos = useStudio((state) => state.addPhotos);
  const addPhotoBlobs = useStudio((state) => state.addPhotoBlobs);
  const removePhoto = useStudio((state) => state.removePhoto);
  const replacePhotoImage = useStudio((state) => state.replacePhotoImage);
  const setCover = useStudio((state) => state.setCover);
  const addGrokSource = useStudio((state) => state.addGrokSource);
  const patchGrokSource = useStudio((state) => state.patchGrokSource);
  const removeGrokSource = useStudio((state) => state.removeGrokSource);
  const removePersona = useStudio((state) => state.removePersona);
  const createPost = useStudio((state) => state.createPost);
  const patchPost = useStudio((state) => state.patchPost);
  const bodyEdits = useAdmin((state) => state.bodyEdits);
  const loadAdmin = useAdmin((state) => state.load);
  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);
  const [links, setLinks] = useState({ face: "", body: "" });
  const [grokLink, setGrokLink] = useState("");
  const [readingGrok, setReadingGrok] = useState(false);
  const [linking, setLinking] = useState<PhotoKind | null>(null);
  const [reading, setReading] = useState(false);
  /** The photos behind a link that had several, waiting to be chosen from. */
  const [picking, setPicking] = useState<{
    kind: PhotoKind;
    photos: LinkPhoto[];
    from: Map<string, string>;
  } | null>(null);
  const kind = item === "face" || item === "body" ? item : null;
  const unsorted =
    persona && kind
      ? photosOf(persona, kind)
          .filter((photo) => !photo.view && viewIsOpen(photo))
          .map((photo) => photo.blobId)
          .join()
      : "";
  useEffect(() => {
    // Photos find their own place among the views. Visitors only look around, so not for them.
    if (!kind || !unsorted || isSampleSpace()) return;
    const find = () => useStudio.getState().personas.find((entry) => entry.id === personaId);
    const now = find();
    if (!now) return;
    void guessViews(now, kind).then((views) => {
      const latest = find();
      if (latest && views.size)
        void patchPersona(personaId, { photos: withViews(latest.photos, views) });
    });
  }, [kind, unsorted, personaId, patchPersona]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [item]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);

  if (!persona) return <p className="text-sm text-muted">This model isn’t on this device.</p>;

  const analysis = persona.analysis;

  async function shootWith() {
    const id = await createPost();
    await patchPost(id, { personaIds: [personaId], personaId });
    await navigate({ to: "/posts/$postId", params: { postId: id }, search: { step: "shoot" } });
  }

  function updateAnalysis(next: Analysis) {
    void patchPersona(personaId, { analysis: next });
  }

  async function onFiles(kind: PhotoKind, list: FileList | File[] | null) {
    if (!list?.length) return;
    setError("");
    setNotice("");
    try {
      const warning = await addPhotos(personaId, [...list], kind);
      if (warning) setNotice(warning);
    } catch (err) {
      setError(message(err));
    }
  }

  async function addView(kind: PhotoKind, view: string, file: File) {
    setError("");
    setNotice("");
    try {
      const blob = await fileToJpegBlob(file, 1600, 0.86);
      const warning = await addPhotoBlobs(personaId, [{ blob, view }], kind);
      if (warning) setNotice(warning);
    } catch (err) {
      setError(message(err));
    }
  }

  async function onLink(kind: PhotoKind) {
    const parts = links[kind]
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .slice(0, PHOTO_LIMIT);
    if (!parts.length || !persona) return;
    const room = PHOTO_LIMIT - photosOf(persona, kind).length;
    if (room <= 0) {
      setError(kind === "face" ? "Six face photos is the limit." : "Six body photos is the limit.");
      return;
    }
    setLinking(kind);
    setError("");
    setNotice("");
    const blobs: { blob: Blob; sourceUrl: string }[] = [];
    const problems: string[] = [];
    let several = false;
    try {
      for (const part of parts) {
        if (blobs.length >= 20) break;
        const target = instagramTarget(part);
        if (grokPostTarget(part)) {
          const result = await readGrokImagine({ data: { url: part } });
          if (!result.ok) {
            problems.push(result.error);
            continue;
          }
          const pictures = [
            result.posterDataUrl,
            ...result.references.map((reference) => reference.dataUrl),
          ].filter(Boolean);
          if (!pictures.length) {
            problems.push("That Grok Imagine link had no image.");
            continue;
          }
          if (pictures.length > 1) several = true;
          for (const dataUrl of pictures) {
            if (blobs.length >= 20) break;
            blobs.push({
              blob: await fileToJpegBlob(dataUrlToBlob(dataUrl), 1600, 0.86),
              sourceUrl: part,
            });
          }
          const already = (persona.grokSources ?? []).some((source) => source.url === part);
          if (!already) {
            await addGrokSource(personaId, {
              url: part,
              kind: result.kind,
              seed: result.seed,
              visualIdentity: result.visualIdentity,
              voice: result.voice,
              model: result.model,
              prompt: result.prompt,
              poster: null,
              references: [],
            });
          }
          continue;
        }
        if (target.ok && target.type === "post") {
          const fetched = await fetchInstagram({ data: { url: part } });
          if (!fetched.ok) {
            problems.push(fetched.error);
            continue;
          }
          if (fetched.images.length > 1) several = true;
          for (const imageUrl of fetched.images) {
            if (blobs.length >= 20) break;
            const pulled = await pullImage({ data: { url: imageUrl } });
            if (!pulled.ok) {
              problems.push(pulled.error);
              continue;
            }
            blobs.push({
              blob: await fileToJpegBlob(dataUrlToBlob(pulled.dataUrl), 1600, 0.86),
              sourceUrl: part,
            });
          }
          continue;
        }
        const imageUrl = target.ok && target.type === "cdn" ? target.imageUrl : part;
        const pulled =
          target.ok && target.type === "cdn"
            ? await pullImage({ data: { url: imageUrl } })
            : await pullPublicImage({ data: { url: imageUrl } });
        if (!pulled.ok) {
          problems.push(pulled.error);
          continue;
        }
        blobs.push({
          blob: await fileToJpegBlob(dataUrlToBlob(pulled.dataUrl), 1600, 0.86),
          sourceUrl: part,
        });
      }
      if (!blobs.length) {
        setError(problems[0] ?? "Couldn’t read that link.");
        return;
      }
      setLinks((current) => ({ ...current, [kind]: "" }));
      if (several && blobs.length > 1) {
        const photos = blobs.map((entry) => ({ key: crypto.randomUUID(), blob: entry.blob }));
        setPicking({
          kind,
          photos,
          from: new Map(photos.map((photo, index) => [photo.key, blobs[index]?.sourceUrl ?? ""])),
        });
        return;
      }
      const warning = await addPhotoBlobs(personaId, blobs, kind);
      const notes = [`Added ${blobs.length} ${kind} photo${blobs.length === 1 ? "" : "s"}.`];
      if (warning) notes.push(warning);
      if (problems.length) notes.push("Some links couldn’t be read.");
      setNotice(notes.join(" "));
    } catch (err) {
      setError(message(err));
    } finally {
      setLinking(null);
    }
  }

  async function addGrok(event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = form instanceof HTMLFormElement ? form.elements.namedItem("grok-link") : null;
    const url = (field instanceof HTMLInputElement ? field.value : grokLink).trim();
    if (!url) {
      setError("Paste a Grok Imagine image or video link.");
      return;
    }
    setReadingGrok(true);
    setError("");
    setNotice("");
    try {
      const result = await readGrokImagine({ data: { url } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const poster = result.posterDataUrl
        ? await fileToJpegBlob(dataUrlToBlob(result.posterDataUrl), 1600, 0.86)
        : null;
      const references: { label: string; blob: Blob }[] = [];
      for (const reference of result.references) {
        try {
          references.push({
            label: reference.label,
            blob: await fileToJpegBlob(dataUrlToBlob(reference.dataUrl), 1280, 0.84),
          });
        } catch {
          // Skip a reference that will not decode.
        }
      }
      const warning = await addGrokSource(personaId, {
        url,
        kind: result.kind,
        seed: result.seed,
        visualIdentity: result.visualIdentity,
        voice: result.voice,
        model: result.model,
        prompt: result.prompt,
        poster,
        references,
      });
      if (warning) setNotice(warning);
      else {
        const missing = [
          result.seed ? "" : "No seed was on the link.",
          result.voice ? "" : "No voice reference was on the link.",
          references.length ? "" : "No extra reference images were on the link.",
        ].filter(Boolean);
        setNotice(
          missing.length
            ? `Read the ${result.kind}. ${missing.join(" ")} You can type a seed or voice below.`
            : `Read the ${result.kind}, seed ${result.seed}, and ${references.length} reference${references.length === 1 ? "" : "s"}.`,
        );
      }
      setGrokLink("");
    } catch (err) {
      setError(message(err));
    } finally {
      setReadingGrok(false);
    }
  }

  async function readPerson() {
    if (!persona || !persona.photos.length) {
      setError("Add a face or body photo.");
      return;
    }
    const trimmed = persona.name.trim();
    if (!trimmed) {
      setError("Give them a name first.");
      return;
    }
    if (trimmed !== persona.name) void patchPersona(personaId, { name: trimmed });
    setReading(true);
    setError("");
    setNotice("");
    try {
      const faces = photosOf(persona, "face");
      const bodies = pickBodyPhotos(photosOf(persona, "body"), 6);
      const cover = faces.find((photo) => photo.id === persona.coverPhotoId) ?? faces[0];
      const facePick: PersonaPhoto[] = [];
      if (cover) facePick.push(cover);
      for (const photo of faces) {
        if (!facePick.some((item) => item.id === photo.id)) facePick.push(photo);
      }
      const ordered = [...facePick, ...bodies];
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
      if (!images.length) throw new Error("Those photos couldn’t be read. Add them again.");
      const note = (persona.grokSources ?? [])
        .map((source) => source.visualIdentity)
        .filter(Boolean)
        .join("\n")
        .slice(0, 700);
      const result = await analyzePersona({
        data: { images, faceCount: loadedFaces, note, views, sex: modelSex(persona.sex) },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const previous = persona.analysis?.body?.form ?? null;
      const keepForm = persona.origin === "ai" && (persona.shapeMode === "chosen" || persona.shapeMode === "custom");
      const kept = {
        ...result.analysis,
        body: {
          ...result.analysis.body,
          form: keepForm ? previous ?? result.analysis.body.form : result.analysis.body.form,
        },
      };
      await patchPersona(personaId, {
        analysis: stampConfidence(kept, { ...persona, name: trimmed }),
        name: trimmed,
        photos: withViews(
          useStudio.getState().personas.find((entry) => entry.id === personaId)?.photos ??
            persona.photos,
          new Map(sent.map((photo, index) => [photo.id, result.views[index] ?? ""])),
        ),
      });
      let bodyFigureId = persona.bodyFigureId ?? null;
      if (result.analysis.body.form && photosOf(persona, "body").length) {
        try {
          const nextId = crypto.randomUUID();
          await putBlob(nextId, await bodyOutline(result.analysis.body.form));
          if (persona.bodyFigureId && persona.bodyFigureId !== nextId)
            await deleteBlob(persona.bodyFigureId);
          bodyFigureId = nextId;
          await patchPersona(personaId, { bodyFigureId });
        } catch (err) {
          setError(
            message(err) === "Load failed"
              ? "The body diagram didn’t draw. The reading was saved."
              : message(err),
          );
        }
      }
      setNotice(
        bodies.length
          ? "Photos checked. The tips and measurements are up to date."
          : "Photos checked. With no body photo, height and weight are a weaker guess.",
      );
    } catch (err) {
      const text = message(err);
      setError(text === "Load failed" ? "The reading didn’t load. Try again." : text);
    } finally {
      setReading(false);
    }
  }

  const faces = photosOf(persona, "face");
  const bodies = photosOf(persona, "body");
  const read = analysis && !analysis.refused ? analysis : null;
  const open = (next: Item) =>
    void navigate({ to: "/people/$personaId", params: { personaId }, search: { item: next } });
  const overview = () =>
    void navigate({ to: "/people/$personaId", params: { personaId }, search: {} });

  const messages = (
    <>
      {reading ? (
        <p role="status" className="text-sm text-muted">
          Checking face, hair and build…
        </p>
      ) : null}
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

  if (item === "face" || item === "body") {
    return (
      <>
        <BackButton label={persona.name} onClick={overview} />
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
          <div>
            <PhotoLane
              key={item}
              kind={item}
              title={item === "face" ? "Face" : "Body type"}
              lede={
                item === "face"
                  ? "Select a photo, then Edit, to crop it, upscale it, or clean it up. Every photo is used in each shoot."
                  : "Add any clothed photos, even casual ones. Every one is used in each shoot."
              }
              photos={item === "face" ? faces : bodies}
              coverId={item === "face" ? persona.coverPhotoId : null}
              link={links[item]}
              linking={linking === item}
              busy={linking !== null}
              onLinkChange={(value) => setLinks((current) => ({ ...current, [item]: value }))}
              onFiles={(list) => void onFiles(item, list)}
              onSubmitLink={() => void onLink(item)}
              onCover={(photoId) => void setCover(personaId, photoId)}
              onView={(photoId, view) =>
                void patchPersona(personaId, {
                  photos: persona.photos.map((photo) =>
                    photo.id === photoId ? { ...photo, view, viewBy: "person" as const } : photo,
                  ),
                })
              }
              onSlot={(view, file) => void addView(item, view, file)}
              onRemove={(photoId) => void removePhoto(personaId, photoId)}
              onReplace={(photoId, blob, cropped) =>
                replacePhotoImage(personaId, photoId, blob, cropped)
              }
              messages={messages}
            />
          </div>
          <div className="mt-5 lg:mt-0">
            {item === "face" ? (
              <FaceMatch persona={persona} />
            ) : (
              <BodyRead persona={persona} read={read} />
            )}
            <Tips
              title={item === "face" ? "To get a closer face" : "To get a closer body"}
              tips={photoTips(persona)[item === "face" ? "faceTips" : "bodyTips"]}
            />
            <Button
              className="mt-3"
              full
              variant="secondary"
              onClick={() => void readPerson()}
              disabled={reading || persona.photos.length === 0}
            >
              {reading ? "Checking" : analysis ? "Check photos again" : "Check photos"}
            </Button>
          </div>
        </div>
        {picking ? (
          <Sheet title="Choose photos" onClose={() => setPicking(null)}>
            <PhotoPicker
              photos={picking.photos}
              room={PHOTO_LIMIT - photosOf(persona, picking.kind).length}
              onAdd={async (photos) => {
                try {
                  await addPhotoBlobs(
                    personaId,
                    photos.map(({ key, blob }) => ({ blob, sourceUrl: picking.from.get(key) })),
                    picking.kind,
                  );
                } catch (err) {
                  setError(message(err));
                }
                setPicking(null);
              }}
            />
          </Sheet>
        ) : null}
      </>
    );
  }

  if (item === "defaults") {
    return (
      <div className="max-w-2xl">
        <BackButton label={persona.name} onClick={overview} />
        <PageTitle
          title="Defaults"
          lede={`Always kept on ${persona.name}, unless a shoot changes it.`}
        />
        <div className="mb-3 empty:hidden">{messages}</div>
        <DefaultsBox
          persona={persona}
          onChange={(defaults) => void patchPersona(personaId, { defaults })}
          onError={setError}
        />
      </div>
    );
  }

  if (item === "voice") {
    return (
      <div className="max-w-2xl">
        <BackButton label={persona.name} onClick={overview} />
        <PageTitle
          title="Voice"
          lede="Make one or add a sample. The one marked Default is used in videos."
        />
        <div className="mb-3 empty:hidden">{messages}</div>
        <VoiceBox
          persona={persona}
          onChange={(voices) => void patchPersona(personaId, { voices })}
          onError={setError}
        />
      </div>
    );
  }

  if (item === "measurements") {
    const sex = modelSex(persona.sex);
    const form = read?.body.form ?? null;
    const shapeName = shownShape(form, sex, persona.shapeMode, persona.chosenShape);
    const detected = form ? readBodyShape(form, sex).name : "";
    return (
      <div className="max-w-2xl">
        <BackButton label={persona.name} onClick={overview} />
        <PageTitle
          title={persona.origin === "real" ? "Body" : "Body shape"}
          lede={
            persona.origin === "real"
              ? "Read from the photos. Shape and sizes stay as they are. Only height and weight can be set."
              : persona.origin === "ai"
                ? "The photos set the shape. Pick another if you want. Changing a size, the bust, or the glute makes it custom."
                : "Say if this is an AI model or a real person."
          }
        />
        <div className="grid gap-4">
          {messages}
          <OriginChoice persona={persona} onPick={(origin) => void patchPersona(personaId, { origin })} />
          {persona.origin === "ai" && read?.body.form ? (
            <Panel>
              <p className="text-[13px] leading-[18px] text-muted">
                {persona.shapeMode === "custom"
                  ? "Custom"
                  : persona.shapeMode === "chosen"
                    ? "Your shape"
                    : "From the photos"}
              </p>
              <p className="text-lg font-bold leading-6 tracking-tight">{shapeName || "Not yet"}</p>
              <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Body shape">
                {silhouettes(sex).map((name) => (
                  <Choice
                    key={name}
                    on={persona.shapeMode !== "custom" && shapeName === name}
                    onClick={() => {
                      const next = applyShape(read.body.form!, sex, name);
                      void patchPersona(personaId, {
                        analysis: { ...read, body: { ...read.body, form: next } },
                        shapeMode: name === detected ? "detected" : "chosen",
                        chosenShape: name === detected ? "" : name,
                      });
                    }}
                  >
                    {name}
                  </Choice>
                ))}
              </div>
              {persona.shapeMode !== "detected" ? (
                <button
                  type="button"
                  className="mt-3 text-sm font-semibold underline"
                  onClick={() => void patchPersona(personaId, { shapeMode: "detected", chosenShape: "" })}
                >
                  Use the shape in the photos
                </button>
              ) : null}
              <p className="mt-3 text-sm leading-5">
                Glute size {read.body.form.glute.toFixed(2)} head-widths
                {read.body.form.gluteShape ? `, ${read.body.form.gluteShape}` : ""}.
              </p>
              <BodyFigure
                form={read.body.form}
                editable={bodyEdits}
                sex={sex}
                onChange={(next) =>
                  void patchPersona(personaId, {
                    analysis: { ...read, body: { ...read.body, form: next } },
                    shapeMode: "custom",
                    chosenShape: "",
                  })
                }
              />
              <BodySizes
                form={read.body.form}
                editable={bodyEdits}
                sex={sex}
                onChange={(next) =>
                  void patchPersona(personaId, {
                    analysis: { ...read, body: { ...read.body, form: next } },
                    shapeMode: "custom",
                    chosenShape: "",
                  })
                }
              />
            </Panel>
          ) : null}
          {persona.origin === "ai" && !form ? (
            <p className="px-1 text-sm text-muted">Check the photos to set the shape.</p>
          ) : null}
          {persona.origin === "real" ? (
            <p className="px-1 text-sm text-muted">
              Body shape and measurements are not shown for a real person.
            </p>
          ) : null}
          {read && persona.origin ? (
            <Panel className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel htmlFor="height" hint="cm">
                  Height
                </FieldLabel>
                <TextField
                  id="height"
                  inputMode="numeric"
                  disabled={persona.origin === "ai" && !bodyEdits}
                  value={read.stature.heightCm ?? ""}
                  onChange={(event) =>
                    updateAnalysis({
                      ...read,
                      stature: { ...read.stature, heightCm: numberOrNull(event.target.value) },
                    })
                  }
                />
              </div>
              <div>
                <FieldLabel htmlFor="weight" hint="kg">
                  Weight
                </FieldLabel>
                <TextField
                  id="weight"
                  inputMode="numeric"
                  disabled={persona.origin === "ai" && !bodyEdits}
                  value={read.stature.weightKg ?? ""}
                  onChange={(event) =>
                    updateAnalysis({
                      ...read,
                      stature: { ...read.stature, weightKg: numberOrNull(event.target.value) },
                    })
                  }
                />
              </div>
            </Panel>
          ) : null}
          {persona.origin ? (
            <Button
              full
              variant="secondary"
              onClick={() => void readPerson()}
              disabled={reading || persona.photos.length === 0}
            >
              {reading ? "Checking" : analysis ? "Check photos again" : "Check photos"}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const defaultsOn = persona.defaults.filter((entry) => entry.enabled);
  const voice = persona.voices.find((entry) => entry.isDefault) ?? persona.voices[0];
  return (
    <>
      <BackLink to="/people" label="Models" />
      <div className="mb-5 flex items-center gap-3.5 px-1">
        <BlobImage blobId={coverBlobId(persona)} alt="" className="size-16 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1">
          <label htmlFor="persona-name" className="sr-only">
            Name
          </label>
          <NameField
            id="persona-name"
            value={persona.name}
            onChange={(name) => void patchPersona(personaId, { name })}
            onCommit={(name) => {
              const trimmed = name.trim();
              if (!trimmed) void patchPersona(personaId, { name: "Untitled" });
              else if (trimmed !== name) void patchPersona(personaId, { name: trimmed });
            }}
          />
          <p className="text-[13px] leading-[18px] text-muted">Tap the name to change it</p>
          <div className="mt-3">
            <p className="mb-2 text-[13px] leading-[18px] text-muted">
              {persona.origin ? "Kind of model" : "Is this an AI model or a real person?"}
            </p>
            <OriginChoice persona={persona} onPick={(origin) => void patchPersona(personaId, { origin })} />
          </div>
          <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Model">
            {(["female", "male"] as const).map((sex) => (
              <Choice
                key={sex}
                on={modelSex(persona.sex) === sex}
                onClick={() => void patchPersona(personaId, setSex(persona, sex))}
              >
                {sex === "female" ? "Female" : "Male"}
              </Choice>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start lg:gap-8">
        <section>
          <Label>Face match</Label>
          <Panel>
            <FaceScore persona={persona} />
          </Panel>
          <Button
            className="mt-2.5"
            full
            variant="secondary"
            onClick={() => void readPerson()}
            disabled={reading || persona.photos.length === 0}
          >
            {reading ? "Checking" : analysis ? "Check photos again" : "Check photos"}
          </Button>
          <div className="mt-2 px-1 empty:hidden">{messages}</div>
        </section>

        <div className="grid gap-5">
          <section>
            <Label>Profile architecture</Label>
            <div className="grid gap-2">
              <RowGroup title="Identity">
                <Row
                  label="Face"
                  photos={faces}
                  status={count(faces.length)}
                  onOpen={() => open("face")}
                />
                <Row
                  label="Body type"
                  photos={bodies}
                  status={count(bodies.length)}
                  onOpen={() => open("body")}
                />
                <Row
                  label="Body shape"
                  status={
                    persona.origin === "real"
                      ? "From photos"
                      : !persona.origin
                        ? "Not set"
                        : shownShape(read?.body.form, modelSex(persona.sex), persona.shapeMode, persona.chosenShape) ||
                          "Not yet"
                  }
                  onOpen={() => open("measurements")}
                />
              </RowGroup>
              <RowGroup title="Defaults">
                <Row
                  label="Hair, jewellery, marks"
                  status={
                    defaultsOn.length
                      ? defaultsOn.map((entry) => entry.name).join(", ")
                      : "Not added"
                  }
                  onOpen={() => open("defaults")}
                />
                <Row
                  label="Voice"
                  status={voice ? `${voice.name}, ${voice.tone}` : "Not added"}
                  onOpen={() => open("voice")}
                />
              </RowGroup>
            </div>
          </section>

          <Button full onClick={() => void shootWith()}>
            Use in a shoot
            <ArrowIcon />
          </Button>
          <Button full variant="secondary" onClick={() => setExporting(true)}>
            Export model
          </Button>
          <Button
            variant="danger"
            className="justify-self-center"
            onClick={() => setConfirmDelete(true)}
          >
            Delete model
          </Button>
        </div>
      </div>
      {exporting ? <ExportSheet only={personaId} onClose={() => setExporting(false)} /> : null}
      {confirmDelete ? (
        <ConfirmBox
          title={`Delete ${persona.name}?`}
          body="This removes the saved photos, defaults and voice from this device. Photos already made with this model stay in your Gallery. You can’t undo this."
          keep="Keep model"
          onKeep={() => setConfirmDelete(false)}
          onConfirm={() => void removePersona(personaId).then(() => navigate({ to: "/people" }))}
        />
      ) : null}
    </>
  );
}

const count = (total: number) => (total ? `${total} ${total === 1 ? "image" : "images"}` : "Add");

function RowGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-card">
      <h3 className="px-3.5 py-3 text-base font-semibold leading-5">{title}</h3>
      {children}
    </div>
  );
}

function Row({
  label,
  status,
  photos = [],
  onOpen,
}: {
  label: string;
  status: string;
  photos?: PersonaPhoto[];
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-explore=""
      onClick={onOpen}
      className="flex min-h-[60px] w-full items-center justify-between gap-3 border-t border-line px-3.5 py-2 text-left text-sm font-medium hover:bg-paper-2"
    >
      <span className="shrink-0">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted">
        {photos.slice(0, 3).map((photo) => (
          <BlobImage
            key={photo.id}
            blobId={photo.blobId}
            alt=""
            className="h-11 w-9 shrink-0 rounded"
          />
        ))}
        <span className="truncate">{status}</span>
        <NextIcon size={18} />
      </span>
    </button>
  );
}

function PhotoLane({
  kind,
  title,
  lede,
  photos,
  coverId,
  link,
  linking,
  busy,
  onLinkChange,
  onFiles,
  onSubmitLink,
  onCover,
  onView,
  onSlot,
  onRemove,
  onReplace,
  messages,
}: {
  kind: PhotoKind;
  title: string;
  lede: string;
  photos: PersonaPhoto[];
  coverId: string | null;
  link: string;
  linking: boolean;
  busy: boolean;
  onLinkChange: (value: string) => void;
  onFiles: (list: FileList | File[] | null) => void;
  onSubmitLink: () => void;
  onCover: (photoId: string) => void;
  onView: (photoId: string, view: string) => void;
  onSlot: (view: string, file: File) => void;
  onRemove: (photoId: string) => void;
  onReplace: (photoId: string, blob: Blob, cropped: boolean) => Promise<void>;
  messages: React.ReactNode;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const removal = useUndo(onRemove);
  // Saved photos open view only. Edit unlocks removing and marking them.
  const [editing, setEditing] = useState(photos.length === 0);
  const [picked, setPicked] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const shown = photos.filter((photo) => photo.id !== removal.hidden);
  const [cropping, setCropping] = useState("");
  const [cropped, setCropped] = useState<{ id: string; blob: Blob; was: boolean } | null>(null);
  const cropTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(cropTimer.current), []);
  const target = shown.find((photo) => photo.id === cropping);
  const selected = kind === "face" ? shown.find((photo) => photo.id === picked) : undefined;

  async function saveCrop(photo: PersonaPhoto, blob: Blob) {
    const original = await getBlob(photo.blobId);
    await onReplace(photo.id, blob, true);
    setCropping("");
    window.clearTimeout(cropTimer.current);
    if (!original) return;
    setCropped({ id: photo.id, blob: original, was: photo.cropped === true });
    cropTimer.current = window.setTimeout(() => setCropped(null), 8000);
  }
  return (
    <>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="px-1">
          <h1 className="text-[28px] font-bold leading-[34px] tracking-tight">{title}</h1>
          <p className="mt-1 text-[13px] leading-[18px] text-muted">{lede}</p>
        </div>
        {photos.length ? (
          <div className="flex shrink-0 gap-2">
            {selected ? (
              <Button className="shrink-0" onClick={() => setCropping(selected.id)}>
                Edit
              </Button>
            ) : null}
            <Button
              variant={editing ? "primary" : "secondary"}
              className="shrink-0"
              onClick={() => setEditing(!editing)}
            >
              {editing ? "Done" : kind === "face" ? "Arrange" : "Edit"}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid gap-3">
        <Label side={`${shown.length} of ${PHOTO_LIMIT}`}>Images</Label>
        {messages}
        {shown.length ? (
          <ul
            className={`-mt-2 grid gap-2 ${editing ? "grid-cols-2 md:grid-cols-3" : "grid-cols-3"}`}
          >
            {shown.map((photo, index) => {
              const main = kind === "face" && photo.id === coverId;
              const view = viewsFor(kind).find((entry) => entry.id === photo.view)?.label;
              return (
                <li key={photo.id} className="relative">
                  <button
                    type="button"
                    data-explore=""
                    aria-label={
                      kind === "face" && picked !== photo.id
                        ? `Select image ${index + 1}`
                        : `View image ${index + 1} large`
                    }
                    aria-pressed={kind === "face" && picked === photo.id}
                    className={`block w-full rounded-lg ${kind === "face" && picked === photo.id ? "ring-[2.5px] ring-ink" : ""}`}
                    onClick={() => {
                      if (kind === "face" && picked !== photo.id) {
                        setPicked(photo.id);
                        return;
                      }
                      setPreview(index);
                    }}
                  >
                    <BlobImage
                      blobId={photo.blobId}
                      alt=""
                      className="aspect-[4/5] w-full rounded-lg"
                    />
                  </button>
                  {!editing && (main || view) ? (
                    <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-card px-1.5 text-xs font-semibold leading-5">
                      {main ? "Main" : view}
                    </span>
                  ) : null}
                  {editing ? (
                    <button
                      type="button"
                      aria-label={`Remove image ${index + 1}`}
                      className="absolute right-0 top-0 flex size-11 items-center justify-center"
                      onClick={() => removal.remove(photo.id)}
                    >
                      <span className="flex size-6 items-center justify-center rounded-full bg-ink text-card">
                        <CrossIcon size={14} />
                      </span>
                    </button>
                  ) : null}
                  {editing ? (
                    <button
                      type="button"
                      aria-label={`Crop image ${index + 1}`}
                      className="absolute left-0 top-0 flex size-11 items-center justify-center"
                      onClick={() => setCropping(photo.id)}
                    >
                      <span className="flex size-7 items-center justify-center rounded-full bg-ink text-card">
                        <CropIcon size={16} />
                      </span>
                    </button>
                  ) : null}
                  {editing && kind === "face" ? (
                    <Choice on={main} className="mt-1.5 w-full" onClick={() => onCover(photo.id)}>
                      {main ? "Main photo" : "Make main"}
                    </Choice>
                  ) : null}
                  {editing ? (
                    <label className="mt-1.5 block">
                      <span className="sr-only">What image {index + 1} shows</span>
                      <select
                        value={photo.view ?? ""}
                        onChange={(event) => onView(photo.id, event.target.value)}
                        className="h-11 w-full rounded-sm border border-[#b8b8b8] bg-card px-2 text-base"
                      >
                        <option value="">Which view?</option>
                        {viewsFor(kind).map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {editing && shown.length < PHOTO_LIMIT ? (
          <>
            <LinkField
              name={`${kind}-link`}
              label="Paste image link"
              placeholder="Paste image link"
              value={link}
              busy={linking}
              action="Add"
              multiple
              onChange={onLinkChange}
              onSubmit={(event) => {
                event.preventDefault();
                onSubmitLink();
              }}
              onFiles={(files) => onFiles(files ? [...files] : null)}
            />
            <Button
              variant="secondary"
              full
              disabled={busy}
              onClick={() => cameraRef.current?.click()}
            >
              Take a photo
            </Button>
            <input
              ref={cameraRef}
              className="sr-only"
              tabIndex={-1}
              type="file"
              accept="image/*"
              aria-label="Take a photo"
              capture={kind === "face" ? "user" : "environment"}
              onChange={(event) => {
                onFiles(event.target.files ? [...event.target.files] : null);
                event.target.value = "";
              }}
            />
            <p className="px-1 text-[13px] leading-[18px] text-muted">
              Instagram, Grok Imagine and image links all work.
              {kind === "face" ? "" : " Someone else in the picture? Tap the crop button on it."}
            </p>
          </>
        ) : null}
        <ViewSlots
          kind={kind}
          photos={shown}
          onAdd={onSlot}
          onOpen={(photoId) => setPreview(shown.findIndex((photo) => photo.id === photoId))}
        />
      </div>
      {preview !== null && shown[preview] ? (
        <Lightbox
          blobIds={shown.map((photo) => photo.blobId)}
          index={preview}
          label="Image"
          onIndex={setPreview}
          onClose={() => setPreview(null)}
        >
          <button
            type="button"
            className={lightboxButton}
            onClick={() => setCropping(shown[preview].id)}
          >
            {kind === "face" ? "Edit" : "Crop"}
          </button>
        </Lightbox>
      ) : null}
      {target ? (
        <CropScreen
          key={target.id}
          blobId={target.blobId}
          prepare={kind === "face"}
          title={kind === "face" ? "Crop to the face" : "Crop to this person"}
          hint={
            kind === "face"
              ? "Keep the whole head in, with the hair and chin. Leave anyone else out."
              : "Keep them head to toe. Leave anyone else out."
          }
          onCancel={() => setCropping("")}
          onSave={(blob) => saveCrop(target, blob)}
        />
      ) : null}
      {removal.hidden ? (
        <UndoBar text="Image removed" onUndo={removal.undo} />
      ) : cropped ? (
        <UndoBar
          text="Image cropped"
          onUndo={() => {
            window.clearTimeout(cropTimer.current);
            void onReplace(cropped.id, cropped.blob, cropped.was);
            setCropped(null);
          }}
        />
      ) : null}
    </>
  );
}

function Tips({ title, tips }: { title: string; tips: string[] }) {
  if (!tips.length) return null;
  return (
    <Panel className="mt-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-1.5 grid gap-1.5">
        {tips.map((tip) => (
          <li key={tip} className="text-[13px] leading-[18px] text-ink-soft">
            {tip}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The measured score, never an estimate. Without a finished photo there is no number. */
function FaceScore({ persona }: { persona: Persona }) {
  const posts = useStudio((state) => state.posts);
  const measured = measuredFace(persona, posts);
  if (!measured)
    return (
      <>
        <p className="text-[22px] font-bold leading-7 tracking-tight">Not measured yet</p>
        <p className="mt-1 text-[13px] leading-[18px] text-muted">
          The score comes from comparing a finished photo with these face photos. It appears after
          the first one.
        </p>
      </>
    );
  return (
    <>
      <p className="mb-1.5 text-[28px] font-bold leading-9 tracking-tight">{measured.score}%</p>
      <div
        className="h-2 overflow-hidden rounded-full bg-line"
        role="meter"
        aria-label="Face match"
        aria-valuenow={measured.score}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${measured.score}%` }} />
      </div>
      <p className="mt-2 text-[13px] leading-[18px] text-muted">
        Measured on {measured.count === 1 ? "the last photo" : `the last ${measured.count} photos`}{" "}
        made with these face photos.
      </p>
    </>
  );
}

const VIEW_WORDS = { front: "front", left: "turned left", right: "turned right" } as const;

function FaceMatch({ persona }: { persona: Persona }) {
  const posts = useStudio((state) => state.posts);
  const [line, setLine] = useState(faceLine);
  const [check, setCheck] = useState<FaceCheck | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "failed">("idle");
  const [measuring, setMeasuring] = useState("");
  const faces = photosOf(persona, "face");
  const key = faceKey(persona);
  const waiting = unmeasured(persona, posts);

  useEffect(() => {
    // A visitor only looks around the sample, so don't download the checker for them.
    if (!key || isSampleSpace()) return;
    let live = true;
    setState("checking");
    const now = useStudio.getState().personas.find((entry) => entry.id === persona.id);
    if (!now) return;
    checkFaces(now)
      .then((result) => {
        if (!live) return;
        setCheck(result);
        setState("idle");
      })
      .catch(() => live && setState("failed"));
    return () => {
      live = false;
    };
  }, [persona.id, persona.coverPhotoId, key]);

  async function measureAll() {
    for (const [index, item] of waiting.entries()) {
      setMeasuring(`Measuring ${index + 1} of ${waiting.length}`);
      if (!(await measureFrame(item.postId, item.frameId))) {
        setState("failed");
        break;
      }
    }
    setMeasuring("");
  }

  const words = (problem: PhotoProblem) =>
    problem === "none"
      ? "No clear face found. Use another photo."
      : problem === "small"
        ? "The face is small. Add a closer one."
        : problem === "two"
          ? "Two people in it. Crop it to one."
          : "Looks like a different person from the main photo.";
  return (
    <section>
      <Label>Face match</Label>
      <Panel>
        <FaceScore persona={persona} />
        {waiting.length ? (
          <Button
            className="mt-3"
            full
            variant="secondary"
            disabled={Boolean(measuring)}
            onClick={() => void measureAll()}
          >
            {measuring ||
              `Measure ${waiting.length === 1 ? "the photo" : `${waiting.length} photos`} already made`}
          </Button>
        ) : null}
        {faces.length ? (
          <div className="mt-3 border-t border-line pt-3">
            <h3 className="text-sm font-semibold">These photos</h3>
            <div role="status" className="mt-1.5 text-[13px] leading-[18px] text-ink-soft">
              {state === "checking" ? (
                "Looking at the faces…"
              ) : state === "failed" ? (
                "The face check didn’t load. Open this page again to retry."
              ) : check ? (
                <ul className="grid gap-1.5">
                  {faces.map((photo, index) => {
                    const problem = check.problems.get(photo.id);
                    return problem ? (
                      <li key={photo.id} className="font-semibold text-danger">
                        Photo {index + 1}: {words(problem)}
                      </li>
                    ) : null;
                  })}
                  {check.usable ? (
                    <li>
                      {check.usable === 1
                        ? "1 clear face"
                        : `${check.usable} clear faces of the same person`}
                      : {check.views.map((view) => VIEW_WORDS[view]).join(", ")}.
                    </li>
                  ) : null}
                </ul>
              ) : (
                "They are checked when you sign in."
              )}
            </div>
          </div>
        ) : null}
        <div className="mt-3 border-t border-line pt-3">
          <h3 className="text-sm font-semibold">Warn me below</h3>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {FACE_LINES.map((value) => (
              <Choice
                key={value}
                on={line === value}
                onClick={() => {
                  setFaceLine(value);
                  setLine(value);
                }}
              >
                {value}%
              </Choice>
            ))}
          </div>
          <p className="mt-2 text-[13px] leading-[18px] text-muted">
            For all models. A real photo of the same person usually scores 80% or more, and someone
            else 50% or less.
          </p>
        </div>
      </Panel>
    </section>
  );
}

function numberOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : null;
}

/** The body worked out from whatever photos there are, and how sure that is. */
function BodyRead({ persona, read }: { persona: Persona; read: Analysis | null }) {
  if (persona.origin === "real") {
    return (
      <section>
        <Label>Body</Label>
        <Panel>
          <p className="text-sm leading-5">Read from the photos. Shape and sizes are not listed.</p>
        </Panel>
      </section>
    );
  }
  const bodies = photosOf(persona, "body");
  const key = read?.confidence?.photoKey;
  const stale = Boolean(key && key !== photoKey(persona));
  const guessed = read?.body.form?.estimated ?? [];
  const typeWords = [read?.body.type, read?.body.build]
    .map((word) => (word ?? "").trim())
    .filter((word) => word && !BUST_SHAPES.includes(word.toLowerCase() as (typeof BUST_SHAPES)[number]));
  const words = typeWords.join(", ");
  return (
    <section>
      <Label>Body type</Label>
      <Panel>
        {read && bodies.length && (words || read.body.form) ? (
          <>
            {words ? (
              <p className="text-lg font-bold leading-6 tracking-tight first-letter:uppercase">
                {words}
              </p>
            ) : null}
            {read.body.form ? (
              <p className="mt-2 text-sm leading-5">
                {readBodyShape(read.body.form, modelSex(persona.sex)).name}.
              </p>
            ) : null}
            {read.body.form && modelSex(persona.sex) === "male" ? (
              <p className="mt-2 text-sm leading-5">
                Chest {read.body.form.chest.toFixed(2)} head-widths. Glute {read.body.form.glute.toFixed(2)}
                {read.body.form.gluteShape ? `, ${read.body.form.gluteShape}` : ""}.
              </p>
            ) : read.body.form?.bustShape && read.body.form.cup && read.body.form.gluteShape ? (
              <p className="mt-2 text-sm leading-5">
                {bustMeasureLine(read.body.form)}. Glute {read.body.form.glute.toFixed(2)}, {read.body.form.gluteShape}.
              </p>
            ) : read.body.form ? (
              <p className="mt-2 text-sm font-semibold text-danger">
                {modelSex(persona.sex) === "male"
                  ? "Set the glute shape in Body shape before a shoot."
                  : "Set the bust shape, cup, and glute shape in Body shape before a shoot."}
              </p>
            ) : null}
            <p className="mt-2 text-[13px] leading-[18px] text-muted">
              {guessed.length
                ? `Estimated, because no photo shows it clearly: ${BODY_SIZES.filter((size) =>
                    guessed.includes(size.id),
                  )
                    .map((size) => size.label.toLowerCase())
                    .join(", ")}.`
                : "Worked out from what these photos show."}
            </p>
            {stale ? (
              <p className="mt-2 text-[13px] font-semibold leading-[18px]">
                The photos have changed since. Check them again to include the new ones.
              </p>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-lg font-bold leading-6 tracking-tight">Not worked out yet</p>
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              {bodies.length
                ? "Press Check photos. It also happens by itself before their first shoot."
                : "Add any clothed photo. It doesn’t have to be standing straight."}
            </p>
          </>
        )}
      </Panel>
    </section>
  );
}

function OriginChoice({
  persona,
  onPick,
}: {
  persona: Persona;
  onPick: (origin: "ai" | "real") => void;
}) {
  return (
    <div className="flex gap-2" role="radiogroup" aria-label="Kind of model">
      <Choice on={persona.origin === "ai"} onClick={() => onPick("ai")}>
        AI model
      </Choice>
      <Choice on={persona.origin === "real"} onClick={() => onPick("real")}>
        Real person
      </Choice>
    </div>
  );
}

function setSex(persona: Persona, sex: ModelSex): Partial<Persona> {
  const form = persona.analysis?.body?.form;
  if (!form || !persona.analysis) return { sex };
  const allowed = gluteShapes(sex);
  if (!form.gluteShape || allowed.includes(form.gluteShape)) return { sex };
  return {
    sex,
    analysis: {
      ...persona.analysis,
      body: { ...persona.analysis.body, form: { ...form, gluteShape: "" } },
    },
  };
}

function BodySizes({
  form,
  editable = true,
  sex = "female",
  onChange,
}: {
  form: BodyForm | null;
  editable?: boolean;
  sex?: ModelSex;
  onChange?: (form: BodyForm) => void;
}) {
  if (!form) return null;
  const rows = BODY_SIZES.map(
    ({ id, label }) =>
      [form.estimated.includes(id) ? `${label} (estimate)` : label, form[id]] as const,
  );
  return (
    <div className="mt-3">
      <dl className="grid grid-cols-2 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 text-sm">
            <dt className="text-muted">
              {label.startsWith("Bust") && sex === "male"
                ? label.replace("Bust", "Chest")
                : label.startsWith("Glute")
                  ? label.replace("Glute", "Glute size")
                  : label}
            </dt>
            <dd className="tabular-nums">{value.toFixed(2)}</dd>
          </div>
        ))}
      </dl>
      {sex === "female" ? (
        <>
          <p className="mt-4 text-sm font-medium">Bust shape</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {BUST_SHAPES.map((shape) => (
              <Choice
                key={shape}
                on={form.bustShape === shape}
                onClick={() => {
                  if (!editable) return;
                  onChange?.({ ...form, bustShape: shape });
                }}
              >
                {bustShapeLabel(shape)}
              </Choice>
            ))}
          </div>
          <p className="mt-4 text-sm font-medium">Cup</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {CUP_SIZES.map((cup) => (
              <Choice
                key={cup}
                on={form.cup === cup}
                onClick={() => {
                  if (!editable) return;
                  onChange?.({ ...form, cup });
                }}
              >
                {cup}
                {cupInches(cup) != null ? ` · ${cupInches(cup)} in` : ""}
              </Choice>
            ))}
          </div>
          {form.bustShape && form.cup ? (
            <p className="mt-3 font-mono text-[13px] leading-[18px] text-ink-soft">{bustMath(form.chest, form.bustShape, form.cup)}</p>
          ) : null}
        </>
      ) : (
        <p className="mt-4 text-sm text-muted">Chest width is the measurement. No bust shape or cup.</p>
      )}
      <p className="mt-4 text-sm font-medium">Glute shape</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {gluteShapes(sex).map((shape) => (
          <Choice
            key={shape}
            on={form.gluteShape === shape}
            onClick={() => {
              if (!editable) return;
              onChange?.({ ...form, gluteShape: shape });
            }}
          >
            {shape}
          </Choice>
        ))}
      </div>
      {form.gluteShape ? (
        <p className="mt-3 font-mono text-[13px] leading-[18px] text-ink-soft">
          {gluteMath(form.glute, form.gluteShape)}
        </p>
      ) : null}
      {sex === "female" && (!form.bustShape || !form.cup || !form.gluteShape) ? (
        <p className="mt-3 text-sm text-danger">
          A shoot waits until the bust size, shape, cup, and glute shape are set.
        </p>
      ) : sex === "male" && !form.gluteShape ? (
        <p className="mt-3 text-sm text-danger">A shoot waits until the glute shape is set.</p>
      ) : sex === "male" ? (
        <p className="mt-3 text-sm text-muted">
          Chest {form.chest.toFixed(2)} head-widths. Glute {form.glute.toFixed(2)} head-widths,{" "}
          {form.gluteShape}. A shoot uses these.
        </p>
      ) : (
        <p className="mt-3 text-sm text-muted">
          {bustMeasureLine(form) || `Bust ${form.chest.toFixed(2)} head-widths`}. Glute{" "}
          {form.glute.toFixed(2)} head-widths, {form.gluteShape}. A shoot uses these.
        </p>
      )}
    </div>
  );
}

function NameField({
  id,
  value,
  onChange,
  onCommit,
}: {
  id: string;
  value: string;
  onChange: (name: string) => void;
  onCommit: (name: string) => void;
}) {
  const held = useCaretValue(value);
  return (
    <input
      id={id}
      value={held.value}
      maxLength={40}
      className="w-full rounded-sm bg-transparent text-[28px] font-bold leading-[34px] tracking-tight hover:bg-paper-2"
      onFocus={() => held.focus()}
      onChange={(event) => {
        held.hold(event.target.value);
        onChange(event.target.value);
      }}
      onBlur={(event) => {
        held.blur();
        onCommit(event.currentTarget.value);
      }}
    />
  );
}

function DefaultsBox({
  persona,
  onChange,
  onError,
}: {
  persona: Persona;
  onChange: (defaults: PersonaDefault[]) => void;
  onError: (message: string) => void;
}) {
  const defaults = persona.defaults ?? [];
  const latest = useRef(defaults);
  latest.current = defaults;
  const [custom, setCustom] = useState("");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [cropping, setCropping] = useState<string | null>(null);
  const [undoCrop, setUndoCrop] = useState<{ id: string; blob: Blob } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileFor = useRef<string | null>(null);
  const undoTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  function save(next: PersonaDefault[]) {
    const clipped = next.slice(0, 8);
    latest.current = clipped;
    onChange(clipped);
  }

  function addName(name: string) {
    const trimmed = name.trim().slice(0, 40);
    if (!trimmed) return;
    if (defaults.some((item) => item.name.toLowerCase() === trimmed.toLowerCase())) return;
    if (defaults.length >= 8) {
      onError("Eight defaults is the limit.");
      return;
    }
    save([
      ...defaults,
      { id: crypto.randomUUID(), name: trimmed, note: "", blobId: null, enabled: true, scale: null },
    ]);
    setCustom("");
  }

  async function measureScale(id: string, blob: Blob) {
    const name = latest.current.find((item) => item.id === id)?.name ?? "";
    setMeasuring(id);
    try {
      const result = await measureDefault({ data: { name, image: await blobToDataUrl(blob) } });
      if (!result.ok) {
        onError(result.error);
        return;
      }
      save(latest.current.map((item) => (item.id === id ? { ...item, scale: result.scale } : item)));
    } catch (err) {
      onError(message(err));
    } finally {
      void refreshUsage();
      setMeasuring(null);
    }
  }

  async function storeBlob(id: string, blob: Blob) {
    const jpeg = await fileToJpegBlob(blob, 1200, 0.82);
    const blobId = crypto.randomUUID();
    await putBlob(blobId, jpeg);
    const previous = latest.current.find((item) => item.id === id)?.blobId;
    if (previous) await deleteBlob(previous);
    save(latest.current.map((item) => (item.id === id ? { ...item, blobId, scale: null } : item)));
    await measureScale(id, jpeg);
  }

  async function saveCrop(id: string, blob: Blob) {
    const current = defaults.find((item) => item.id === id);
    const original = current?.blobId ? await getBlob(current.blobId) : null;
    await storeBlob(id, blob);
    setCropping(null);
    if (!original) return;
    setUndoCrop({ id, blob: original });
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndoCrop(null), 8000);
  }

  async function fromUrl(url: string): Promise<Blob> {
    const target = instagramTarget(url);
    if (grokPostTarget(url)) {
      const result = await readGrokImagine({ data: { url } });
      if (!result.ok) throw new Error(result.error);
      const dataUrl = result.posterDataUrl || result.references[0]?.dataUrl;
      if (!dataUrl) throw new Error("That link had no image.");
      return dataUrlToBlob(dataUrl);
    }
    if (target.ok && target.type === "post") {
      const fetched = await fetchInstagram({ data: { url } });
      if (!fetched.ok) throw new Error(fetched.error);
      const imageUrl = fetched.images[0];
      if (!imageUrl) throw new Error("That post had no image.");
      const pulled = await pullImage({ data: { url: imageUrl } });
      if (!pulled.ok) throw new Error(pulled.error);
      return dataUrlToBlob(pulled.dataUrl);
    }
    const imageUrl = target.ok && target.type === "cdn" ? target.imageUrl : url;
    const pulled =
      target.ok && target.type === "cdn"
        ? await pullImage({ data: { url: imageUrl } })
        : await pullPublicImage({ data: { url: imageUrl } });
    if (!pulled.ok) throw new Error(pulled.error);
    return dataUrlToBlob(pulled.dataUrl);
  }

  const cropItem = defaults.find((entry) => entry.id === cropping && entry.blobId);

  return (
    <Panel className="mb-8">
      <div className="mt-3 flex flex-wrap gap-2">
        {DEFAULT_SUGGESTIONS.map((name) => {
          const on = defaults.some((item) => item.name.toLowerCase() === name.toLowerCase());
          return (
            <button
              key={name}
              type="button"
              disabled={on}
              className={`min-h-11 rounded-full border px-3 text-sm ${on ? "border-ink bg-ink text-paper" : "border-line text-muted"}`}
              onClick={() => addName(name)}
            >
              {name}
            </button>
          );
        })}
      </div>
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          addName(custom);
        }}
      >
        <TextField
          value={custom}
          placeholder="Name a default"
          onChange={(event) => setCustom(event.target.value)}
        />
        <Button type="submit" variant="secondary">
          Add
        </Button>
      </form>
      <input
        ref={fileRef}
        className="sr-only"
        type="file"
        accept="image/*"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const id = fileFor.current;
          event.target.value = "";
          if (!file || !id) return;
          setBusyId(id);
          void storeBlob(id, file)
            .catch((err) => onError(message(err)))
            .finally(() => setBusyId(null));
        }}
      />
      {defaults.length ? (
        <ul className="mt-4 grid gap-4">
          {defaults.map((item) => (
            <li key={item.id} className="rounded-lg border border-line p-3">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  aria-pressed={item.enabled}
                  className={`min-h-11 rounded-full border px-3 text-sm ${item.enabled ? "border-ink bg-ink text-paper" : "border-line text-muted"}`}
                  onClick={() =>
                    save(
                      defaults.map((entry) =>
                        entry.id === item.id ? { ...entry, enabled: !entry.enabled } : entry,
                      ),
                    )
                  }
                >
                  {item.enabled ? "On" : "Off"}
                </button>
                <Button
                  variant="ghost"
                  className="px-2"
                  onClick={() => {
                    if (item.blobId) void deleteBlob(item.blobId);
                    save(defaults.filter((entry) => entry.id !== item.id));
                  }}
                >
                  Remove
                </Button>
              </div>
              <p className="mt-3 text-sm font-medium">{item.name}</p>
              <FieldLabel htmlFor={`how-${item.id}`}>How to use</FieldLabel>
              <TextField
                id={`how-${item.id}`}
                className="mt-1"
                value={item.note}
                placeholder={item.blobId ? "How to use this picture" : "How this should be used"}
                onChange={(event) =>
                  save(
                    defaults.map((entry) =>
                      entry.id === item.id
                        ? { ...entry, note: event.target.value.slice(0, 160) }
                        : entry,
                    ),
                  )
                }
              />
              {item.blobId ? (
                <button
                  type="button"
                  className="mt-3 block"
                  aria-label={`Crop ${item.name}`}
                  onClick={() => setCropping(item.id)}
                >
                  <BlobImage
                    blobId={item.blobId}
                    alt=""
                    className="aspect-[3/4] w-28 rounded-md"
                  />
                </button>
              ) : null}
              {measuring === item.id ? (
                <p className="mt-2 text-sm text-muted">Measuring the scale…</p>
              ) : item.scale ? (
                <p className="mt-2 text-sm leading-5">{printDefaultScale(item.name, item.scale)}</p>
              ) : item.blobId ? (
                <p className="mt-2 text-sm text-muted">Not measured yet.</p>
              ) : null}
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  disabled={busyId === item.id}
                  onClick={() => {
                    fileFor.current = item.id;
                    fileRef.current?.click();
                  }}
                >
                  {busyId === item.id ? "Adding" : "Picture"}
                </Button>
                {item.blobId ? (
                  <Button variant="secondary" onClick={() => setCropping(item.id)}>
                    Crop
                  </Button>
                ) : null}
                {item.blobId ? (
                  <Button
                    variant="secondary"
                    disabled={measuring === item.id}
                    onClick={() => {
                      const blobId = item.blobId;
                      if (!blobId) return;
                      void getBlob(blobId).then((blob) => {
                        if (!blob) onError("That picture isn’t on this device.");
                        else void measureScale(item.id, blob);
                      });
                    }}
                  >
                    {measuring === item.id ? "Measuring" : "Measure scale"}
                  </Button>
                ) : null}
                <TextField
                  value={links[item.id] ?? ""}
                  inputMode="url"
                  placeholder="Image link"
                  onChange={(event) =>
                    setLinks((current) => ({ ...current, [item.id]: event.target.value }))
                  }
                />
                <Button
                  variant="secondary"
                  disabled={busyId === item.id || !(links[item.id] ?? "").trim()}
                  onClick={() => {
                    const url = (links[item.id] ?? "").trim();
                    if (!url) return;
                    setBusyId(item.id);
                    void fromUrl(url)
                      .then((blob) => storeBlob(item.id, blob))
                      .then(() => setLinks((current) => ({ ...current, [item.id]: "" })))
                      .catch((err) => onError(message(err)))
                      .finally(() => setBusyId(null));
                  }}
                >
                  Use link
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {cropItem?.blobId ? (
        <CropScreen
          key={cropItem.id}
          blobId={cropItem.blobId}
          title={`Crop ${cropItem.name}`}
          hint="Keep only the thing this default is for. Leave anyone else out."
          onCancel={() => setCropping(null)}
          onSave={(blob) => saveCrop(cropItem.id, blob)}
        />
      ) : null}
      {undoCrop ? (
        <UndoBar
          text="Image cropped"
          onUndo={() => {
            const pending = undoCrop;
            window.clearTimeout(undoTimer.current);
            setUndoCrop(null);
            void storeBlob(pending.id, pending.blob).catch((err) => onError(message(err)));
          }}
        />
      ) : null}
    </Panel>
  );
}

function VoiceBox({
  persona,
  onChange,
  onError,
}: {
  persona: Persona;
  onChange: (voices: PersonaVoice[]) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const voices = persona.voices ?? [];
  const [tone, setTone] = useState<VoiceTone>("joy");
  const [picked, setPicked] = useState<(typeof GENERATED_VOICES)[number]["id"]>("eve");
  const [making, setMaking] = useState(false);

  function save(next: PersonaVoice[]) {
    const flagged = next.some((voice) => voice.isDefault)
      ? next
      : next.map((voice, index) => ({ ...voice, isDefault: index === 0 }));
    onChange(flagged.slice(0, 6));
  }

  async function addSample(list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    if (!file.type.startsWith("audio/")) {
      onError("Choose an audio file.");
      return;
    }
    if (file.size > 1_500_000) {
      onError("Use a voice sample under a few seconds.");
      return;
    }
    if (voices.length >= 6) {
      onError("Six voices is the limit.");
      return;
    }
    const blobId = crypto.randomUUID();
    await putBlob(blobId, file);
    save([
      ...voices,
      {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Sample",
        tone,
        blobId,
        kind: "sample",
        isDefault: voices.length === 0,
      },
    ]);
  }

  async function generate() {
    if (voices.length >= 6) {
      onError("Six voices is the limit.");
      return;
    }
    setMaking(true);
    onError("");
    try {
      const result = await speakVoice({ data: { voice: picked, tone } });
      if (!result.ok) {
        onError(result.error);
        return;
      }
      const blobId = crypto.randomUUID();
      await putBlob(blobId, dataUrlToBlob(result.dataUrl));
      const label = GENERATED_VOICES.find((voice) => voice.id === picked)?.label ?? picked;
      save([
        ...voices,
        {
          id: crypto.randomUUID(),
          name: label,
          tone,
          blobId,
          kind: "generated",
          isDefault: voices.length === 0,
        },
      ]);
    } catch (err) {
      onError(errorWords(err, "That voice didn’t come back."));
    } finally {
      setMaking(false);
    }
  }

  return (
    <Panel className="mb-8">
      <h2 className="text-sm font-semibold">Tone</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {VOICE_TONES.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tone === item.id}
            className={`min-h-11 rounded-full border px-3 text-sm ${tone === item.id ? "border-ink bg-ink text-paper" : "border-line"}`}
            onClick={() => setTone(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <h2 className="w-full text-sm font-semibold">Ready-made voice</h2>
        {GENERATED_VOICES.map((voice) => (
          <button
            key={voice.id}
            type="button"
            aria-pressed={picked === voice.id}
            className={`min-h-11 rounded-full border px-3 text-sm ${picked === voice.id ? "border-ink bg-ink text-paper" : "border-line"}`}
            onClick={() => setPicked(voice.id)}
          >
            {voice.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={making} onClick={() => void generate()}>
          {making ? "Generating" : "Generate voice"}
        </Button>
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          Add sample
        </Button>
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept="audio/*"
          onChange={(event) => {
            void addSample(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      {voices.length === 0 ? <p className="mt-4 text-sm text-muted">No voice yet.</p> : null}
      <ul className="mt-4 grid gap-2">
        {voices.map((voice) => (
          <li
            key={voice.id}
            className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2"
          >
            <VoicePlay blobId={voice.blobId} />
            <span className="min-w-0 flex-1 text-sm">
              {voice.name}
              <span className="text-muted"> · {voice.tone}</span>
            </span>
            <Button
              variant={voice.isDefault ? "primary" : "secondary"}
              className="px-2"
              onClick={() =>
                save(voices.map((item) => ({ ...item, isDefault: item.id === voice.id })))
              }
            >
              {voice.isDefault ? "Default" : "Use"}
            </Button>
            <Button
              variant="ghost"
              className="px-2"
              onClick={() => {
                void deleteBlob(voice.blobId);
                save(voices.filter((item) => item.id !== voice.id));
              }}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function VoicePlay({ blobId }: { blobId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancel = false;
    let current = "";
    void getBlob(blobId).then((blob) => {
      if (cancel || !blob) return;
      current = URL.createObjectURL(blob);
      setUrl(current);
    });
    return () => {
      cancel = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [blobId]);
  if (!url) return <span className="text-xs text-muted">…</span>;
  return <audio src={url} controls preload="none" className="h-9 max-w-full" />;
}
