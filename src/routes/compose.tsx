import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { fullCaption, Mentions } from "@/components/take/mentions";
import { EmptyBox } from "@/components/take/parts";
import { PostPreview } from "@/components/take/post-preview";
import { BackButton, Label, PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/field";
import { useClips } from "@/lib/take/clip-watch";
import { getBlob } from "@/lib/take/db";
import { draftCaption } from "@/lib/take/functions";
import { downloadBlob } from "@/lib/take/images";
import { photoItems, readDraft, videoItems, writeDraft, type Item } from "@/lib/take/library";
import { useStudio } from "@/lib/take/store";
import { errorWords } from "@/lib/take/usage";

/** Post, for pictures chosen in the Gallery or for one clip. */
export const Route = createFileRoute("/compose")({
  validateSearch: (search: Record<string, unknown>): { photos?: string; clip?: string } => ({
    ...(typeof search.photos === "string" ? { photos: search.photos } : {}),
    ...(typeof search.clip === "string" ? { clip: search.clip } : {}),
  }),
  component: ComposePage,
});

function ComposePage() {
  const { photos, clip } = Route.useSearch();
  const ready = useStudio((state) => state.ready);
  if (!ready) return <p className="text-sm text-muted">Opening your post…</p>;
  const key = clip ? `clip:${clip}` : `photos:${photos ?? ""}`;
  return <Compose key={key} draftKey={key} photos={photos} clip={clip} />;
}

function Compose({ draftKey, photos, clip }: { draftKey: string; photos?: string; clip?: string }) {
  const navigate = useNavigate();
  const posts = useStudio((state) => state.posts);
  const personas = useStudio((state) => state.personas);
  const clips = useClips();
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const known = clip ? videoItems(clips) : photoItems(posts, personas);
  const items = (clip ? [clip] : (photos ?? "").split(","))
    .map((id) => known.find((item) => item.id === id))
    .filter((item): item is Item => Boolean(item))
    .slice(0, clip ? 1 : 10);
  const what = clip ? "video" : items.length === 1 ? "photo" : `${items.length} photos`;

  function change(patch: Partial<typeof draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    writeDraft(draftKey, next);
  }

  async function files(): Promise<File[]> {
    const out: File[] = [];
    for (const [index, item] of items.entries()) {
      const blob = await getBlob(item.blobId);
      if (!blob) continue;
      const safe = item.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const video = item.kind === "video";
      out.push(
        new File([blob], `studio-${safe || "post"}-${index + 1}.${video ? "mp4" : "jpg"}`, {
          type: blob.type || (video ? "video/mp4" : "image/jpeg"),
        }),
      );
    }
    return out;
  }

  async function share() {
    setError("");
    setNotice("");
    const chosen = await files();
    if (!chosen.length) {
      setError("Those files aren’t on this device.");
      return;
    }
    const text = fullCaption(draft.caption, draft.tags);
    if (text) await navigator.clipboard.writeText(text).catch(() => undefined);
    try {
      if (navigator.canShare?.({ files: chosen })) {
        await navigator.share({ files: chosen, title: items[0]?.title || "STUDIO" });
        setNotice(
          text ? "The caption is copied. Paste it in Instagram." : "Finish the post in Instagram.",
        );
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(errorWords(err, "Couldn’t share this post."));
      return;
    }
    setError(
      `This device can’t share straight to Instagram. Download the ${what} and add it there.`,
    );
  }

  async function download() {
    setError("");
    const chosen = await files();
    if (!chosen.length) setError("Those files aren’t on this device.");
    for (const file of chosen) {
      downloadBlob(file, file.name);
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    }
  }

  async function write() {
    setBusy(true);
    setError("");
    try {
      const person = personas.find((item) => items[0]?.people.includes(item.name));
      const result = await draftCaption({
        data: {
          name: items[0]?.people.join(" and ") ?? "",
          brief: person?.analysis?.brief ?? "",
          source: items.flatMap((item) => item.tags).join(", "),
        },
      });
      if (result.ok) change({ caption: result.caption });
      else setError(result.error);
    } catch (err) {
      setError(errorWords(err, "Couldn’t write a caption."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <BackButton
        label={clip ? "Edit" : "Gallery"}
        onClick={() =>
          clip
            ? void navigate({ to: "/clips", search: { clip: items[0]?.groupId } })
            : void navigate({ to: "/gallery" })
        }
      />
      <PageTitle title="Ready to share." lede="Check how your post will look, then share it." />
      {error ? (
        <p role="alert" className="mb-4 text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : notice ? (
        <p role="status" className="mb-4 text-sm leading-5 text-ink-soft">
          {notice}
        </p>
      ) : null}
      {!items.length ? (
        <EmptyBox title="Nothing picked yet" body="Choose photos or a video in your Gallery.">
          <Button
            variant="secondary"
            data-explore=""
            onClick={() => void navigate({ to: "/gallery" })}
          >
            Go to Gallery
          </Button>
        </EmptyBox>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8">
          <section className="mx-auto w-full min-w-0 max-w-md">
            <Label side={clip ? "Reel" : what}>Preview</Label>
            <PostPreview
              items={items.map((item) => ({
                id: item.id,
                blobId: item.blobId,
                video: item.kind === "video",
              }))}
              caption={draft.caption}
              mentions={draft.tags}
            />
          </section>
          <div className="grid min-w-0 gap-5">
            <section>
              <Label id="caption-label">Caption</Label>
              <TextArea
                aria-labelledby="caption-label"
                value={draft.caption}
                maxLength={2200}
                placeholder="Write a caption for your post. Add hashtags or mention accounts."
                onChange={(event) => change({ caption: event.target.value })}
              />
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <Button variant="secondary" disabled={busy} onClick={() => void write()}>
                  {busy ? "Writing" : "Write it for me"}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    const text = fullCaption(draft.caption, draft.tags);
                    if (!text) return setError("Write a caption first.");
                    navigator.clipboard.writeText(text).then(
                      () => setNotice("Caption copied."),
                      () => setError("Couldn’t copy. Select the caption and copy it yourself."),
                    );
                  }}
                >
                  Copy caption
                </Button>
              </div>
            </section>
            <Mentions value={draft.tags} onChange={(tags) => change({ tags })} />
            <section>
              <Button full onClick={() => void share()}>
                Share to Instagram
              </Button>
              <p className="mt-2 px-1 text-[13px] leading-[18px] text-muted">
                This opens your device’s share sheet and copies the caption. You finish the post in
                Instagram.
              </p>
            </section>
            <section>
              <Label>Or keep a copy</Label>
              <Button full variant="secondary" onClick={() => void download()}>
                Download {what}
              </Button>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
