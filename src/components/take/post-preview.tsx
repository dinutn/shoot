import { useEffect, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { BackIcon, NextIcon } from "@/components/take/icons";
import { getBlob } from "@/lib/take/db";

export type PreviewItem = { id: string; blobId: string; video?: boolean };

/** How the post will look in Instagram. */
export function PostPreview({
  items,
  caption,
  mentions = [],
}: {
  items: PreviewItem[];
  caption: string;
  mentions?: string[];
}) {
  const [at, setAt] = useState(0);
  const index = Math.min(at, items.length - 1);
  const item = items[index];
  if (!item) return null;
  const arrow = "absolute top-1/2 -mt-[22px] flex size-11 items-center justify-center";
  const face = "flex size-8 items-center justify-center rounded-full bg-card text-ink";
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-card">
      <div className="flex h-14 items-center gap-2.5 px-3.5">
        <span aria-hidden="true" className="size-8 rounded-full bg-line" />
        <span className="text-sm font-semibold">Your handle</span>
        {item.video ? <span className="ml-auto text-xs text-muted">Reel</span> : null}
      </div>
      <div className="relative bg-ink">
        {item.video ? (
          <VideoView blobId={item.blobId} className="mx-auto max-h-[70vh] w-full" />
        ) : (
          <BlobImage
            key={item.blobId}
            blobId={item.blobId}
            alt={`Photo ${index + 1} of the post`}
            className="mx-auto max-h-[70vh] min-h-40 w-full object-contain"
          />
        )}
        {items.length > 1 ? (
          <span className="absolute right-3 top-3 rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-card">
            {index + 1}/{items.length}
          </span>
        ) : null}
        {index > 0 ? (
          <button
            type="button"
            data-explore=""
            aria-label="Previous photo"
            className={`${arrow} left-1`}
            onClick={() => setAt(index - 1)}
          >
            <span className={face}>
              <BackIcon size={18} />
            </span>
          </button>
        ) : null}
        {index < items.length - 1 ? (
          <button
            type="button"
            data-explore=""
            aria-label="Next photo"
            className={`${arrow} right-1`}
            onClick={() => setAt(index + 1)}
          >
            <span className={face}>
              <NextIcon size={18} />
            </span>
          </button>
        ) : null}
      </div>
      <p className="whitespace-pre-wrap px-3.5 py-3 text-sm leading-5 [overflow-wrap:anywhere]">
        <b className="font-semibold">Your handle</b>{" "}
        <span className={caption.trim() ? "" : "text-muted"}>
          {caption.trim() || "Your caption will show here."}
        </span>
        {mentions.length ? (
          <span className="mt-1.5 block font-semibold">
            {mentions.map((name) => `@${name}`).join(" ")}
          </span>
        ) : null}
      </p>
    </div>
  );
}

export function VideoView({ blobId, className }: { blobId: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let cancel = false;
    let made = "";
    void getBlob(blobId).then((blob) => {
      if (cancel || !blob) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => {
      cancel = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [blobId]);
  if (!url) return <div className={className} />;
  return <video src={url} controls playsInline className={className} data-explore="" />;
}
