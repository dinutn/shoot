import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Label } from "@/components/take/shell";
import { useClips } from "@/lib/take/clip-watch";
import { useStudio } from "@/lib/take/store";

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

/** A bar that creeps forward while a shoot or a clip is still being made. */
export function RunBar({
  label,
  startedAt,
  frozenMs = 0,
  paused = false,
  span = 18_000,
}: {
  label: string;
  startedAt?: number;
  frozenMs?: number;
  paused?: boolean;
  span?: number;
}) {
  const now = useNow(!paused);
  const elapsed = frozenMs + (paused || !startedAt ? 0 : Math.max(0, now - startedAt));
  const steady = Math.min(1, elapsed / span);
  const creep = elapsed > span ? 1 - Math.exp(-(elapsed - span) / (span * 1.3)) : 0;
  const value = Math.min(96, Math.round(4 + steady * 82 + creep * 10));
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-[13px] leading-[18px] text-muted">
        <span className="min-w-0 truncate">{label}</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-ink" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

/**
 * Every shoot and clip still being made, other than the one already on screen.
 * A second shoot keeps its own bar after you leave it.
 */
export function LiveWork({
  exceptPost,
  exceptClip,
  showClips = true,
}: {
  exceptPost?: string;
  exceptClip?: string;
  showClips?: boolean;
}) {
  const posts = useStudio((state) => state.posts);
  const clips = useClips();
  const navigate = useNavigate();
  const photos = posts.flatMap((post) =>
    post.id === exceptPost
      ? []
      : post.frames
          .filter((frame) => frame.status === "taking")
          .map((frame, index, all) => ({
            id: frame.id,
            postId: post.id,
            title: post.title.trim() || "Shoot",
            startedAt: frame.startedAt ?? frame.createdAt,
            label:
              all.length > 1
                ? `${post.title.trim() || "Shoot"} · Photo ${index + 1} of ${all.length}`
                : `${post.title.trim() || "Shoot"} · Shooting`,
          })),
  );
  const making = showClips
    ? clips.filter(
        (clip) =>
          clip.id !== exceptClip && (clip.status === "making" || clip.status === "paused"),
      )
    : [];
  if (!photos.length && !making.length) return null;
  return (
    <section>
      <Label>Running</Label>
      <ul className="grid gap-2.5">
        {photos.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="w-full rounded-lg border border-line bg-card px-3 py-3 text-left"
              onClick={() =>
                void navigate({
                  to: "/posts/$postId",
                  params: { postId: item.postId },
                  search: { step: "edit" },
                })
              }
            >
              <RunBar label={item.label} startedAt={item.startedAt} />
            </button>
          </li>
        ))}
        {making.map((clip) => (
          <li key={clip.id}>
            <button
              type="button"
              className="w-full rounded-lg border border-line bg-card px-3 py-3 text-left"
              onClick={() =>
                void navigate({ to: "/clips", search: { clip: clip.stackId || clip.id } })
              }
            >
              <RunBar
                label={`${clip.name} · ${clip.status === "paused" ? "Paused" : "Making"}`}
                startedAt={clip.startedAt}
                frozenMs={clip.frozenMs}
                paused={clip.status === "paused"}
                span={70_000}
              />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
