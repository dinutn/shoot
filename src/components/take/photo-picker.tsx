import { useEffect, useState } from "react";
import { TickIcon } from "@/components/take/icons";
import { Button } from "@/components/ui/button";

export type LinkPhoto = { key: string; blob: Blob };

function Preview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? (
    <img src={url} alt="" className="aspect-[4/5] w-full rounded-md object-cover" />
  ) : (
    <span className="block aspect-[4/5] w-full rounded-md bg-paper-2" />
  );
}

/** The photos behind one link, inside a sheet. Tick the ones to add. */
export function PhotoPicker({
  photos,
  coming = 0,
  added = [],
  room,
  onAdd,
}: {
  photos: LinkPhoto[];
  /** How many are still on their way. */
  coming?: number;
  /** Keys already in the shoot. */
  added?: string[];
  room: number;
  onAdd: (photos: LinkPhoto[]) => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const free = photos.filter((photo) => !added.includes(photo.key));
  const chosen = free.filter((photo) => picked.includes(photo.key));
  const full = chosen.length >= room;
  const all = free.length > 0 && chosen.length === Math.min(room, free.length);
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-3 px-1">
        <p role="status" className="text-sm font-semibold">
          {coming ? `Loading ${coming} more` : `${photos.length} photos on this link`}
        </p>
        {free.length > 1 ? (
          <Button
            variant="ghost"
            className="px-1"
            onClick={() => setPicked(all ? [] : free.slice(0, room).map((photo) => photo.key))}
          >
            {all ? "Clear" : "Select all"}
          </Button>
        ) : null}
      </div>
      <ul className="mt-1 grid grid-cols-3 gap-2">
        {photos.map((photo, index) => {
          const done = added.includes(photo.key);
          const on = picked.includes(photo.key) && !done;
          return (
            <li key={photo.key}>
              <button
                type="button"
                aria-label={`Photo ${index + 1}${done ? ", added" : ""}`}
                aria-pressed={on || done}
                disabled={done || (full && !on)}
                onClick={() =>
                  setPicked(on ? picked.filter((key) => key !== photo.key) : [...picked, photo.key])
                }
                className={`relative block w-full rounded-md ${on ? "ring-[2.5px] ring-ink" : ""} ${done || (full && !on) ? "opacity-50" : ""}`}
              >
                <Preview blob={photo.blob} />
                {done ? (
                  <span className="absolute bottom-1.5 left-1.5 rounded-md bg-card px-1.5 text-xs font-semibold leading-5">
                    Added
                  </span>
                ) : (
                  <span
                    className={`absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full border-[1.5px] border-ink ${on ? "bg-ink text-card" : "bg-card text-transparent"}`}
                  >
                    <TickIcon />
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {Array.from({ length: coming }, (_, index) => (
          <li key={`coming-${index}`} aria-hidden>
            <span className="block aspect-[4/5] w-full animate-pulse rounded-md bg-paper-2 motion-reduce:animate-none" />
          </li>
        ))}
      </ul>
      <div className="sticky bottom-[calc(-24px-env(safe-area-inset-bottom))] -mx-1 -mb-[calc(24px+env(safe-area-inset-bottom))] mt-3 bg-card px-1 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2">
        {full && free.length > room ? (
          <p className="mb-2 text-[13px] leading-[18px] text-muted">
            {room === 0 ? "There’s no room for more." : `There’s room for ${room} more.`}
          </p>
        ) : null}
        <Button
          full
          disabled={!chosen.length || busy}
          onClick={() => {
            setBusy(true);
            void onAdd(chosen).finally(() => {
              setBusy(false);
              setPicked([]);
            });
          }}
        >
          {busy
            ? "Adding"
            : chosen.length
              ? `Add ${chosen.length} ${chosen.length === 1 ? "photo" : "photos"}`
              : "Tap the photos you want"}
        </Button>
      </div>
    </div>
  );
}
