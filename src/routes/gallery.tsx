import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { deleteBlob, getBlob } from "@/lib/take/db";
import { editClip } from "@/lib/take/functions";
import { loadClips, saveClips, type Clip } from "@/lib/take/clips";
import { blobToDataUrl, downloadBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import { nextVersion } from "@/lib/take/types";

export const Route = createFileRoute("/gallery")({
  component: GalleryPage,
});

type Picture = {
  id: string;
  postId: string;
  blobId: string;
  title: string;
};

function GalleryPage() {
  const posts = useStudio((state) => state.posts);
  const removeFrame = useStudio((state) => state.removeFrame);
  const [tab, setTab] = useState<"picture" | "video">("picture");
  const [clips, setClips] = useState<Clip[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const sync = () => setClips(loadClips());
    sync();
    window.addEventListener("shoot-clips", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("shoot-clips", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const pictures: Picture[] = posts.flatMap((post) =>
    post.frames
      .filter((frame) => frame.status === "ready" && frame.blobId)
      .map((frame) => ({ id: frame.id, postId: post.id, blobId: frame.blobId as string, title: post.title })),
  );
  const videos = clips.filter((clip) => clip.status === "ready" && clip.blobId);
  const items = tab === "picture" ? pictures : videos;

  function switchTab(next: "picture" | "video") {
    setTab(next);
    setSelecting(false);
    setSelected([]);
    setOpen(null);
    setError("");
    setNotice("");
  }

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function removeSelected() {
    setError("");
    const ids = new Set(selected);
    if (tab === "picture") {
      for (const item of pictures.filter((picture) => ids.has(picture.id))) {
        await removeFrame(item.postId, item.id);
      }
    } else {
      for (const clip of videos) {
        if (ids.has(clip.id) && clip.blobId) await deleteBlob(clip.blobId);
      }
      saveClips(loadClips().filter((clip) => !ids.has(clip.id)));
      setClips(loadClips());
    }
    setSelected([]);
    setSelecting(false);
  }

  async function filesFor(ids: string[]) {
    const chosen = items.filter((item) => ids.includes(item.id));
    const files: File[] = [];
    for (const item of chosen) {
      const blobId = "blobId" in item ? item.blobId : null;
      if (!blobId) continue;
      const blob = await getBlob(blobId);
      if (!blob) continue;
      const title = "title" in item ? item.title : item.name;
      const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "shoot";
      const ext = tab === "picture" ? "jpg" : "mp4";
      files.push(new File([blob], `shoot-${safe}.${ext}`, { type: blob.type || (tab === "picture" ? "image/jpeg" : "video/mp4") }));
    }
    return files;
  }

  async function shareSelected() {
    setError("");
    setNotice("");
    const files = await filesFor(selected);
    if (!files.length) {
      setError("Those files aren’t on this phone.");
      return;
    }
    try {
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files, title: "Shoot" });
        setNotice("Instagram can take this from the share sheet. Shoot can’t publish into the account by itself.");
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Couldn’t hand the selection to Instagram.");
      return;
    }
    setError("This phone can’t hand the selection to Instagram. Download it and add it there.");
  }

  async function downloadSelected() {
    const files = await filesFor(selected);
    if (!files.length) {
      setError("Those files aren’t on this phone.");
      return;
    }
    files.forEach((file) => downloadBlob(file, file.name));
    setError("");
  }

  async function reviseOpen() {
    if (tab !== "video" || open === null) return;
    const clip = videos[open];
    const note = editNote.trim();
    if (!clip?.blobId || !note) {
      setError("Write what to change.");
      return;
    }
    setEditing(true);
    setError("");
    setNotice("");
    try {
      const blob = await getBlob(clip.blobId);
      if (!blob) {
        setError("That clip isn’t on this phone.");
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
        version: nextVersion(loadClips().filter((item) => (item.stackId || item.id) === (clip.stackId || clip.id))),
      };
      saveClips([next, ...loadClips()].slice(0, 24));
      setClips(loadClips());
      setEditNote("");
      setOpen(null);
      setNotice("The edit is rendering. Open Video to watch it.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The edit didn’t start.");
    } finally {
      setEditing(false);
    }
  }

  return (
    <>
      <PageTitle kicker="Gallery" title="On this phone" lede="Pictures and clips from your shoots. Open one, or select several." />
      <div className="mb-4 flex gap-2">
        <Button variant={tab === "picture" ? "primary" : "secondary"} onClick={() => switchTab("picture")}>
          Picture
        </Button>
        <Button variant={tab === "video" ? "primary" : "secondary"} onClick={() => switchTab("video")}>
          Video
        </Button>
        <Button
          variant={selecting ? "primary" : "secondary"}
          onClick={() => {
            setSelecting((value) => !value);
            setSelected([]);
          }}
        >
          {selecting ? "Done" : "Select"}
        </Button>
      </div>
      {selecting && selected.length > 0 ? (
        <div className="mb-4 flex flex-wrap gap-2">
          <Button onClick={() => void shareSelected()}>Post to Instagram</Button>
          <Button variant="secondary" onClick={() => void downloadSelected()}>
            Download
          </Button>
          <Button variant="ghost" onClick={() => void removeSelected()}>
            Delete {selected.length}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {notice ? <p className="mb-3 text-sm text-muted">{notice}</p> : null}
      {items.length === 0 ? <p className="text-sm text-muted">Nothing here yet.</p> : null}
      <ul className="grid grid-cols-3 gap-1">
        {items.map((item, index) => {
          const on = selected.includes(item.id);
          const thumb = "thumbId" in item && item.thumbId ? item.thumbId : item.blobId;
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={selecting ? on : undefined}
                className={`relative block w-full overflow-hidden rounded-md ${on ? "ring-2 ring-ink" : ""}`}
                onClick={() => (selecting ? toggle(item.id) : setOpen(index))}
              >
                {thumb ? (
                  <BlobImage blobId={thumb} alt="" className="aspect-[3/4] w-full object-cover" />
                ) : (
                  <span className="block aspect-[3/4] bg-ink" />
                )}
                {selecting ? (
                  <span className={`absolute right-1 top-1 size-5 rounded-full border ${on ? "border-ink bg-ink" : "border-paper bg-paper/80"}`} />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {open !== null && items[open] ? (
        <Viewer
          title={"title" in items[open] ? items[open].title : items[open].name}
          blobId={items[open].blobId ?? ""}
          kind={tab}
          index={open}
          count={items.length}
          onClose={() => setOpen(null)}
          onIndex={setOpen}
          editNote={tab === "video" ? editNote : undefined}
          editing={editing}
          onEditNote={setEditNote}
          onEdit={() => void reviseOpen()}
        />
      ) : null}
    </>
  );
}

function Viewer({
  title,
  blobId,
  kind,
  index,
  count,
  onClose,
  onIndex,
  editNote,
  editing,
  onEditNote,
  onEdit,
}: {
  title: string;
  blobId: string;
  kind: "picture" | "video";
  index: number;
  count: number;
  onClose: () => void;
  onIndex: (index: number) => void;
  editNote?: string;
  editing?: boolean;
  onEditNote?: (value: string) => void;
  onEdit?: () => void;
}) {
  const startX = useRef(0);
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

  function step(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= count) return;
    onIndex(next);
  }

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-ink text-paper"
      onTouchStart={(event) => {
        startX.current = event.changedTouches[0]?.clientX ?? 0;
      }}
      onTouchEnd={(event) => {
        const dx = (event.changedTouches[0]?.clientX ?? 0) - startX.current;
        if (dx > 48) step(-1);
        if (dx < -48) step(1);
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="truncate text-sm">{title}</p>
        <div className="flex gap-2">
          <Button variant="secondary" className="px-2" disabled={index === 0} onClick={() => step(-1)}>
            Previous
          </Button>
          <Button variant="secondary" className="px-2" disabled={index === count - 1} onClick={() => step(1)}>
            Next
          </Button>
          <Button variant="secondary" className="px-2" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-2 pb-8">
        {!url ? <p className="text-sm">Opening…</p> : null}
        {url && kind === "picture" ? <img src={url} alt="" className="max-h-full max-w-full object-contain" /> : null}
        {url && kind === "video" ? <video src={url} controls playsInline className="max-h-full max-w-full" /> : null}
      </div>
      {kind === "video" && onEdit ? (
        <form
          className="flex items-end gap-2 border-t border-white/20 px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            onEdit();
          }}
        >
          <label className="min-w-0 flex-1 text-sm">
            <span className="mb-1 block text-paper/80">Edit</span>
            <textarea
              value={editNote ?? ""}
              maxLength={400}
              rows={2}
              placeholder="Slow the turn. Keep the same person."
              className="w-full rounded-md bg-paper px-3 py-2 text-ink"
              onChange={(event) => onEditNote?.(event.target.value)}
            />
          </label>
          <button type="submit" disabled={editing} className="min-h-11 rounded-md bg-paper px-3 text-sm font-medium text-ink">
            {editing ? "Starting" : "Edit"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
