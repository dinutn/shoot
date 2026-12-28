import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState, type ReactNode } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { ArrowIcon } from "@/components/take/icons";
import { Label } from "@/components/take/shell";
import { useStudio } from "@/lib/take/store";
import type { Post } from "@/lib/take/types";

export const Route = createFileRoute("/")({
  component: DeskPage,
});

function shootLine(post: Post): string {
  const ready = post.frames.filter((frame) => frame.status === "ready").length;
  if (ready) return `${ready} ${ready === 1 ? "photo" : "photos"} ready to review.`;
  const references = post.references.length;
  if (references)
    return `${references} ${references === 1 ? "reference" : "references"} added, not shot yet.`;
  return "Not started yet.";
}

function DeskPage() {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const personas = useStudio((state) => state.personas);
  const posts = useStudio((state) => state.posts);
  const createPost = useStudio((state) => state.createPost);
  const [busy, setBusy] = useState(false);

  async function startShoot() {
    setBusy(true);
    try {
      const id = await createPost();
      await navigate({ to: "/posts/$postId", params: { postId: id }, search: { step: "shoot" } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2 lg:items-start lg:gap-8">
      <header className="px-1 lg:col-span-2">
        <h1 className="text-[22px] font-bold leading-7 tracking-tight md:text-[34px] md:leading-10">
          Make something worth sharing.
        </h1>
        <p className="mt-1 text-[13px] leading-[18px] text-muted">
          Your creative workspace, from first idea to final post.
        </p>
      </header>

      <div className="grid gap-5">
        <section className="rounded-lg bg-ink p-4 text-card md:p-6">
          <p className="text-xs font-semibold uppercase leading-4 text-[#c4c4c4]">
            Your next shoot
          </p>
          <h2 className="mt-3 text-[26px] font-bold leading-8 tracking-tight">
            Create a visual story.
          </h2>
          <p className="mt-2 text-[13px] leading-[18px] text-[#c4c4c4]">
            Build a model, set your direction and make the frame.
          </p>
          <button
            type="button"
            disabled={busy || !ready}
            onClick={() => void startShoot()}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md bg-card px-4 text-[15px] font-semibold text-ink hover:bg-paper-2 focus-visible:outline-card"
          >
            {busy ? "Starting" : posts.length ? "Start a shoot" : "Start your first shoot"}
            <ArrowIcon />
          </button>
        </section>

        <section>
          <Label>Workspace</Label>
          <div className="grid grid-cols-2 gap-3">
            <Card to="/people" title="Models" body="Reusable people and identity profiles.">
              {personas.length
                ? `${personas.length} ${personas.length === 1 ? "profile" : "profiles"}`
                : "Add a model"}
            </Card>
            <Card to="/posts" title="Your shoots" body="Continue where you left off.">
              {posts.length ? `${posts.length} saved` : "None yet"}
            </Card>
          </div>
        </section>
      </div>
      <section>
        <Label>Recent activity</Label>
        {!ready ? <p className="px-1 text-sm text-muted">Opening your desk…</p> : null}
        {ready && !posts.length ? (
          <div className="rounded-lg border border-dashed border-[#b8b8b8] px-5 py-8 text-center">
            <p className="text-base font-semibold">Nothing here yet</p>
            <p className="mt-1 text-[13px] leading-[18px] text-muted">
              Your photos and drafts appear here after your first shoot.
            </p>
          </div>
        ) : null}
        <ul className="grid gap-2">
          {posts.slice(0, 4).map((post) => {
            const shot = post.frames.find(
              (frame) => frame.status === "ready" && frame.blobId,
            )?.blobId;
            return (
              <li key={post.id}>
                <Link
                  to="/posts/$postId"
                  params={{ postId: post.id }}
                  search={{ step: post.frames.length ? "edit" : "shoot" }}
                  className="flex items-center gap-3 rounded-lg border border-line bg-card p-3.5 hover:bg-paper-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold leading-5">
                      {post.title}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-[18px] text-muted">
                      {shootLine(post)}
                    </span>
                    <span className="mt-1.5 block text-xs font-semibold uppercase leading-4 text-muted">
                      Updated {formatDistanceToNow(post.updatedAt, { addSuffix: true })}
                    </span>
                  </span>
                  <BlobImage
                    blobId={shot ?? post.references[0]?.blobId}
                    alt=""
                    className="h-[72px] w-14 shrink-0 rounded-md"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Card({
  to,
  title,
  body,
  children,
}: {
  to: "/people" | "/posts";
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className="block rounded-lg border border-line bg-card p-3.5 hover:bg-paper-2">
      <span className="block text-base font-semibold leading-5">{title}</span>
      <span className="mt-0.5 block text-[13px] leading-[18px] text-muted">{body}</span>
      <span className="mt-1.5 block text-xs font-semibold uppercase leading-4 text-muted">
        {children}
      </span>
    </Link>
  );
}
