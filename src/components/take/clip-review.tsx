import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { ConfirmBox, EmptyBox } from "@/components/take/parts";
import { ArrowIcon } from "@/components/take/icons";
import { KindSwitch } from "@/components/take/kind-switch";
import { LiveWork, RunBar } from "@/components/take/live-work";
import { Label, PageTitle, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextArea } from "@/components/ui/field";
import { patchClip, useClips } from "@/lib/take/clip-watch";
import { clipStacks, loadClips, saveClips, type Clip } from "@/lib/take/clips";
import { deleteBlob, getBlob } from "@/lib/take/db";
import { editClip } from "@/lib/take/functions";
import { blobToDataUrl, downloadBlob } from "@/lib/take/images";
import { nextVersion, versionName } from "@/lib/take/types";
import { errorWords, refreshUsage } from "@/lib/take/usage";

/** Grok can change a finished clip only up to this many seconds. */
const LONGEST_EDIT = 8.7;

const STATUS: Record<Clip["status"], string> = {
  making: "Making your clip. This can take a few minutes.",
  paused: "Paused",
  stopped: "Stopped",
  ready: "Ready to play",
  error: "This clip didn’t finish.",
};

const keyOf = (clip: Clip) => clip.stackId || clip.id;

/** The clip side of Edit: watch it, change it, share it, and move between clips. */
export function ClipReview({ chosen }: { chosen?: string }) {
  const navigate = useNavigate();
  const clips = useClips();
  const stacks = clipStacks(clips);
  const stack = stacks.find((item) => keyOf(item[0]) === chosen) ?? stacks[0];
  const [versionId, setVersionId] = useState("");
  // A new version opens by itself, because the newest is shown unless one is picked.
  const clip = stack?.find((item) => item.id === versionId) ?? stack?.[stack.length - 1];

  return (
    <>
      <PageTitle title="Review & refine." lede="Watch your clip, change it, then share it." />
      <KindSwitch kind="clip" />
      {!clip || !stack ? (
        <EmptyBox title="No clips yet" body="The clips you shoot show up here.">
          <Button
            variant="secondary"
            data-explore=""
            onClick={() => void navigate({ to: "/video", search: {} })}
          >
            Go to Shoot
          </Button>
        </EmptyBox>
      ) : (
        <div className="grid gap-5">
          <Panel>
            <p className="truncate text-base font-semibold leading-5">
              {clip.name} {versionName(clip.version)}
            </p>
            <p role="status" className="mb-2.5 text-[13px] leading-[18px] text-muted last:mb-0">
              {clip.secs ? `${clip.secs} sec. ` : ""}
              {STATUS[clip.status]}
            </p>
            {clip.status === "making" || clip.status === "paused" ? (
              <>
                <ClipProgress
                  startedAt={clip.startedAt}
                  frozenMs={clip.frozenMs}
                  paused={clip.status === "paused"}
                />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {clip.status === "making" ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        patchClip(clip.id, {
                          status: "paused",
                          frozenMs: clip.frozenMs + Math.max(0, Date.now() - clip.startedAt),
                        })
                      }
                    >
                      Pause
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        patchClip(clip.id, { status: "making", startedAt: Date.now() })
                      }
                    >
                      Resume
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => patchClip(clip.id, { status: "stopped", error: "" })}
                  >
                    Stop
                  </Button>
                </div>
              </>
            ) : null}
            {clip.error ? (
              <p role="alert" className="text-sm font-semibold leading-5 text-danger">
                {clip.error}
              </p>
            ) : null}
          </Panel>
          <LiveWork exceptClip={clip.id} />

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
            <section className="min-w-0">
              <Label>Clip</Label>
              {clip.status === "ready" && clip.blobId ? (
                <ClipView key={clip.id} blobId={clip.blobId} />
              ) : (
                <div className="mx-auto aspect-[9/16] max-w-[17rem] overflow-hidden rounded-lg bg-paper-2 md:max-w-[19rem]">
                  <BlobImage
                    blobId={clip.thumbId}
                    alt=""
                    className="size-full object-cover opacity-50"
                  />
                </div>
              )}
              {stack.length > 1 ? (
                <div
                  className="mt-3 flex flex-wrap justify-center gap-2"
                  role="group"
                  aria-label="Versions"
                >
                  {stack.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-explore=""
                      aria-pressed={item.id === clip.id}
                      onClick={() => setVersionId(item.id)}
                      className={`min-h-11 min-w-11 rounded-sm border px-3 text-sm font-semibold ${item.id === clip.id ? "border-ink bg-ink text-card" : "border-line bg-card hover:bg-paper-2"}`}
                    >
                      {versionName(item.version)}
                      {item.status === "making" ? " …" : ""}
                    </button>
                  ))}
                </div>
              ) : null}
            </section>
            <ClipTools
              key={clip.id}
              clip={clip}
              onNewVersion={() => setVersionId("")}
              onDeleted={() => setVersionId("")}
            />
          </div>

          {stacks.length > 1 ? (
            <section>
              <Label>Your clips</Label>
              <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                {stacks.map((item) => {
                  const last = item[item.length - 1];
                  const active = item.find(
                    (clip) => clip.status === "making" || clip.status === "paused",
                  );
                  const on = item === stack;
                  return (
                    <li key={keyOf(last)}>
                      <button
                        type="button"
                        data-explore=""
                        aria-label={`Show ${last.name}`}
                        aria-pressed={on}
                        onClick={() => {
                          setVersionId("");
                          void navigate({ to: "/clips", search: { clip: keyOf(last) } });
                          window.scrollTo(0, 0);
                        }}
                        className={`block w-full overflow-hidden rounded-md bg-card text-left ${on ? "ring-[2.5px] ring-ink" : "border border-line"}`}
                      >
                        <BlobImage
                          blobId={last.thumbId}
                          alt=""
                          className="aspect-[3/4] w-full object-cover"
                        />
                        <span className="block truncate px-2 pt-1.5 text-[13px] font-semibold leading-[18px]">
                          {last.name}
                        </span>
                        <span className="block px-2 pb-2">
                          {active ? (
                            <RunBar
                              label={active.status === "paused" ? "Paused" : "Making"}
                              startedAt={active.startedAt}
                              frozenMs={active.frozenMs}
                              paused={active.status === "paused"}
                              span={70_000}
                            />
                          ) : (
                            <span className="text-xs leading-4 text-muted">
                              {last.status === "ready"
                                ? "Ready"
                                : last.status === "error"
                                  ? "Failed"
                                  : STATUS[last.status]}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </>
  );
}

function ClipTools({
  clip,
  onNewVersion,
  onDeleted,
}: {
  clip: Clip;
  onNewVersion: () => void;
  onDeleted: () => void;
}) {
  const navigate = useNavigate();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const ready = clip.status === "ready" && Boolean(clip.blobId);
  const tooLong = (clip.secs ?? 0) > LONGEST_EDIT;

  async function file(): Promise<File | null> {
    const blob = clip.blobId ? await getBlob(clip.blobId) : null;
    if (!blob) {
      setError("That clip isn’t on this device.");
      return null;
    }
    const safe = clip.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return new File([blob], `studio-${safe || "clip"}.mp4`, { type: blob.type || "video/mp4" });
  }

  async function download() {
    setError("");
    const item = await file();
    if (item) downloadBlob(item, item.name);
  }

  async function change() {
    if (!note.trim()) {
      setError("Write what to change.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const item = await file();
      if (!item) return;
      if (item.size > 8_000_000) {
        setError("That clip is too large to change. Shoot it again from Shoot.");
        return;
      }
      const started = await editClip({
        data: { prompt: note.trim(), video: await blobToDataUrl(item) },
      });
      if (!started.ok) {
        setError(started.error);
        return;
      }
      const all = loadClips();
      const next: Clip = {
        ...clip,
        id: crypto.randomUUID(),
        prompt: note.trim(),
        status: "making",
        error: "",
        blobId: null,
        requestId: started.requestId,
        createdAt: Date.now(),
        startedAt: Date.now(),
        frozenMs: 0,
        stackId: keyOf(clip),
        version: nextVersion(all.filter((other) => keyOf(other) === keyOf(clip))),
      };
      saveClips([next, ...all]);
      onNewVersion();
      window.scrollTo(0, 0);
    } catch (err) {
      setError(errorWords(err, "The change didn’t start."));
    } finally {
      void refreshUsage();
      setBusy(false);
    }
  }

  async function remove() {
    setConfirming(false);
    if (clip.blobId) await deleteBlob(clip.blobId);
    saveClips(loadClips().filter((item) => item.id !== clip.id));
    onDeleted();
  }

  return (
    <div className="grid gap-4">
      {error ? (
        <p role="alert" className="text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
      {ready && !tooLong ? (
        <div>
          <FieldLabel htmlFor={`change-${clip.id}`}>Change this clip</FieldLabel>
          <TextArea
            id={`change-${clip.id}`}
            value={note}
            maxLength={400}
            className="min-h-20"
            placeholder="Slow the turn. Keep the same person and the room."
            onChange={(event) => setNote(event.target.value)}
          />
          <Button
            className="mt-2.5"
            full
            variant="secondary"
            disabled={busy}
            onClick={() => void change()}
          >
            {busy ? "Starting" : "Make this change"}
          </Button>
        </div>
      ) : null}
      {ready && tooLong ? (
        <p className="px-1 text-[13px] leading-[18px] text-muted">
          Grok can change clips of up to 8 seconds. For this one, change the shots and shoot again.
        </p>
      ) : null}
      <Button
        full
        variant="secondary"
        data-explore=""
        onClick={() => void navigate({ to: "/video", search: {} })}
      >
        Back to the shots
      </Button>
      {ready ? (
        <Button
          full
          data-explore=""
          onClick={() => void navigate({ to: "/compose", search: { clip: clip.id } })}
        >
          Continue to Post
          <ArrowIcon />
        </Button>
      ) : null}
      <div className="flex justify-between">
        <Button variant="ghost" className="px-1" disabled={!ready} onClick={() => void download()}>
          Download
        </Button>
        <Button variant="danger" className="px-1" onClick={() => setConfirming(true)}>
          Delete clip
        </Button>
      </div>
      {confirming ? (
        <ConfirmBox
          title="Delete this clip?"
          body="It also leaves your Gallery. You can’t undo this."
          onKeep={() => setConfirming(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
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
        <span>{paused ? "Paused" : "Making"}</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={paused ? "Paused" : "Making"}
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${value}%` }} />
      </div>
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
  return (
    <video
      className="mx-auto max-h-[75vh] w-full max-w-[22rem] rounded-lg bg-ink"
      src={url}
      controls
      playsInline
    />
  );
}
