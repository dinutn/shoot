import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { PageTitle } from "@/components/take/shell";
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
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const id = await createPost();
      await navigate({ to: "/posts/$postId", params: { postId: id } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        kicker="Posts"
        title="Instagram posts"
        lede="Posts stay on this phone. Open one to keep editing frames, switches, and the caption."
      />
      <Button onClick={() => void start()} disabled={busy}>
        {busy ? "Starting" : "New post"}
      </Button>
      {!ready ? <p className="mt-6 text-sm text-muted">Opening your desk…</p> : null}
      {ready && posts.length === 0 ? (
        <p className="mt-6 max-w-md text-sm leading-relaxed text-muted">
          No posts yet. A new post can start from an Instagram link or from pictures you upload.
        </p>
      ) : null}
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {posts.map((post) => {
          const readyFrames = post.frames.filter((frame) => frame.status === "ready").length;
          const thumb =
            post.frames.find((frame) => frame.status === "ready" && frame.blobId)?.blobId ??
            post.references[0]?.blobId ??
            null;
          return (
            <li key={post.id}>
              <Link
                to="/posts/$postId"
                params={{ postId: post.id }}
                className="flex min-h-20 items-center gap-3 rounded-lg border border-line bg-card p-3"
              >
                <BlobImage blobId={thumb} alt="" className="size-14 shrink-0 rounded-md" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{post.title}</span>
                  <span className="block truncate text-sm text-muted">
                    {readyFrames ? `${readyFrames} ready` : `${post.references.length} references`}
                    {post.savedAt ? " · Saved" : ""}
                    {" · "}
                    {formatDistanceToNow(post.updatedAt, { addSuffix: true })}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
