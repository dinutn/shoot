import { useEffect, useState } from "react";
import { getBlob } from "@/lib/take/db";
import { onResume } from "@/lib/take/resume";
import { cn } from "@/lib/utils";

const urls = new Map<string, string>();

export function BlobImage({
  blobId,
  alt,
  className,
}: {
  blobId: string | null | undefined;
  alt: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(blobId ? (urls.get(blobId) ?? null) : null);
  const [bust, setBust] = useState(0);

  useEffect(() => {
    if (!blobId) {
      setUrl(null);
      return;
    }
    let cancel = false;
    const load = (fresh: boolean) => {
      if (!fresh) {
        const cached = urls.get(blobId);
        if (cached) {
          setUrl(cached);
          return;
        }
      }
      void getBlob(blobId)
        .then((blob) => {
          if (cancel || !blob) return;
          const previous = urls.get(blobId);
          const next = URL.createObjectURL(blob);
          urls.set(blobId, next);
          if (previous && previous !== next) URL.revokeObjectURL(previous);
          setUrl(next);
        })
        .catch(() => {
          if (!cancel) setUrl(null);
        });
    };
    load(bust > 0);
    const stop = onResume(() => load(true));
    return () => {
      cancel = true;
      stop();
    };
  }, [blobId, bust]);

  if (!url) {
    return <div className={cn("bg-paper-2", className)} aria-hidden />;
  }

  return (
    <img
      src={url}
      alt={alt}
      className={cn("bg-paper-2 object-cover", className)}
      onError={() => {
        if (blobId) urls.delete(blobId);
        setBust((value) => value + 1);
      }}
    />
  );
}

export function releaseBlobUrl(blobId: string) {
  const url = urls.get(blobId);
  if (!url) return;
  URL.revokeObjectURL(url);
  urls.delete(blobId);
}
