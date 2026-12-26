import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { PageTitle, Panel } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { FieldLabel, TextField } from "@/components/ui/field";
import { useStudio } from "@/lib/take/store";
import { coverBlobId } from "@/lib/take/types";

export const Route = createFileRoute("/")({
  component: DeskPage,
});

function DeskPage() {
  const navigate = useNavigate();
  const ready = useStudio((state) => state.ready);
  const personas = useStudio((state) => state.personas);
  const posts = useStudio((state) => state.posts);
  const createPersona = useStudio((state) => state.createPersona);
  const createPost = useStudio((state) => state.createPost);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"person" | "post" | null>(null);

  async function startPerson(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setBusy("person");
    try {
      const id = await createPersona(trimmed);
      setName("");
      await navigate({ to: "/people/$personaId", params: { personaId: id } });
    } finally {
      setBusy(null);
    }
  }

  async function startPost() {
    setBusy("post");
    try {
      const id = await createPost();
      await navigate({ to: "/posts/$postId", params: { postId: id } });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle
        kicker="Saved on this phone"
        title="Pose a person for a post."
        lede="Read a person’s face and body, then place them in a main reference. Environment, costume, pose, expression, camera angle, framing, and lens stay with that frame unless you override one."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <h2 className="font-display text-2xl tracking-tight">People</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            A persona is a reading of one adult who agreed to be photographed.
          </p>
          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              const field = event.currentTarget.elements.namedItem("new-person");
              const typed = field instanceof HTMLInputElement ? field.value : name;
              void startPerson(typed);
            }}
          >
            <FieldLabel htmlFor="new-person">Name</FieldLabel>
            <div className="flex flex-col gap-2 sm:flex-row">
              <TextField
                id="new-person"
                name="new-person"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="What should we call them?"
                maxLength={40}
                autoComplete="off"
              />
              <Button type="submit" disabled={busy !== null}>
                {busy === "person" ? "Starting" : "New person"}
              </Button>
            </div>
          </form>
          <Roster
            ready={ready}
            empty="No one saved yet."
            items={personas.slice(0, 4).map((persona) => ({
              id: persona.id,
              href: "/people/$personaId" as const,
              params: { personaId: persona.id },
              title: persona.name,
              meta: persona.analysis?.refused
                ? "Not available"
                : persona.analysis
                  ? persona.analysis.presentation
                  : "Not read yet",
              when: persona.updatedAt,
              blobId: coverBlobId(persona),
            }))}
          />
          {personas.length > 0 ? (
            <Link to="/people" className="mt-3 inline-flex min-h-11 items-center text-sm text-ink">
              All people
            </Link>
          ) : null}
        </Panel>
        <Panel>
          <h2 className="font-display text-2xl tracking-tight">Posts</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Pull frames from a post link, choose a persona, and keep the takes you want.
          </p>
          <Button className="mt-4" onClick={() => void startPost()} disabled={busy !== null}>
            {busy === "post" ? "Starting" : "New post"}
          </Button>
          <Roster
            ready={ready}
            empty="No posts yet."
            items={posts.slice(0, 4).map((post) => {
              const readyFrames = post.frames.filter((frame) => frame.status === "ready").length;
              const thumb =
                post.frames.find((frame) => frame.status === "ready" && frame.blobId)?.blobId ??
                post.references[0]?.blobId;
              return {
                id: post.id,
                href: "/posts/$postId" as const,
                params: { postId: post.id },
                title: post.title,
                meta: readyFrames ? `${readyFrames} ready` : `${post.references.length} references`,
                when: post.updatedAt,
                blobId: thumb ?? null,
              };
            })}
          />
          {posts.length > 0 ? (
            <Link to="/posts" className="mt-3 inline-flex min-h-11 items-center text-sm text-ink">
              All posts
            </Link>
          ) : null}
        </Panel>
      </div>
    </>
  );
}

function Roster({
  ready,
  empty,
  items,
}: {
  ready: boolean;
  empty: string;
  items: {
    id: string;
    href: "/people/$personaId" | "/posts/$postId";
    params: { personaId: string } | { postId: string };
    title: string;
    meta: string;
    when: number;
    blobId: string | null;
  }[];
}) {
  if (!ready) return <p className="mt-4 text-sm text-muted">Opening your desk…</p>;
  if (!items.length) return <p className="mt-4 text-sm text-muted">{empty}</p>;
  return (
    <ul className="mt-4 divide-y divide-line border-t border-line">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            to={item.href}
            params={item.params}
            className="flex min-h-16 items-center gap-3 py-2"
          >
            <BlobImage blobId={item.blobId} alt="" className="size-12 shrink-0 rounded-sm" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{item.title}</span>
              <span className="block truncate text-xs text-muted">
                {item.meta} · {formatDistanceToNow(item.when, { addSuffix: true })}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
