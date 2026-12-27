import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { BackLink, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField } from "@/components/ui/field";
import { deleteBlob, getBlob, putBlob } from "@/lib/take/db";
import { analyzePersona, drawBodyFigure, fetchInstagram, pullImage, pullPublicImage, readGrokImagine, speakVoice } from "@/lib/take/functions";
import { instagramTarget } from "@/lib/take/ig-parse";
import { grokPostTarget } from "@/lib/take/grok-link";
import { blobToDataUrl, dataUrlToBlob, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import { BODY_VIEWS, DEFAULT_SUGGESTIONS, GENERATED_VOICES, PHOTO_LIMIT, VOICE_TONES, bodyViewLabel, matchReport, photosOf, pickBodyPhotos, stampConfidence, type Analysis, type BodyForm, type Persona, type PersonaDefault, type PersonaPhoto, type PersonaVoice, type PhotoKind, type VoiceTone } from "@/lib/take/types";

export const Route = createFileRoute("/people/$personaId")({
  component: PersonaPage,
});

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function PersonaPage() {
  const { personaId } = Route.useParams();
  const ready = useStudio((state) => state.ready);
  const persona = useStudio((state) => state.personas.find((item) => item.id === personaId));
  if (!ready) return <p className="text-sm text-muted">Opening your desk…</p>;
  if (!persona) {
    return (
      <>
        <BackLink to="/people" label="People" />
        <p className="text-sm text-muted">This person isn’t on this phone.</p>
      </>
    );
  }
  return <PersonaEditor key={persona.id} personaId={persona.id} />;
}

function PersonaEditor({ personaId }: { personaId: string }) {
  const navigate = useNavigate();
  const persona = useStudio((state) => state.personas.find((item) => item.id === personaId));
  const patchPersona = useStudio((state) => state.patchPersona);
  const addPhotos = useStudio((state) => state.addPhotos);
  const addPhotoBlobs = useStudio((state) => state.addPhotoBlobs);
  const removePhoto = useStudio((state) => state.removePhoto);
  const setCover = useStudio((state) => state.setCover);
  const addGrokSource = useStudio((state) => state.addGrokSource);
  const patchGrokSource = useStudio((state) => state.patchGrokSource);
  const removeGrokSource = useStudio((state) => state.removeGrokSource);
  const removePersona = useStudio((state) => state.removePersona);
  const [links, setLinks] = useState({ face: "", body: "" });
  const [grokLink, setGrokLink] = useState("");
  const [readingGrok, setReadingGrok] = useState(false);
  const [linking, setLinking] = useState<PhotoKind | null>(null);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!persona) return <p className="text-sm text-muted">This person isn’t on this phone.</p>;

  const analysis = persona.analysis;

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
    try {
      for (const part of parts) {
        if (blobs.length >= room) break;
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
          for (const dataUrl of pictures) {
            if (blobs.length >= room) break;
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
          for (const imageUrl of fetched.images) {
            if (blobs.length >= room) break;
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
      const warning = await addPhotoBlobs(personaId, blobs, kind);
      setLinks((current) => ({ ...current, [kind]: "" }));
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
        if (facePick.length >= (bodies.length ? 2 : 4)) break;
        if (!facePick.some((item) => item.id === photo.id)) facePick.push(photo);
      }
      const ordered = [...facePick, ...bodies].slice(0, 8);
      const images: string[] = [];
      const views: string[] = [];
      let loadedFaces = 0;
      for (const photo of ordered) {
        const blob = await getBlob(photo.blobId);
        if (!blob) continue;
        images.push(await blobToDataUrl(await fileToJpegBlob(blob, 420, 0.52)));
        views.push(photo.kind === "face" ? "face" : bodyViewLabel(photo.view).toLowerCase() || "body");
        if (photo.kind === "face") loadedFaces += 1;
      }
      if (!images.length) throw new Error("Those photos couldn’t be read. Add them again.");
      const note = (persona.grokSources ?? [])
        .map((source) => source.visualIdentity)
        .filter(Boolean)
        .join("\n")
        .slice(0, 700);
      const result = await analyzePersona({ data: { images, faceCount: loadedFaces, note, views } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await patchPersona(personaId, {
        analysis: stampConfidence(result.analysis, { ...persona, name: trimmed }),
        name: trimmed,
      });
      let bodyFigureId = persona.bodyFigureId ?? null;
      const bodyPhotos = photosOf(persona, "body").slice(0, 5);
      if (bodyPhotos.length) {
        try {
          const figureImages: string[] = [];
          const figureViews: string[] = [];
          for (const photo of bodyPhotos) {
            const blob = await getBlob(photo.blobId);
            if (!blob) continue;
            figureImages.push(await blobToDataUrl(await fileToJpegBlob(blob, 420, 0.52)));
            figureViews.push(bodyViewLabel(photo.view).toLowerCase() || "body");
          }
          if (figureImages.length) {
            const drawn = await drawBodyFigure({
              data: {
                images: figureImages,
                views: figureViews,
                sizes: result.analysis.body.form
                  ? `Measured sizes in head widths: upper arm ${result.analysis.body.form.upperArm}, chest ${result.analysis.body.form.chest}, waist ${result.analysis.body.form.waist}, hip ${result.analysis.body.form.hip}, glute ${result.analysis.body.form.glute}, thighs ${result.analysis.body.form.thigh}.`
                  : "",
              },
            });
            if (!drawn.ok) {
              setError(drawn.error);
            } else {
              const nextId = crypto.randomUUID();
              await putBlob(nextId, dataUrlToBlob(drawn.dataUrl));
              if (persona.bodyFigureId && persona.bodyFigureId !== nextId) await deleteBlob(persona.bodyFigureId);
              bodyFigureId = nextId;
              await patchPersona(personaId, { bodyFigureId });
            }
          }
        } catch (err) {
          setError(message(err) === "Load failed" ? "The body diagram didn’t load. The reading was saved." : message(err));
        }
      }
      setNotice(
        bodies.length
          ? "Reading saved on this phone."
          : "Reading saved. No body photo, so height and weight are a weaker guess.",
      );
    } catch (err) {
      const text = message(err);
      setError(text === "Load failed" ? "The reading didn’t load. Try again." : text);
    } finally {
      setReading(false);
    }
  }

  return (
    <>
      <BackLink to="/people" label="People" />
      <p className="mb-2 text-sm text-muted">Persona</p>
      <div className="mb-6 max-w-xl">
        <FieldLabel htmlFor="persona-name" hint="Saved on this phone">
          Name
        </FieldLabel>
        <TextField
          id="persona-name"
          value={persona.name}
          maxLength={40}
          onChange={(event) => void patchPersona(personaId, { name: event.target.value })}
          onBlur={() => {
            const trimmed = persona.name.trim();
            if (!trimmed) void patchPersona(personaId, { name: "Untitled" });
            else if (trimmed !== persona.name) void patchPersona(personaId, { name: trimmed });
          }}
        />
      </div>

      <div className="mb-8 grid gap-4">
        <PhotoLane
          kind="face"
          title="Face"
          lede=""
          photos={photosOf(persona, "face")}
          coverId={persona.coverPhotoId}
          link={links.face}
          linking={linking === "face"}
          busy={linking !== null}
          onLinkChange={(value) => setLinks((current) => ({ ...current, face: value }))}
          onFiles={(list) => void onFiles("face", list)}
          onSubmitLink={() => void onLink("face")}
          onCover={(photoId) => void setCover(personaId, photoId)}
          onRemove={(photoId) => void removePhoto(personaId, photoId)}
        />
        <PhotoLane
          kind="body"
          title="Body"
          lede=""
          photos={photosOf(persona, "body")}
          coverId={null}
          link={links.body}
          linking={linking === "body"}
          busy={linking !== null}
          onLinkChange={(value) => setLinks((current) => ({ ...current, body: value }))}
          onFiles={(list) => void onFiles("body", list)}
          onSubmitLink={() => void onLink("body")}
          onCover={() => undefined}
          onView={(photoId, view) =>
            void patchPersona(personaId, {
              photos: persona.photos.map((photo) => (photo.id === photoId ? { ...photo, view } : photo)),
            })
          }
          onRemove={(photoId) => void removePhoto(personaId, photoId)}
        />
      </div>

      <DefaultsBox
        persona={persona}
        onChange={(defaults) => void patchPersona(personaId, { defaults })}
        onError={setError}
      />

      <VoiceBox
        persona={persona}
        onChange={(voices) => void patchPersona(personaId, { voices })}
        onError={setError}
      />

      <MatchScores persona={persona} />

      <div className="mb-8 flex flex-col items-start gap-3">
        <Button onClick={() => void readPerson()} disabled={reading || persona.photos.length === 0}>
          {reading ? "Reading" : analysis ? "Read again" : "Read features"}
        </Button>
        {reading ? (
          <p className="text-sm text-muted">Looking at face, hair, build, and stature…</p>
        ) : null}
        {error ? (
          <p role="alert" className="max-w-xl text-sm leading-relaxed text-danger">
            {error}
          </p>
        ) : null}
        {notice ? <p className="max-w-xl text-sm leading-relaxed text-muted">{notice}</p> : null}
      </div>

      {analysis && !analysis.refused ? (
        <div className="grid gap-4">
          <ReadingBlock title="Body">
            {persona.bodyFigureId ? (
              <BlobImage blobId={persona.bodyFigureId} alt="" className="w-full rounded-lg bg-paper-2" />
            ) : null}
            <BodySizes form={analysis.body.form} />
          </ReadingBlock>
          <ReadingBlock title="Stature">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="height" hint="cm">
                Height
              </FieldLabel>
                <TextField
                  id="height"
                  inputMode="numeric"
                  value={analysis.stature.heightCm ?? ""}
                  onChange={(event) =>
                    updateAnalysis({
                      ...analysis,
                      stature: { ...analysis.stature, heightCm: numberOrNull(event.target.value) },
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
                  value={analysis.stature.weightKg ?? ""}
                  onChange={(event) =>
                    updateAnalysis({
                      ...analysis,
                      stature: { ...analysis.stature, weightKg: numberOrNull(event.target.value) },
                    })
                  }
                />
              </div>
            </div>
          </ReadingBlock>
        </div>
      ) : null}

      <div className="mt-10">
        {confirmDelete ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              onClick={() => {
                void removePersona(personaId).then(() => navigate({ to: "/people" }));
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
            Delete persona
          </Button>
        )}
      </div>
    </>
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
  onRemove,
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
  onView?: (photoId: string, view: string) => void;
  onRemove: (photoId: string) => void;
}) {
  const photosRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const linkId = `${kind}-link`;
  return (
    <Panel
      tabIndex={0}
      onPaste={(event) => {
        const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
        if (!files.length) return;
        event.preventDefault();
        onFiles(files);
      }}
    >
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="font-display text-2xl tracking-tight">{title}</h2>
        <p className="text-xs text-faint">
          {photos.length} / {PHOTO_LIMIT}
        </p>
      </div>
      <p className="mb-4 text-sm leading-relaxed text-muted">{lede} You can paste a photo here.</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => photosRef.current?.click()} disabled={busy}>
          Add photos
        </Button>
        <Button variant="secondary" onClick={() => cameraRef.current?.click()} disabled={busy}>
          Camera
        </Button>
        <input
          ref={photosRef}
          className="sr-only"
          type="file"
          accept="image/*"
          multiple
          onChange={(event) => {
            onFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <input
          ref={cameraRef}
          className="sr-only"
          type="file"
          accept="image/*"
          capture={kind === "face" ? "user" : "environment"}
          onChange={(event) => {
            onFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      <form
        className="mb-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmitLink();
        }}
      >
        <div className="min-w-0 flex-1">
          <FieldLabel htmlFor={linkId} hint="One or more">
            Photo link
          </FieldLabel>
          <TextField
            id={linkId}
            value={link}
            inputMode="url"
            autoComplete="off"
            placeholder="Instagram, image link, or Grok Imagine"
            onChange={(event) => onLinkChange(event.target.value)}
          />
        </div>
        <Button className="sm:self-end" type="submit" variant="secondary" disabled={busy || !link.trim()}>
          {linking ? "Adding" : "Add link"}
        </Button>
      </form>
      {photos.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo) => {
            const main = kind === "face" && photo.id === coverId;
            return (
              <li key={photo.id} className="rounded-lg border border-line bg-paper p-2">
                <BlobImage blobId={photo.blobId} alt="" className="aspect-[3/4] w-full rounded-md" />
                <div className={`mt-2 grid gap-2 ${kind === "face" ? "grid-cols-2" : "grid-cols-1"}`}>
                  {kind === "face" ? (
                    <Button
                      variant={main ? "primary" : "secondary"}
                      className="px-2"
                      aria-pressed={main}
                      onClick={() => onCover(photo.id)}
                    >
                      {main ? "Main" : "Use"}
                    </Button>
                  ) : null}
                  <Button variant="ghost" className="px-2" onClick={() => onRemove(photo.id)}>
                    Remove
                  </Button>
                </div>
                {kind === "body" && onView ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {BODY_VIEWS.map((view) => {
                      const on = photo.view === view.id;
                      return (
                        <button
                          key={view.id}
                          type="button"
                          aria-pressed={on}
                          className={`rounded-full border px-2 py-1 text-xs ${on ? "border-ink bg-ink text-paper" : "border-line text-muted"}`}
                          onClick={() => onView(photo.id, on ? "" : view.id)}
                        >
                          {view.label}
                        </button>
                      );
                    })}
                    {photo.view && !bodyViewLabel(photo.view) ? (
                      <span className="px-1 py-1 text-xs text-muted">{photo.view}</span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function MatchScores({ persona }: { persona: Persona }) {
  const report = matchReport(persona);
  return (
    <Panel className="mb-8">
      <h2 className="font-display text-2xl tracking-tight">Match</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <ScoreMeter label="Angles" score={report.face} band={report.faceLabel} />
        <ScoreMeter label="Body" score={report.body} band={report.bodyLabel} />
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <TipList title="Raise the angle score" tips={report.faceTips} />
        <TipList title="Raise the body score" tips={report.bodyTips} />
      </div>
    </Panel>
  );
}

function ScoreMeter({ label, score, band }: { label: string; score: number; band: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-sm text-muted">{band}</p>
      </div>
      <p className="font-display text-4xl tracking-tight">{score}</p>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper-2"
        role="meter"
        aria-label={`${label} match`}
        aria-valuenow={score}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full bg-ink" style={{ width: `${score}%` }} />
      </div>
    </div>
  );
}

function TipList({ title, tips }: { title: string; tips: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      {tips.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-muted">This set is enough.</p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {tips.map((tip) => (
            <li key={tip} className="text-sm leading-relaxed text-muted">
              {tip}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function numberOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : null;
}

function BodySizes({ form }: { form: BodyForm | null }) {
  if (!form) return null;
  const rows = [
    ["Upper arm", form.upperArm],
    ["Chest", form.chest],
    ["Waist", form.waist],
    ["Hip", form.hip],
    ["Glute", form.glute],
    ["Thighs", form.thigh],
  ] as const;
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 text-sm">
          <dt className="text-muted">{label}</dt>
          <dd className="tabular-nums">{value.toFixed(2)}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReadingBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Panel>
      <h2 className="mb-3 font-display text-2xl tracking-tight">{title}</h2>
      {children}
    </Panel>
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
  const [custom, setCustom] = useState("");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileFor = useRef<string | null>(null);

  function save(next: PersonaDefault[]) {
    onChange(next.slice(0, 8));
  }

  function addName(name: string) {
    const trimmed = name.trim().slice(0, 40);
    if (!trimmed) return;
    if (defaults.some((item) => item.name.toLowerCase() === trimmed.toLowerCase())) return;
    if (defaults.length >= 8) {
      onError("Eight defaults is the limit.");
      return;
    }
    save([...defaults, { id: crypto.randomUUID(), name: trimmed, note: "", blobId: null, enabled: true }]);
    setCustom("");
  }

  async function storeBlob(id: string, blob: Blob) {
    const jpeg = await fileToJpegBlob(blob, 1200, 0.82);
    const blobId = crypto.randomUUID();
    await putBlob(blobId, jpeg);
    const previous = defaults.find((item) => item.id === id)?.blobId;
    if (previous) await deleteBlob(previous);
    save(defaults.map((item) => (item.id === id ? { ...item, blobId } : item)));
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

  return (
    <Panel className="mb-8">
      <h2 className="font-display text-2xl tracking-tight">Defaults</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {DEFAULT_SUGGESTIONS.map((name) => {
          const on = defaults.some((item) => item.name.toLowerCase() === name.toLowerCase());
          return (
            <button
              key={name}
              type="button"
              disabled={on}
              className={`rounded-full border px-2 py-1 text-xs ${on ? "border-ink bg-ink text-paper" : "border-line text-muted"}`}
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
        <TextField value={custom} placeholder="Name a default" onChange={(event) => setCustom(event.target.value)} />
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
                  className={`rounded-full border px-2 py-1 text-xs ${item.enabled ? "border-ink bg-ink text-paper" : "border-line text-muted"}`}
                  onClick={() => save(defaults.map((entry) => (entry.id === item.id ? { ...entry, enabled: !entry.enabled } : entry)))}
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
              <TextField
                className="mt-2"
                value={item.note}
                placeholder="Short note, if the picture isn’t enough"
                onChange={(event) =>
                  save(defaults.map((entry) => (entry.id === item.id ? { ...entry, note: event.target.value.slice(0, 160) } : entry)))
                }
              />
              {item.blobId ? <BlobImage blobId={item.blobId} alt="" className="mt-3 aspect-[3/4] w-24 rounded-md" /> : null}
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
                <TextField
                  value={links[item.id] ?? ""}
                  inputMode="url"
                  placeholder="Image link"
                  onChange={(event) => setLinks((current) => ({ ...current, [item.id]: event.target.value }))}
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
    const flagged = next.some((voice) => voice.isDefault) ? next : next.map((voice, index) => ({ ...voice, isDefault: index === 0 }));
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
      onError(err instanceof Error ? err.message : "That voice didn’t come back.");
    } finally {
      setMaking(false);
    }
  }

  return (
    <Panel className="mb-8">
      <h2 className="font-display text-2xl tracking-tight">Voice</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        Add a sample or generate one. The default voice is used when this person acts.
      </p>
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
          <li key={voice.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2">
            <VoicePlay blobId={voice.blobId} />
            <span className="min-w-0 flex-1 text-sm">
              {voice.name}
              <span className="text-muted"> · {voice.tone}</span>
            </span>
            <Button
              variant={voice.isDefault ? "primary" : "secondary"}
              className="px-2"
              onClick={() => save(voices.map((item) => ({ ...item, isDefault: item.id === voice.id })))}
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
