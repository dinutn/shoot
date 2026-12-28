import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { TrashIcon } from "@/components/take/icons";
import { ConfirmBox } from "@/components/take/parts";
import { ImportSheet } from "@/components/take/transfer";
import { BackLink, PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { useStudio } from "@/lib/take/store";

export const Route = createFileRoute("/posts/")({
  component: PostsPage,
});

function PostsPage() {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const posts = useStudio((state) => state.posts);
  const createPost = useStudio((state) => state.createPost);
  const patchPost = useStudio((state) => state.patchPost);
  const removePost = useStudio((state) => state.removePost);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    try {
      const id = await createPost();
      await navigate({ to: "/posts/$postId", params: { postId: id }, search: { step: "shoot" } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <BackLink to="/" label="Desk" />
      <PageTitle
        title="Your shoots."
        lede="Open one to carry on. Everything stays on this device."
      />
      <div className="flex gap-2.5">
        <Button onClick={() => void start()} disabled={busy}>
          {busy ? "Starting" : "New shoot"}
        </Button>
        <Button variant="secondary" onClick={() => setImporting(true)}>
          Import
        </Button>
      </div>
      {importing ? <ImportSheet onClose={() => setImporting(false)} /> : null}
      {!ready ? <p className="mt-6 text-sm text-muted">Opening your desk…</p> : null}
      {ready && posts.length === 0 ? (
        <p className="mt-6 max-w-md text-sm leading-relaxed text-muted">
          No shoots yet. A shoot starts from an Instagram link or from pictures you upload.
        </p>
      ) : null}
      <ul className="mt-6 grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        {posts.map((post) => {
          const readyFrames = post.frames.filter((frame) => frame.status === "ready").length;
          const thumb =
            post.frames.find((frame) => frame.status === "ready" && frame.blobId)?.blobId ??
            post.references[0]?.blobId ??
            null;
          return (
            <li
              key={post.id}
              className="flex min-w-0 items-stretch rounded-lg border border-line bg-card"
            >
              <Link
                to="/posts/$postId"
                params={{ postId: post.id }}
                search={{ step: post.frames.length ? "edit" : "shoot" }}
                className="flex min-h-20 min-w-0 flex-1 items-center gap-3 rounded-lg p-3 hover:bg-paper-2"
              >
                <BlobImage blobId={thumb} alt="" className="h-[72px] w-14 shrink-0 rounded-md" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{post.title}</span>
                  <span className="block truncate text-sm text-muted">
                    {readyFrames
                      ? `${readyFrames} ${readyFrames === 1 ? "photo" : "photos"}`
                      : `${post.references.length} references`}
                    {post.savedAt ? " · Saved" : ""}
                    {" · "}
                    {formatDistanceToNow(post.updatedAt, { addSuffix: true })}
                  </span>
                </span>
              </Link>
              <div className="flex shrink-0 flex-col justify-center pr-1.5">
                {post.savedAt ? null : (
                  <Button
                    variant="ghost"
                    className="min-h-11 px-2 text-sm"
                    onClick={() => void patchPost(post.id, { savedAt: Date.now() })}
                  >
                    Save
                  </Button>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${post.title}`}
                  className="flex size-11 items-center justify-center self-center rounded-md text-danger hover:bg-paper-2"
                  onClick={() => setDeleting(post.id)}
                >
                  <TrashIcon size={20} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {deleting ? (
        <ConfirmBox
          title="Delete this shoot?"
          body="This removes its references, its photos and its caption from this device. The photos also leave your Gallery. You can’t undo this."
          onKeep={() => setDeleting(null)}
          onConfirm={() => {
            const id = deleting;
            setDeleting(null);
            void removePost(id);
          }}
        />
      ) : null}
    </>
  );
}
