import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { NextIcon } from "@/components/take/icons";
import { Label } from "@/components/take/shell";
import { useStudio } from "@/lib/take/store";

const FEW = 3;

/** Shoots kept with Save shoot, newest save first. Nothing until there is one. */
export function SavedShoots({ currentId }: { currentId: string }) {
  const posts = useStudio((state) => state.posts);
  const [all, setAll] = useState(false);
  const saved = posts
    .filter((post) => post.savedAt)
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  if (!saved.length) return null;
  const shown = all ? saved : saved.slice(0, FEW);
  return (
    <section className="min-w-0">
      <Label side={String(saved.length)}>Saved shoots</Label>
      <ul className="overflow-hidden rounded-lg border border-line bg-card">
        {shown.map((post) => {
          const photos = post.frames.filter((frame) => frame.status === "ready" && frame.blobId);
          const count = photos.length || post.references.length;
          const noun = photos.length ? "photo" : "reference";
          const open = post.id === currentId;
          return (
            <li key={post.id} className="border-t border-line first:border-t-0">
              <Link
                to="/posts/$postId"
                params={{ postId: post.id }}
                search={{ step: "shoot" }}
                aria-current={open ? "true" : undefined}
                className="flex min-h-16 items-center gap-3 px-3 py-2 hover:bg-paper-2"
              >
                <BlobImage
                  blobId={photos[0]?.blobId ?? post.references[0]?.blobId}
                  alt=""
                  className="h-12 w-10 shrink-0 rounded-sm object-cover"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold leading-5">
                    {post.title}
                  </span>
                  <span className="block truncate text-[13px] leading-[18px] text-muted">
                    {count} {count === 1 ? noun : `${noun}s`}, saved{" "}
                    {formatDistanceToNow(post.savedAt ?? 0, { addSuffix: true })}
                  </span>
                </span>
                {open ? (
                  <span className="shrink-0 text-xs font-semibold text-ink">Open now</span>
                ) : (
                  <NextIcon size={18} />
                )}
              </Link>
            </li>
          );
        })}
        {saved.length > FEW ? (
          <li className="border-t border-line">
            <button
              type="button"
              data-explore=""
              aria-expanded={all}
              onClick={() => setAll((value) => !value)}
              className="min-h-11 w-full text-sm font-semibold hover:bg-paper-2"
            >
              {all ? "Show fewer" : `Show all ${saved.length}`}
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
