import { useEffect, useMemo, useRef, useState } from "react";
import { BlobImage } from "@/components/take/blob-image";
import { TickIcon } from "@/components/take/icons";
import { Sheet } from "@/components/take/parts";
import { Label } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { loadClips } from "@/lib/take/clips";
import { downloadBlob } from "@/lib/take/images";
import { useStudio } from "@/lib/take/store";
import {
  addParcel,
  alreadyHere,
  openFile,
  packFile,
  rowsOf,
  sizeWords,
  withModels,
  type Parcel,
  type Pick,
  type Row,
} from "@/lib/take/transfer";
import { slugName } from "@/lib/take/types";
import { errorWords } from "@/lib/take/usage";

const GROUPS = [
  { kind: "model", label: "Models" },
  { kind: "shoot", label: "Shoots" },
  { kind: "video", label: "Videos" },
] as const;

function asPick(rows: Row[], on: string[]): Pick {
  const ids = (kind: Row["kind"]) =>
    rows.filter((row) => row.kind === kind && on.includes(row.id)).map((row) => row.id);
  return { personaIds: ids("model"), postIds: ids("shoot"), stackIds: ids("video") };
}

function count(pick: Pick): string {
  return [
    [pick.personaIds.length, "model"] as const,
    [pick.postIds.length, "shoot"] as const,
    [pick.stackIds.length, "video"] as const,
  ]
    .filter(([total]) => total)
    .map(([total, noun]) => `${total} ${noun}${total === 1 ? "" : "s"}`)
    .join(", ");
}

/** A small picture out of a file that hasn't been added yet. */
function ParcelImage({ parcel, id }: { parcel: Parcel; id: string | null }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const item = parcel.files.find((entry) => entry.id === id);
    if (!item?.type.startsWith("image/")) return;
    const next = URL.createObjectURL(
      parcel.file.slice(item.from, item.from + item.size, item.type),
    );
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [parcel, id]);
  return url ? (
    <img src={url} alt="" className="size-12 shrink-0 rounded-sm object-cover" />
  ) : (
    <span className="size-12 shrink-0 rounded-sm bg-paper-2" />
  );
}

function Rows({
  rows,
  on,
  parcel,
  note,
  onChange,
}: {
  rows: Row[];
  on: string[];
  parcel?: Parcel;
  note?: (row: Row) => string;
  onChange: (on: string[]) => void;
}) {
  return (
    <div className="grid gap-4">
      {GROUPS.map(({ kind, label }) => {
        const group = rows.filter((row) => row.kind === kind);
        if (!group.length) return null;
        return (
          <section key={kind}>
            <Label side={`${group.filter((row) => on.includes(row.id)).length} of ${group.length}`}>
              {label}
            </Label>
            <ul className="overflow-hidden rounded-lg border border-line">
              {group.map((row) => {
                const ticked = on.includes(row.id);
                const extra = note?.(row);
                return (
                  <li key={row.id} className="border-t border-line first:border-t-0">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={ticked}
                      onClick={() =>
                        onChange(ticked ? on.filter((id) => id !== row.id) : [...on, row.id])
                      }
                      className="flex min-h-16 w-full items-center gap-3 px-3 py-2 text-left hover:bg-paper-2"
                    >
                      {parcel ? (
                        <ParcelImage parcel={parcel} id={row.thumbId} />
                      ) : (
                        <BlobImage
                          blobId={row.thumbId}
                          alt=""
                          className="size-12 shrink-0 rounded-sm object-cover"
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold leading-5">
                          {row.name}
                        </span>
                        <span className="block text-[13px] leading-[18px] text-muted">
                          {extra || row.detail}
                        </span>
                      </span>
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] border-ink ${ticked ? "bg-ink text-card" : "bg-card text-transparent"}`}
                      >
                        <TickIcon />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Make a file of models, shoots and videos. `only` starts with just that one ticked. */
export function ExportSheet({ only, onClose }: { only?: string; onClose: () => void }) {
  const personas = useStudio((state) => state.personas);
  const posts = useStudio((state) => state.posts);
  const rows = useMemo(() => rowsOf(personas, posts, loadClips()), [personas, posts]);
  const [on, setOn] = useState(() => (only ? [only] : rows.map((row) => row.id)));
  const [made, setMade] = useState<{ file: File; what: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const single = rows.find((row) => row.id === only);
  const shown = only ? rows.filter((row) => row.id === only) : rows;
  const chosen = asPick(rows, on);
  const full = withModels(chosen);
  const extra = full.personaIds.length - chosen.personaIds.length;

  async function make() {
    setBusy(true);
    setError("");
    try {
      const blob = await packFile(chosen);
      const day = new Date().toISOString().slice(0, 10);
      setMade({
        file: new File([blob], `studio-${single ? slugName(single.name) : day}.studio`, {
          type: "application/octet-stream",
        }),
        what: count(full),
      });
    } catch (err) {
      setError(errorWords(err));
    } finally {
      setBusy(false);
    }
  }

  const canSend =
    made !== null &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.canShare?.({ files: [made.file] }));

  return (
    <Sheet title={single ? `Export ${single.kind}` : "Export"} onClose={onClose}>
      {made ? (
        <div className="grid gap-3">
          <p role="status" className="px-1 text-sm leading-5">
            <span className="font-semibold">Ready.</span> {made.what}, {sizeWords(made.file.size)}.
          </p>
          <Button full onClick={() => downloadBlob(made.file, made.file.name)}>
            Save the file
          </Button>
          {canSend ? (
            <Button
              full
              variant="secondary"
              onClick={() =>
                void navigator.share({ files: [made.file] }).catch((err: unknown) => {
                  if (!(err instanceof DOMException && err.name === "AbortError"))
                    setError("This device couldn’t send it. Save the file instead.");
                })
              }
            >
              Send it
            </Button>
          ) : null}
          <p className="px-1 text-[13px] leading-[18px] text-muted">
            In the other login, open Account and press Import, then choose this file. Anyone who has
            the file can open it, and it holds the photos and voices, so share it with care.
          </p>
        </div>
      ) : shown.length ? (
        <div className="grid gap-4">
          <Rows rows={shown} on={on} onChange={setOn} />
          <div className="sticky bottom-[calc(-24px-env(safe-area-inset-bottom))] -mx-1 -mb-[calc(24px+env(safe-area-inset-bottom))] bg-card px-1 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2">
            {extra > 0 ? (
              <p className="mb-2 text-[13px] leading-[18px] text-muted">
                {single
                  ? `Its ${extra === 1 ? "model goes" : "models go"} with it.`
                  : `${extra} more ${extra === 1 ? "model goes" : "models go"} with these shoots.`}
              </p>
            ) : null}
            <Button full disabled={busy || !on.length} onClick={() => void make()}>
              {busy ? "Making the file" : on.length ? `Export ${count(full)}` : "Tick something"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="px-1 text-sm text-muted">There’s nothing to export yet.</p>
      )}
      {error ? (
        <p role="alert" className="mt-3 px-1 text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}

/** Add models, shoots and videos from a file made by Export. */
export function ImportSheet({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [parcel, setParcel] = useState<Parcel | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [on, setOn] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const rows = useMemo(
    () => (parcel ? rowsOf(parcel.personas, parcel.posts, parcel.clips) : []),
    [parcel],
  );
  const chosen = asPick(rows, on);

  async function read(file: File | undefined) {
    if (!file) return;
    setBusy("Reading the file");
    setError("");
    try {
      const next = await openFile(file);
      const known = alreadyHere(next);
      setHere(known);
      setOn(
        rowsOf(next.personas, next.posts, next.clips)
          .map((row) => row.id)
          .filter((id) => !known.has(id)),
      );
      setParcel(next);
    } catch (err) {
      setError(errorWords(err));
    } finally {
      setBusy("");
    }
  }

  async function add() {
    if (!parcel) return;
    setBusy("Adding");
    setError("");
    try {
      const { skippedVideos } = await addParcel(parcel, chosen);
      setDone(
        `Added ${count(chosen)}.${skippedVideos ? ` ${skippedVideos} ${skippedVideos === 1 ? "video" : "videos"} didn’t fit, because 24 is the most this app keeps.` : ""}`,
      );
    } catch (err) {
      setError(errorWords(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet title="Import" onClose={busy === "Adding" ? () => undefined : onClose}>
      {done ? (
        <div className="grid gap-3">
          <p role="status" className="px-1 text-sm font-semibold leading-5">
            {done}
          </p>
          <Button full onClick={onClose}>
            Done
          </Button>
        </div>
      ) : parcel ? (
        <div className="grid gap-4">
          <Rows
            rows={rows}
            on={on}
            parcel={parcel}
            note={(row) => (here.has(row.id) ? "Already here. Tick it to add a copy." : "")}
            onChange={setOn}
          />
          <div className="sticky bottom-[calc(-24px-env(safe-area-inset-bottom))] -mx-1 -mb-[calc(24px+env(safe-area-inset-bottom))] bg-card px-1 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2">
            <Button full disabled={Boolean(busy) || !on.length} onClick={() => void add()}>
              {busy || (on.length ? `Add ${count(chosen)}` : "Tick something")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="px-1 text-sm leading-5 text-ink-soft">
            Choose a file exported from STUDIO. You’ll see what’s inside before anything is added,
            and nothing you already have is changed.
          </p>
          <Button full disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            {busy || "Choose the file"}
          </Button>
          {/* No `accept`: phones grey out file types they don't know. */}
          <input
            ref={input}
            type="file"
            aria-label="STUDIO file"
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              void read(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-3 px-1 text-sm font-semibold leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}
