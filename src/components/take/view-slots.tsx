import { BlobImage } from "@/components/take/blob-image";
import { Fold } from "@/components/take/parts";
import {
  BODY_VIEWS,
  FACE_VIEWS,
  PHOTO_LIMIT,
  type PersonaPhoto,
  type PhotoKind,
} from "@/lib/take/types";

/** A simple outline of the angle each place is for. */
const DRAWINGS: Record<string, string> = {
  "face-front":
    "M24 8c6 0 9.500 4.500 9.500 11S30 32 24 32s-9.500-6.500-9.500-13S18 8 24 8zM20 19.500h.01M28 19.500h.01M21.500 26h5M9 44c1.500-5.500 7-8 15-8s13.500 2.500 15 8",
  "face-threequarter":
    "M25 8c6 0 9 4.500 8.500 10.500 0 7-4 13.500-9 13.500-5.500 0-9.500-6-9.500-12.500C15 12.500 19 8 25 8zM24 19.500h.01M31 19.500h.01M25.500 26h4.500M9 44c1.500-5.500 7-8 15-8s13.500 2.500 15 8",
  "face-left":
    "M26 8c6 0 9.500 4.500 9.500 11 0 5-2.500 8-3.500 11v6M26 8c-6 0-9 4-9.500 9L13.500 22.500l2.500 1.500v5c0 2 2 2.500 5.500 2.500V36M19.500 18.500h.01M10 44c1.500-5.500 7-8 14-8s13.500 2.500 15 8",
  "face-right":
    "M22 8c-6 0-9.500 4.500-9.500 11 0 5 2.500 8 3.500 11v6M22 8c6 0 9 4 9.500 9l3 5.500-2.500 1.500v5c0 2-2 2.500-5.500 2.500V36M28.500 18.500h.01M9 44c1.500-5.500 8-8 15-8s12.500 2.500 14 8",
  "body-front":
    "M24 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM17 15h14l3 14M17 15l-3 14M18.500 16l1.500 12-1.500 16M29.500 16 28 28l1.500 16M24 30v14",
  "body-side":
    "M24 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM21.500 14.500c-2 4-1.500 9-1 13.500L21 44M26.500 14.500c1.500 4 2 9 1 13.500L26 44M21 44h6M24 17v12",
  "body-back":
    "M24 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM17 15h14l3 14M17 15l-3 14M18.500 16l1.500 12-1.500 16M29.500 16 28 28l1.500 16M24 15v13M20 28h8M24 32v12",
};

/**
 * Optional places for each angle. Any photo works without them; photos already
 * here fill their own place.
 */
export function ViewSlots({
  kind,
  photos,
  onAdd,
  onOpen,
}: {
  kind: PhotoKind;
  photos: PersonaPhoto[];
  onAdd: (view: string, file: File) => void;
  onOpen: (photoId: string) => void;
}) {
  const views =
    kind === "face"
      ? FACE_VIEWS
      : BODY_VIEWS.filter((view) => ["front", "side", "back"].includes(view.id));
  const filled = views.filter((view) => photos.some((photo) => photo.view === view.id)).length;
  const full = photos.length >= PHOTO_LIMIT;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-card">
      <Fold
        title="Get the closest likeness"
        status={`Optional. ${filled} of ${views.length} views added`}
      >
        <p className="mb-3 text-[13px] leading-[18px] text-muted">
          {kind === "face"
            ? "Tap a view to add it. Photos you already added go to their place by themselves."
            : "Tap a view to add it: standing straight, head to toe, in fitted clothes. Photos you already added go to their place by themselves."}
        </p>
        <ul className={`grid gap-2 ${kind === "face" ? "grid-cols-2" : "grid-cols-3"}`}>
          {views.map((view) => {
            const photo = photos.find((item) => item.view === view.id);
            return (
              <li key={view.id}>
                {photo ? (
                  <button
                    type="button"
                    data-explore=""
                    aria-label={`${view.label} view, added. View large`}
                    className="block w-full"
                    onClick={() => onOpen(photo.id)}
                  >
                    <BlobImage
                      blobId={photo.blobId}
                      alt=""
                      className="aspect-[4/5] w-full rounded-md"
                    />
                  </button>
                ) : (
                  <label
                    className={`flex aspect-[4/5] w-full items-center justify-center rounded-md border border-dashed border-[#b8b8b8] text-[#767676] has-[:focus-visible]:outline-2 ${full ? "opacity-50" : "cursor-pointer hover:bg-paper-2"}`}
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 48 48"
                      className="w-3/5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d={DRAWINGS[`${kind}-${view.id}`]} />
                    </svg>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      disabled={full}
                      aria-label={`Add ${view.label.toLowerCase()} view`}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) onAdd(view.id, file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                )}
                <p className="mt-1 text-center text-[13px] font-semibold leading-[18px]">
                  {view.label}
                </p>
              </li>
            );
          })}
        </ul>
        {full && filled < views.length ? (
          <p className="mt-3 text-[13px] leading-[18px] text-muted">
            {PHOTO_LIMIT} photos is the most. Remove one to add another view.
          </p>
        ) : null}
      </Fold>
    </div>
  );
}
