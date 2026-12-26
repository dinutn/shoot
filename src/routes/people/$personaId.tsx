import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { BackLink, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea, TextField } from "@/components/ui/field";
import { getBlob } from "@/lib/take/db";
import { analyzePersona, fetchInstagram, pullImage, pullPublicImage, readGrokImagine } from "@/lib/take/functions";
import { instagramTarget } from "@/lib/take/ig-parse";
import { grokPostTarget } from "@/lib/take/grok-link";
import { blobToApiDataUrl, dataUrlToBlob, fileToJpegBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import { PHOTO_LIMIT, matchReport, photosOf, stampConfidence, type Analysis, type Persona, type PersonaPhoto, type PhotoKind } from "@/lib/take/types";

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

  async function onFiles(kind: PhotoKind, list: FileList | null) {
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
      const bodies = photosOf(persona, "body");
      const cover = faces.find((photo) => photo.id === persona.coverPhotoId) ?? faces[0];
      const facePick: PersonaPhoto[] = [];
      if (cover) facePick.push(cover);
      for (const photo of faces) {
        if (facePick.length >= (bodies.length ? 2 : 4)) break;
        if (!facePick.some((item) => item.id === photo.id)) facePick.push(photo);
      }
      const bodyPick = bodies.slice(0, faces.length ? 2 : 4);
      const ordered = [...facePick, ...bodyPick].slice(0, 4);
      const images: string[] = [];
      let loadedFaces = 0;
      for (const photo of ordered) {
        const blob = await getBlob(photo.blobId);
        if (!blob) continue;
        images.push(await blobToApiDataUrl(blob));
        if (facePick.some((item) => item.id === photo.id)) loadedFaces += 1;
      }
      if (!images.length) throw new Error("Those photos couldn’t be read. Add them again.");
      const note = (persona.grokSources ?? [])
        .map((source) => source.visualIdentity)
        .filter(Boolean)
        .join("\n")
        .slice(0, 700);
      const result = await analyzePersona({ data: { images, faceCount: loadedFaces, note } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await patchPersona(personaId, {
        analysis: stampConfidence(result.analysis, { ...persona, name: trimmed }),
        name: trimmed,
      });
      setNotice(
        bodies.length
          ? "Reading saved on this phone. Correct anything that looks wrong."
          : "Reading saved. No body photo, so height and weight are a weaker guess.",
      );
    } catch (err) {
      setError(message(err));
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
          lede="A front, a three-quarter, and a side. A new angle is turned from these, not invented."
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
        {photosOf(persona, "face").length < 3 ? (
          <p className="text-sm leading-relaxed text-muted">
            One face photo is not enough when the camera turns. Add the missing angles, then read the features again.
          </p>
        ) : null}
        <PhotoLane
          kind="body"
          title="Body"
          lede="Full or three-quarter length, clothed. Used for build and the height and weight guess."
          photos={photosOf(persona, "body")}
          coverId={null}
          link={links.body}
          linking={linking === "body"}
          busy={linking !== null}
          onLinkChange={(value) => setLinks((current) => ({ ...current, body: value }))}
          onFiles={(list) => void onFiles("body", list)}
          onSubmitLink={() => void onLink("body")}
          onCover={() => undefined}
          onRemove={(photoId) => void removePhoto(personaId, photoId)}
        />
      </div>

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
          <ReadingBlock title="How they read">
            <TextArea
              value={analysis.presentation}
              onChange={(event) => updateAnalysis({ ...analysis, presentation: event.target.value })}
            />
          </ReadingBlock>
          <ReadingBlock title="Face">
            <FieldGrid
              idPrefix="face"
              fields={[
                ["Shape", analysis.face.shape, "shape"],
                ["Eyes", analysis.face.eyes, "eyes"],
                ["Brows", analysis.face.brows, "brows"],
                ["Nose", analysis.face.nose, "nose"],
                ["Lips", analysis.face.lips, "lips"],
                ["Skin", analysis.face.skin, "skin"],
                ["Marks", analysis.face.marks, "marks"],
              ]}
              onChange={(key, value) =>
                updateAnalysis({ ...analysis, face: { ...analysis.face, [key]: value } })
              }
            />
          </ReadingBlock>
          <ReadingBlock title="Hair">
            <FieldGrid
              idPrefix="hair"
              fields={[
                ["Type", analysis.hair.type, "type"],
                ["Length", analysis.hair.length, "length"],
                ["Color", analysis.hair.color, "color"],
                ["Texture", analysis.hair.texture, "texture"],
                ["Style", analysis.hair.style, "style"],
              ]}
              onChange={(key, value) =>
                updateAnalysis({ ...analysis, hair: { ...analysis.hair, [key]: value } })
              }
            />
          </ReadingBlock>
          <ReadingBlock title="Body">
            <FieldGrid
              idPrefix="body"
              fields={[
                ["Type", analysis.body.type, "type"],
                ["Build", analysis.body.build, "build"],
                ["Proportions", analysis.body.proportions, "proportions"],
              ]}
              onChange={(key, value) =>
                updateAnalysis({ ...analysis, body: { ...analysis.body, [key]: value } })
              }
            />
          </ReadingBlock>
          <ReadingBlock title="Stature">
            <p className="mb-3 text-sm leading-relaxed text-muted">
              A visual guess from the photos, often off by a lot. Not a measurement.
            </p>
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
            <div className="mt-3">
              <FieldLabel htmlFor="stature-note">Note</FieldLabel>
              <TextArea
                id="stature-note"
                value={analysis.stature.note}
                onChange={(event) =>
                  updateAnalysis({
                    ...analysis,
                    stature: { ...analysis.stature, note: event.target.value },
                  })
                }
              />
            </div>
          </ReadingBlock>
          <ReadingBlock title="Brief">
            <TextArea
              value={analysis.brief}
              onChange={(event) => updateAnalysis({ ...analysis, brief: event.target.value })}
            />
          </ReadingBlock>
          <ReadingBlock title="Identity line">
            <p className="mb-3 text-sm leading-relaxed text-muted">
              This is what a post uses to keep their face. Correct anything the reading got wrong.
            </p>
            <TextArea
              value={analysis.imagePrompt}
              onChange={(event) => updateAnalysis({ ...analysis, imagePrompt: event.target.value })}
            />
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
  onFiles: (list: FileList | null) => void;
  onSubmitLink: () => void;
  onCover: (photoId: string) => void;
  onRemove: (photoId: string) => void;
}) {
  const photosRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const linkId = `${kind}-link`;
  return (
    <Panel>
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="font-display text-2xl tracking-tight">{title}</h2>
        <p className="text-xs text-faint">
          {photos.length} / {PHOTO_LIMIT}
        </p>
      </div>
      <p className="mb-4 text-sm leading-relaxed text-muted">{lede}</p>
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
      <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">
        Angles is face likeness across turns. One face photo stays low. Three or more angles of the same face score high. Body is the clothed build.
      </p>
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

function ReadingBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Panel>
      <h2 className="mb-3 font-display text-2xl tracking-tight">{title}</h2>
      {children}
    </Panel>
  );
}

function FieldGrid({
  idPrefix,
  fields,
  onChange,
}: {
  idPrefix: string;
  fields: [string, string, string][];
  onChange: (key: string, value: string) => void;
}) {
  return (
    <div className="grid gap-3">
      {fields.map(([label, value, key]) => (
        <div key={key}>
          <FieldLabel htmlFor={`${idPrefix}-${key}`}>{label}</FieldLabel>
          <TextField
            id={`${idPrefix}-${key}`}
            value={value}
            onChange={(event) => onChange(key, event.target.value)}
          />
        </div>
      ))}
    </div>
  );
}
