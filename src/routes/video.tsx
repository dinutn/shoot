import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { OverrideCard } from "@/components/take/override-card";
import { CrossIcon } from "@/components/take/icons";
import { Choice } from "@/components/take/parts";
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
  readClip,
} from "@/lib/take/functions";
import {
  blobToApiDataUrl,
  blobToDataUrl,
  coverOverridePerson,
  cropHead,
  dataUrlToBlob,
  downloadBlob,
  fileToJpegBlob,
} from "@/lib/take/images";
import { instagramTarget } from "@/lib/take/ig-parse";
import { useStudio } from "@/lib/take/store";
import { clipStacks, loadClips, saveClips, type Clip } from "@/lib/take/clips";
import {
  emptyCostume,
  emptyOverrides,
  photosOf,
  versionName,
  nextVersion,
  bodySizeLine,
  viewScore,
  VOICE_TONES,
  type PersonaCostume,
  type SceneOverride,
  type VoiceTone,
} from "@/lib/take/types";
import { LeftToday } from "@/components/take/account";
import { errorWords, refreshUsage } from "@/lib/take/usage";

export const Route = createFileRoute("/video")({
  component: VideoPage,
});

function readTable(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.includes("\t")) return line.split("\t").map((cell) => cell.trim());
      if (line.includes("|"))
        return line
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean);
      return [line];
    })
    .filter((row) => !row.every((cell) => /^[-:]+$/.test(cell)));
  if (rows.length < 2 || (rows[0]?.length ?? 0) < 2) return text;
  const known = ["character", "action", "dialogue", "dialog", "camera"];
  const hasHeader = rows[0].some((cell) => known.some((word) => cell.toLowerCase().includes(word)));
  const labels = hasHeader ? rows[0] : ["Character", "Action", "Dialogue", "Camera"];
  const body = hasHeader ? rows.slice(1) : rows;
  const lines = body
    .map((row) =>
      row
        .map((cell, index) => (cell ? `${labels[index] || `Column ${index + 1}`}: ${cell}` : ""))
        .filter(Boolean)
        .join(". "),
    )
    .filter(Boolean);
  return lines.join(" ") || text;
}

function VideoPage() {
  const navigate = useNavigate();
  const posts = useStudio((state) => state.posts);
  const personas = useStudio((state) => state.personas);
  const [mode, setMode] = useState<"frames" | "act">("frames");
  const [startId, setStartId] = useState<string | null>(null);
  const [endId, setEndId] = useState<string | null>(null);
  const [slot, setSlot] = useState<"start" | "end" | null>(null);
  const [motion, setMotion] = useState("");
  const [description, setDescription] = useState("");
  const [personaIds, setPersonaIds] = useState<string[]>([]);
  const [environment, setEnvironment] = useState<SceneOverride>(() => emptyOverrides()[0]);
  const [costumes, setCostumes] = useState<PersonaCostume[]>([]);
  const [overrideLinks, setOverrideLinks] = useState<Record<string, string>>({});
  const [linkingPart, setLinkingPart] = useState<string | null>(null);
  const [duration, setDuration] = useState<6 | 10>(6);
  const [clipName, setClipName] = useState("");
  const [table, setTable] = useState("");
  const [tone, setTone] = useState<VoiceTone | "">("");
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [productUrl, setProductUrl] = useState<string | null>(null);
  const [productBlob, setProductBlob] = useState<Blob | null>(null);
  const [productNote, setProductNote] = useState("");
  const productRef = useRef<HTMLInputElement>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editNotes, setEditNotes] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState("");
  const [stackAt, setStackAt] = useState<Record<string, number>>({});

  const frames = posts.flatMap((post) =>
    post.frames
      .filter((frame) => frame.status === "ready" && frame.blobId)
      .map((frame) => ({ id: frame.id, blobId: frame.blobId, title: post.title })),
  );

  useEffect(() => {
    setClips(loadClips());
  }, []);

  useEffect(() => {
    const pending = clips.filter((clip) => clip.status === "making" && clip.requestId);
    if (!pending.length) return;
    let cancel = false;
    const tick = async () => {
      for (const clip of pending) {
        if (cancel) return;
        const result = await readClip({ data: { requestId: clip.requestId } }).catch(() => null);
        if (!result || cancel) continue;
        if (!result.ok) {
          update(clip.id, { status: "error", error: result.error });
          void refreshUsage();
          continue;
        }
        if (result.status !== "ready") continue;
        const blobId = crypto.randomUUID();
        await putBlob(blobId, dataUrlToBlob(result.dataUrl));
        update(clip.id, { status: "ready", blobId, error: "" });
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 4000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [clips]);

  function update(id: string, patch: Partial<Clip>) {
    setClips((current) => {
      const next = current.map((clip) => {
        if (clip.id !== id) return clip;
        if (clip.status === "stopped" && patch.status !== "stopped") return clip;
        if (clip.status === "paused" && (patch.status === "ready" || patch.status === "error"))
          return clip;
        return { ...clip, ...patch };
      });
      saveClips(next);
      return next;
    });
  }

  function pauseClip(clip: Clip) {
    update(clip.id, {
      status: "paused",
      frozenMs: clip.frozenMs + Math.max(0, Date.now() - clip.startedAt),
    });
  }

  function resumeClip(clip: Clip) {
    update(clip.id, { status: "making", startedAt: Date.now() });
  }

  function stopClip(id: string) {
    update(id, { status: "stopped", error: "" });
  }

  async function fileFor(clip: Clip): Promise<File | null> {
    if (!clip.blobId) return null;
    const blob = await getBlob(clip.blobId);
    if (!blob) return null;
    const safe =
      clip.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "clip";
    return new File([blob], `studio-${safe}.mp4`, { type: blob.type || "video/mp4" });
  }

  async function downloadClip(clip: Clip) {
    const file = await fileFor(clip);
    if (!file) {
      setError("That clip isn’t on this device.");
      return;
    }
    downloadBlob(file, file.name);
    setError("");
  }

  async function postClip(clip: Clip) {
    setError("");
    setNotice("");
    const file = await fileFor(clip);
    if (!file) {
      setError("That clip isn’t on this device.");
      return;
    }
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: clip.name || "STUDIO" });
        setNotice("Finish the post in Instagram.");
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(errorWords(err, "Couldn’t hand the clip to Instagram."));
      return;
    }
    setError("This device can’t share a video. Download it and add it in Instagram.");
  }

  async function reviseClip(clip: Clip) {
    const note = (editNotes[clip.id] ?? "").trim();
    if (!note) {
      setError("Write what to change.");
      return;
    }
    if (!clip.blobId) {
      setError("That clip isn’t on this device.");
      return;
    }
    setEditing(clip.id);
    setError("");
    setNotice("");
    try {
      const blob = await getBlob(clip.blobId);
      if (!blob) {
        setError("That clip isn’t on this device.");
        return;
      }
      if (blob.size > 8_000_000) {
        setError("That clip is too long to edit. Edits work up to about 8 seconds.");
        return;
      }
      const started = await editClip({ data: { prompt: note, video: await blobToDataUrl(blob) } });
      if (!started.ok) {
        setError(started.error);
        return;
      }
      const next: Clip = {
        id: crypto.randomUUID(),
        name: clip.name,
        mode: clip.mode,
        prompt: note,
        status: "making",
        error: "",
        blobId: null,
        thumbId: clip.thumbId,
        requestId: started.requestId,
        createdAt: Date.now(),
        startedAt: Date.now(),
        frozenMs: 0,
        stackId: clip.stackId || clip.id,
        version: nextVersion(
          clips.filter((item) => (item.stackId || item.id) === (clip.stackId || clip.id)),
        ),
      };
      setClips((current) => {
        const saved = [next, ...current].slice(0, 24);
        saveClips(saved);
        return saved;
      });
      setEditNotes((current) => ({ ...current, [clip.id]: "" }));
    } catch (err) {
      setError(errorWords(err, "The edit didn’t start."));
    } finally {
      setEditing("");
    }
  }

  async function deleteClip(clip: Clip) {
    if (clip.status === "making" || clip.status === "paused") {
      update(clip.id, { status: "stopped", error: "" });
    }
    if (clip.blobId) await deleteBlob(clip.blobId);
    setClips((current) => {
      const next = current.filter((item) => item.id !== clip.id);
      saveClips(next);
      return next;
    });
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

  function setProduct(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Choose a product picture.");
      return;
    }
    if (productUrl) URL.revokeObjectURL(productUrl);
    setProductBlob(file);
    setProductUrl(URL.createObjectURL(file));
    setError("");
  }

  function chooseFrame(blobId: string) {
    if (slot === "end") setEndId(blobId);
    else setStartId(blobId);
    setSlot(null);
  }

  async function make() {
    setError("");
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
      if (!description.trim() && !table.trim()) {
        setError("Add a description or paste the table.");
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
      prompt = [description.trim(), readTable(table)].filter(Boolean).join(" ");
    } else if (!imageId) {
      setError("Choose a start picture.");
      return;
    } else {
      prompt =
        [motion.trim(), description.trim(), readTable(table)].filter(Boolean).join(" ") ||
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
      tone || voice ? `Tone of voice: ${tone || voice?.tone}.` : "",
      voice ? `Speak as the saved voice ${voice.name}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    prompt = `${prompt} ${spoken}`.trim();
    const references: string[] = [];
    const referenceLines: string[] = [];
    async function addReference(
      blobId: string | null,
      what: string,
      options?: { hide?: boolean; crop?: boolean },
    ) {
      if (!blobId || references.length >= 4) return false;
      const blob = await getBlob(blobId);
      if (!blob) return false;
      const prepared = options?.crop
        ? await cropHead(blob)
        : options?.hide
          ? await coverOverridePerson(blob)
          : blob;
      references.push(await blobToApiDataUrl(prepared));
      referenceLines.push(`Reference picture ${references.length} is ${what}.`);
      return true;
    }
    if (mode === "act") {
      const queue: { blobId: string | null; what: string; hide?: boolean; crop?: boolean }[] = [];
      const second = people[1];
      if (second) {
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
      const viewText = `${description} ${table}`;
      for (const person of people) {
        const body = photosOf(person, "body")
          .map((photo, index) => ({ photo, index, score: viewScore(photo.view, viewText) }))
          .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.photo;
        if (!body) continue;
        queue.push({
          blobId: body.blobId,
          what: `${person.name}'s body shape only. The face is covered. Do not take a face from it`,
          hide: true,
        });
      }
      for (const person of people) {
        for (const item of (person.defaults ?? []).filter(
          (entry) => entry.enabled && entry.blobId,
        )) {
          queue.push({
            blobId: item.blobId,
            what: `${person.name}'s ${item.name} only. Do not copy a face or a body`,
            hide: true,
          });
        }
      }
      for (const item of queue) {
        if (references.length >= 4) break;
        await addReference(item.blobId, item.what, { hide: item.hide, crop: item.crop });
      }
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
        .join(" ")
        .slice(0, 1100);
    }
    if (productBlob) {
      const use = productNote.trim() || "Use this product naturally in the scene.";
      prompt += ` Product, exactly as in the product photograph: ${use} Keep its shape, label, and color.`;
      if (references.length < 4) {
        references.push(await blobToApiDataUrl(productBlob));
        referenceLines.push(
          `Reference picture ${references.length} is the product. Keep its shape, label, and color.`,
        );
      }
    } else if (productNote.trim()) {
      prompt += ` Product: ${productNote.trim()}`;
    }
    if (mode !== "act") prompt = `${prompt} ${referenceLines.join(" ")}`.trim();
    prompt = prompt.slice(0, 1200);
    const startBlob = await getBlob(imageId);
    if (!startBlob) {
      setError("That photograph isn’t on this device.");
      return;
    }
    setBusy(true);
    try {
      const image = await blobToApiDataUrl(mode === "act" ? await cropHead(startBlob) : startBlob);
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
        name: clipName.trim() || (mode === "act" ? "Act" : "Clip"),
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
      };
      clip.stackId = clip.id;
      setClips((current) => {
        const next = [clip, ...current].slice(0, 12);
        saveClips(next);
        return next;
      });
    } catch (err) {
      setError(errorWords(err, "The video didn’t start."));
    } finally {
      void refreshUsage();
      setBusy(false);
    }
  }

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
            <Choice explore on={false} onClick={() => void navigate({ to: "/shoot" })}>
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
                onClick={() => setMode(id)}
                className={`rounded-lg border bg-card p-3 text-left ${mode === id ? "border-ink ring-[1.5px] ring-ink" : "border-line"}`}
              >
                <span className="block text-[15px] font-semibold leading-5">{title}</span>
                <span className="block text-[13px] leading-[18px] text-muted">{note}</span>
              </button>
            ))}
          </div>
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
                  onClear={() => setStartId(null)}
                />
                <FrameSlot
                  label="End"
                  blobId={endId}
                  onOpen={() => setSlot("end")}
                  onClear={() => setEndId(null)}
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
                  onChange={(event) => setMotion(event.target.value)}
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
                          setPersonaIds((current) =>
                            current.includes(person.id)
                              ? current.filter((id) => id !== person.id)
                              : [...current, person.id].slice(0, 2),
                          )
                        }
                      >
                        {person.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ActLook
                people={personas.filter((person) => personaIds.includes(person.id))}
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
                  setProduct(file);
                }}
                className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-line bg-paper-2 text-center text-sm text-muted"
              >
                {productUrl ? (
                  <img src={productUrl} alt="" className="size-full object-cover" />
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
                  onChange={(event) => setProductNote(event.target.value)}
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
                if (file) setProduct(file);
                event.target.value = "";
              }}
            />
            {productUrl ? (
              <Button
                variant="ghost"
                className="mt-2 px-2"
                onClick={() => {
                  if (productUrl) URL.revokeObjectURL(productUrl);
                  setProductUrl(null);
                  setProductBlob(null);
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
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="mb-4">
            <Label>06 Shot list</Label>
            <p className="mb-2 px-1 text-[13px] leading-[18px] text-muted">
              Paste rows from Excel: character, action, dialogue, camera.
            </p>
            <TextArea
              id="table"
              aria-label="Shot list"
              value={table}
              maxLength={1200}
              placeholder={
                "Character\tAction\tDialogue\tCamera\nRaji\tturns and laughs\tcome here\tslow push in"
              }
              onChange={(event) => setTable(event.target.value)}
            />
          </div>
          <div className="mb-4">
            <Label>07 Tone of voice</Label>
            <div className="flex flex-wrap gap-2">
              {VOICE_TONES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={tone === item.id}
                  className={`min-h-11 rounded-full border px-3 text-sm ${tone === item.id ? "border-ink bg-ink text-paper" : "border-line"}`}
                  onClick={() => setTone((current) => (current === item.id ? "" : item.id))}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <VoicePick
            personas={
              mode === "act"
                ? personas.filter((person) => personaIds.includes(person.id))
                : personas
            }
            voiceId={voiceId}
            onPick={setVoiceId}
          />
          <div className="mb-4">
            <FieldLabel htmlFor="clip-name">Name</FieldLabel>
            <TextField
              id="clip-name"
              value={clipName}
              maxLength={60}
              placeholder="Window turn"
              onChange={(event) => setClipName(event.target.value)}
            />
          </div>
          <Label>08 Length</Label>
          <div className="mb-5 grid grid-cols-2 gap-2">
            <Choice on={duration === 6} onClick={() => setDuration(6)}>
              6 sec
            </Choice>
            <Choice on={duration === 10} onClick={() => setDuration(10)}>
              10 sec
            </Choice>
          </div>
          <Button full disabled={busy} onClick={() => void make()}>
            {busy ? "Starting" : `Shoot ${duration}-second clip`}
          </Button>
          <div className="mt-2 empty:hidden">
            <LeftToday kind="clip" />
          </div>
          {error ? (
            <p role="alert" className="mt-3 text-sm leading-relaxed text-danger">
              {error}
            </p>
          ) : null}
          {notice ? <p className="mt-3 text-sm leading-relaxed text-muted">{notice}</p> : null}
        </div>
        <section className="mt-8 lg:mt-0">
          <Label>Your clips</Label>
          {clips.length === 0 ? <p className="text-sm text-muted">None yet.</p> : null}
          <ul className="grid gap-4">
            {clipStacks(clips).map((stack) => {
              const key = stack[0]?.stackId || stack[0]?.id;
              const stored = stackAt[key];
              const index =
                stored === undefined || stored < 0 || stored >= stack.length
                  ? stack.length - 1
                  : stored;
              const clip = stack[index];
              if (!clip) return null;
              const show = (next: number) => setStackAt((current) => ({ ...current, [key]: next }));
              return (
                <li
                  key={key}
                  className="rounded-lg border border-line bg-card p-3"
                  onTouchStart={(event) => {
                    event.currentTarget.dataset.x = String(event.changedTouches[0]?.clientX ?? 0);
                  }}
                  onTouchEnd={(event) => {
                    const start = Number(event.currentTarget.dataset.x ?? 0);
                    const dx = (event.changedTouches[0]?.clientX ?? 0) - start;
                    if (dx > 48 && index > 0) show(index - 1);
                    if (dx < -48 && index < stack.length - 1) show(index + 1);
                  }}
                >
                  <div className="flex gap-3">
                    <BlobImage
                      blobId={clip.thumbId}
                      alt=""
                      className="size-20 shrink-0 rounded-md object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {clip.name}{" "}
                        <span className="text-muted">{versionName(clip.version || index + 1)}</span>
                      </p>
                      <p className="text-sm text-muted">
                        {clip.status === "making"
                          ? "Rendering"
                          : clip.status === "paused"
                            ? "Paused"
                            : clip.status === "stopped"
                              ? "Stopped"
                              : clip.status === "ready"
                                ? "Ready"
                                : "Failed"}
                        {stack.length > 1 ? ` · ${index + 1} of ${stack.length}` : ""}
                      </p>
                    </div>
                  </div>
                  {stack.length > 1 ? (
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <Button
                        variant="secondary"
                        className="px-2"
                        disabled={index === 0}
                        onClick={() => show(index - 1)}
                      >
                        Previous
                      </Button>
                      <p className="text-sm tabular-nums text-muted">
                        {versionName(clip.version || index + 1)}
                      </p>
                      <Button
                        variant="secondary"
                        className="px-2"
                        disabled={index === stack.length - 1}
                        onClick={() => show(index + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  ) : null}
                  {clip.status === "making" || clip.status === "paused" ? (
                    <div className="mt-3">
                      <ClipProgress
                        startedAt={clip.startedAt}
                        frozenMs={clip.frozenMs}
                        paused={clip.status === "paused"}
                      />
                      <div className="mt-3 flex gap-2">
                        {clip.status === "making" ? (
                          <Button variant="secondary" onClick={() => pauseClip(clip)}>
                            Pause
                          </Button>
                        ) : (
                          <Button variant="secondary" onClick={() => resumeClip(clip)}>
                            Resume
                          </Button>
                        )}
                        <Button variant="secondary" onClick={() => stopClip(clip.id)}>
                          Stop
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {clip.error ? <p className="mt-2 text-sm text-danger">{clip.error}</p> : null}
                  {clip.status === "stopped" || clip.status === "error" ? (
                    <Button variant="ghost" className="mt-2" onClick={() => void deleteClip(clip)}>
                      Delete
                    </Button>
                  ) : null}
                  {clip.status === "ready" && clip.blobId ? (
                    <div className="mt-3">
                      <ClipView blobId={clip.blobId} />
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button onClick={() => void postClip(clip)}>Share</Button>
                        <Button variant="secondary" onClick={() => void downloadClip(clip)}>
                          Download
                        </Button>
                        <Button variant="ghost" onClick={() => void deleteClip(clip)}>
                          Delete
                        </Button>
                      </div>
                      <div className="mt-3">
                        <FieldLabel htmlFor={`edit-${clip.id}`}>Edit</FieldLabel>
                        <TextArea
                          id={`edit-${clip.id}`}
                          value={editNotes[clip.id] ?? ""}
                          maxLength={400}
                          placeholder="Slow the turn. Keep the same person and the room."
                          onChange={(event) =>
                            setEditNotes((current) => ({
                              ...current,
                              [clip.id]: event.target.value,
                            }))
                          }
                        />
                        <Button
                          className="mt-2"
                          disabled={editing === clip.id}
                          onClick={() => void reviseClip(clip)}
                        >
                          {editing === clip.id ? "Starting" : "Edit video"}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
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

function ClipProgress({
  startedAt,
  frozenMs,
  paused,
}: {
  startedAt: number;
  frozenMs: number;
  paused: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [paused]);
  const elapsed = frozenMs + (paused ? 0 : Math.max(0, now - startedAt));
  const steady = Math.min(1, elapsed / 70_000);
  const creep = elapsed > 70_000 ? 1 - Math.exp(-(elapsed - 70_000) / 90_000) : 0;
  const value = Math.min(96, Math.round(4 + steady * 82 + creep * 10));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3 text-sm text-muted">
        <span>{paused ? "Paused" : "Rendering"}</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={paused ? "Paused" : "Rendering"}
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${value}%` }} />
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

function ClipView({ blobId }: { blobId: string }) {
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
  if (!url) return null;
  return <video className="mt-3 w-full rounded-md" src={url} controls playsInline />;
}
