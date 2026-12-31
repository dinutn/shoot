import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ShotEditor } from "@/components/take/shot-list";
import { VideoRange } from "@/components/take/video-range";
import { BackLink } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField } from "@/components/ui/field";
import { deleteBlob, putBlob } from "@/lib/take/db";
import { pullReferenceVideo } from "@/lib/take/functions";
import { dataUrlToBlob } from "@/lib/take/images";
import { useClipDraft } from "@/lib/take/clip-draft";
import { clipLength, totalSecs, type Shot } from "@/lib/take/shots";
import { readShotsFromVideo } from "@/lib/take/shot-from-video";
import {
  loadShotLists,
  shotListsChanged,
  upsertShotList,
  type SavedShotList,
} from "@/lib/take/shot-lists";
import { errorWords } from "@/lib/take/usage";

export const Route = createFileRoute("/shots/$listId")({
  validateSearch: (search: Record<string, unknown>): { video?: boolean } =>
    search.video ? { video: true } : {},
  component: ShotListPage,
});

function ShotListPage() {
  const { listId } = Route.useParams();
  const { video } = Route.useSearch();
  const navigate = useNavigate();
  const [list, setList] = useState<SavedShotList | null>(null);
  const [videoLink, setVideoLink] = useState("");
  const [reading, setReading] = useState(false);
  const [listing, setListing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const read = () => setList(loadShotLists().find((item) => item.id === listId) ?? null);
    read();
    return shotListsChanged(read);
  }, [listId]);

  function save(patch: Partial<SavedShotList>) {
    const current = loadShotLists().find((item) => item.id === listId);
    if (!current) return;
    upsertShotList({ ...current, ...patch, updatedAt: Date.now() });
  }

  async function storeVideo(blob: Blob) {
    if (blob.size > 16_000_000) {
      setError("That video is too large. Use one under about 16 MB, then choose up to 8.7 seconds.");
      return;
    }
    const blobId = crypto.randomUUID();
    await putBlob(blobId, blob);
    if (list?.videoRefId && list.videoRefId !== blobId) void deleteBlob(list.videoRefId);
    save({ videoRefId: blobId, videoIn: 0, videoOut: null });
    setVideoLink("");
  }

  async function readLink(event: FormEvent) {
    event.preventDefault();
    const raw = videoLink.trim();
    if (!raw) {
      setError("Paste a video link.");
      return;
    }
    setReading(true);
    setError("");
    try {
      const pulled = await pullReferenceVideo({ data: { url: raw } });
      if (!pulled.ok) {
        setError(pulled.error);
        return;
      }
      await storeVideo(dataUrlToBlob(pulled.dataUrl));
    } catch (err) {
      setError(errorWords(err, "Couldn’t read that video link."));
    } finally {
      setReading(false);
    }
  }

  async function fillFromVideo() {
    if (!list?.videoRefId || listing) return;
    setListing(true);
    setError("");
    const result = await readShotsFromVideo({
      blobId: list.videoRefId,
      from: list.videoIn,
      to: list.videoOut,
      dropFrameIds: list.shots.map((shot) => shot.frameId),
    });
    setListing(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    save({
      shots: result.shots,
      videoIn: result.from,
      videoOut: result.to,
      name: list.name === "From video" || list.name === "New shot list" ? list.name : list.name,
    });
  }

  function useInShoot() {
    if (!list) return;
    useClipDraft.getState().open();
    useClipDraft.getState().patch({
      mode: "act",
      name: list.name,
      shots: list.shots,
      length: clipLength(list.shots, 0),
      videoRefId: list.videoRefId,
      videoIn: list.videoIn,
      videoOut: list.videoOut,
      shotListId: list.id,
    });
    void navigate({ to: "/video", search: {} });
  }

  if (!list) {
    return (
      <>
        <BackLink to="/shots" label="Shots" />
        <p className="px-1 text-sm text-muted">That shot list is gone.</p>
      </>
    );
  }

  const showVideo = Boolean(video || list.videoRefId);
  return (
    <div className="mx-auto max-w-2xl">
      <BackLink to="/shots" label="Shots" />
      <div className="mb-4">
        <FieldLabel htmlFor="shot-list-name">Name</FieldLabel>
        <TextField
          id="shot-list-name"
          value={list.name}
          maxLength={60}
          onChange={(event) => save({ name: event.target.value })}
        />
      </div>
      {showVideo ? (
        <div className="mb-5">
          <form className="relative mb-3" onSubmit={(event) => void readLink(event)}>
            <input
              aria-label="Paste video or Instagram link"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="Paste video or Instagram link"
              value={videoLink}
              onChange={(event) => setVideoLink(event.target.value)}
              className="h-12 w-full rounded-md border border-[#b8b8b8] bg-card pl-4 pr-32 text-base placeholder:text-faint"
            />
            {videoLink.trim() || reading ? (
              <button
                type="submit"
                disabled={reading}
                className="absolute right-0.5 top-0.5 h-11 rounded-sm bg-ink px-3 text-sm font-semibold text-card disabled:opacity-60"
              >
                {reading ? "Reading" : "Use video"}
              </button>
            ) : (
              <label className="absolute right-0.5 top-0.5 flex h-11 cursor-pointer items-center rounded-sm px-3 text-sm font-semibold hover:bg-paper-2">
                File
                <input
                  className="sr-only"
                  type="file"
                  accept="video/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file?.type.startsWith("video/")) void storeVideo(file);
                    else if (file) setError("Choose a video.");
                    event.target.value = "";
                  }}
                />
              </label>
            )}
          </form>
          {list.videoRefId ? (
            <>
              <VideoRange
                blobId={list.videoRefId}
                from={list.videoIn}
                to={list.videoOut}
                onChange={(next) => save({ videoIn: next.from, videoOut: next.to })}
              />
              <Button
                full
                className="mt-3"
                variant="secondary"
                disabled={listing}
                onClick={() => void fillFromVideo()}
              >
                {listing ? "Reading the video" : "Create shot list"}
              </Button>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-muted">
              Add a video, mark up to 8.7 seconds, then create the shot list from that part.
            </p>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mb-3 text-sm leading-relaxed text-danger">
          {error}
        </p>
      ) : null}
      <ShotEditor
        bare
        shots={list.shots}
        length={0}
        people={[]}
        hasProduct={false}
        toneOf={() => ""}
        onShots={(update: (shots: Shot[]) => Shot[]) => save({ shots: update(list.shots) })}
      />
      <Button full className="mt-3" disabled={!list.shots.length} onClick={useInShoot}>
        {list.shots.length
          ? `Use in a shoot · ${totalSecs(list.shots)} sec`
          : "Use in a shoot"}
      </Button>
    </div>
  );
}
