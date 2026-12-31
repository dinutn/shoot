import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BlobImage } from "@/components/take/blob-image";
import {
  BackIcon,
  CrossIcon,
  DownloadIcon,
  EditPenIcon,
  HeartIcon,
  NextIcon,
  SearchIcon,
  TickIcon,
  TrashIcon,
} from "@/components/take/icons";
import { Choice, ConfirmBox, UndoBar } from "@/components/take/parts";
import { VideoView } from "@/components/take/post-preview";
import { PageTitle } from "@/components/take/shell";
import { Button } from "@/components/ui/button";
import { useClips } from "@/lib/take/clip-watch";
import { loadClips, saveClips } from "@/lib/take/clips";
import { deleteBlob, getBlob } from "@/lib/take/db";
import { downloadBlob } from "@/lib/take/images";
import {
  dayName,
  matches,
  photoItems,
  useFavourites,
  videoItems,
  type Item,
} from "@/lib/take/library";
import { readTags } from "@/lib/take/photo-tags";
import { useStudio } from "@/lib/take/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/gallery")({
  component: GalleryPage,
});

type Tab = "photo" | "video" | "stack";
const FAVOURITES = "Favourites";
const UNDO_MS = 6000;
const textButton = "min-h-11 text-sm font-semibold underline underline-offset-4";

const count = (many: number, noun: string) => `${many} ${noun}${many === 1 ? "" : "s"}`;

function GalleryPage() {
  const navigate = useNavigate();
  const posts = useStudio((state) => state.posts);
  const personas = useStudio((state) => state.personas);
  const clips = useClips();
  const favourites = useFavourites();
  const [tab, setTab] = useState<Tab>("photo");
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<string[]>([]);
  const [stack, setStack] = useState("");
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState("");
  const [asking, setAsking] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [reading, setReading] = useState<{ done: number; of: number } | null>(null);
  const [gone, setGone] = useState<string[]>([]);

  useEffect(() => useFavourites.getState().open(), []);

  /* Deleting waits a few seconds, so Undo can bring everything back. */
  const waiting = useRef<{ ids: string[]; timer: number } | null>(null);
  function finishDelete() {
    const job = waiting.current;
    if (!job) return;
    waiting.current = null;
    window.clearTimeout(job.timer);
    void removeForGood(job.ids);
  }
  useEffect(() => finishDelete, []);

  const alive = (item: Item) => !gone.includes(item.id);
  const photos = photoItems(posts, personas).filter(alive);
  const videos = videoItems(clips).filter(alive);
  const noun = tab === "video" ? "video" : "photo";
  const all = tab === "video" ? videos : photos;
  const inStack = stack ? all.filter((item) => item.groupId === stack) : all;
  const liked = (item: Item) => favourites.ids.includes(item.id);
  const has = (item: Item, label: string) =>
    label === FAVOURITES ? liked(item) : item.people.includes(label) || item.tags.includes(label);
  const shown = inStack.filter(
    (item) => on.every((label) => has(item, label)) && matches(item, query),
  );

  // Filters come from what is on screen: models first, then whatever appears most.
  const tally = new Map<string, number>();
  for (const item of shown)
    for (const label of [...item.people, ...item.tags])
      tally.set(label, (tally.get(label) ?? 0) + 1);
  const models = new Set(all.flatMap((item) => item.people));
  const likes = shown.filter(liked).length;
  const labels = [
    ...on,
    ...(likes && !on.includes(FAVOURITES) ? [FAVOURITES] : []),
    ...[...tally.keys()]
      .filter((label) => !on.includes(label))
      .sort(
        (a, b) =>
          Number(models.has(b)) - Number(models.has(a)) ||
          (tally.get(b) ?? 0) - (tally.get(a) ?? 0),
      ),
  ].slice(0, 12);

  const groups: { key: string; title: string; day: string; items: Item[] }[] = [];
  for (const item of shown) {
    const day = dayName(item.at);
    const key = tab === "video" ? day : `${item.groupId}|${day}`;
    let group = groups.find((entry) => entry.key === key);
    if (!group) {
      group = { key, title: tab === "video" ? day : item.title, day, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  const ordered = groups.flatMap((group) => group.items);

  const stacks = [...new Set(photos.map((item) => item.groupId))]
    .map((id) => photos.filter((item) => item.groupId === id))
    .filter((items) => items.length > 1);

  const picks = all.filter((item) => selected.includes(item.id));
  const most = tab === "video" ? 1 : 10;
  const unread = photos.filter((item) => !item.read);
  const viewing = ordered.find((item) => item.id === open);

  function reset(next: Tab, group = "") {
    setTab(next);
    setStack(group);
    setQuery("");
    setOn([]);
    setPicking(false);
    setSelected([]);
    setError("");
  }

  async function removeForGood(ids: string[]) {
    const store = useStudio.getState();
    for (const post of store.posts)
      for (const frame of post.frames)
        if (ids.includes(frame.id)) await store.removeFrame(post.id, frame.id);
    const all = loadClips();
    const doomed = all.filter((clip) => ids.includes(clip.id));
    for (const clip of doomed) if (clip.blobId) await deleteBlob(clip.blobId);
    if (doomed.length) saveClips(loadClips().filter((clip) => !ids.includes(clip.id)));
    useFavourites.getState().set(ids, false);
  }

  function remove(ids: string[]) {
    finishDelete();
    setAsking([]);
    setOpen("");
    setPicking(false);
    setSelected([]);
    setGone((current) => [...current, ...ids]);
    waiting.current = {
      ids,
      timer: window.setTimeout(() => {
        finishDelete();
        setShowUndo(false);
      }, UNDO_MS),
    };
    setShowUndo(true);
  }
  const [showUndo, setShowUndo] = useState(false);

  function undo() {
    const job = waiting.current;
    if (!job) return;
    window.clearTimeout(job.timer);
    waiting.current = null;
    setGone((current) => current.filter((id) => !job.ids.includes(id)));
    setShowUndo(false);
  }

  async function download(items: Item[]) {
    setError("");
    for (const item of items) {
      const blob = await getBlob(item.blobId);
      if (!blob) {
        setError("Some of those files aren’t on this device.");
        continue;
      }
      const safe = item.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const number = items.length > 1 ? `-${items.indexOf(item) + 1}` : "";
      downloadBlob(
        blob,
        `studio-${safe || "shoot"}${number}.${item.kind === "video" ? "mp4" : "jpg"}`,
      );
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    }
  }

  function edit(item: Item) {
    if (item.kind === "video") void navigate({ to: "/clips", search: { clip: item.groupId } });
    else
      void navigate({
        to: "/posts/$postId",
        params: { postId: item.groupId },
        search: { step: "edit", frame: item.id },
      });
  }

  function createPost(items: Item[]) {
    void navigate({
      to: "/compose",
      search:
        items[0]?.kind === "video"
          ? { clip: items[0].id }
          : { photos: items.map((item) => item.id).join(",") },
    });
  }

  async function readOlder() {
    const jobs = unread.slice();
    setReading({ done: 0, of: jobs.length });
    let failed = 0;
    for (const [index, item] of jobs.entries()) {
      if (!(await readTags(item.groupId, item.id))) failed += 1;
      setReading({ done: index + 1, of: jobs.length });
      if (failed === 3 && index === 2) break;
    }
    setReading(null);
    setError(failed ? "Some photos couldn’t be read. Try again in a moment." : "");
  }

  return (
    <>
      <PageTitle
        title="Your creative library."
        lede="Photos and videos from your shoots, saved on this device."
      />
      <div className="mb-3.5 grid max-w-xl grid-cols-3 gap-1.5">
        <Choice explore on={tab === "photo"} onClick={() => reset("photo")}>
          Photos
        </Choice>
        <Choice explore on={tab === "video"} onClick={() => reset("video")}>
          Videos
        </Choice>
        <Choice explore on={tab === "stack"} onClick={() => reset("stack")}>
          Stacks
        </Choice>
      </div>

      {tab === "stack" ? (
        stacks.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {stacks.map((items) => (
              <li key={items[0].groupId} className="min-w-0">
                <button
                  type="button"
                  data-explore=""
                  className="block w-full text-left"
                  onClick={() => reset("photo", items[0].groupId)}
                >
                  <span className="relative block pr-2 pt-2">
                    <span className="absolute inset-0 left-2 bottom-2 rounded-lg border border-line bg-paper-2" />
                    <BlobImage
                      blobId={items[0].blobId}
                      alt=""
                      className="relative aspect-[3/4] w-full rounded-lg border border-line object-cover"
                    />
                  </span>
                  <span className="mt-1.5 block truncate px-1 text-sm font-semibold">
                    {items[0].title}
                  </span>
                  <span className="block px-1 text-[13px] leading-[18px] text-muted">
                    {count(items.length, "photo")}, {dayName(items[0].at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No stacks yet" body="A shoot with two or more photos becomes a stack." />
        )
      ) : (
        <>
          {all.length ? (
            <>
              <div className="relative max-w-xl">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
                  <SearchIcon size={20} />
                </span>
                <input
                  type="text"
                  inputMode="search"
                  enterKeyHint="search"
                  data-explore=""
                  aria-label={`Search your ${noun}s`}
                  placeholder={`Search your ${noun}s`}
                  autoComplete="off"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setSelected([]);
                  }}
                  className="h-12 w-full rounded-md border border-[#b8b8b8] bg-card pl-11 pr-12 text-base placeholder:text-faint"
                />
                {query ? (
                  <button
                    type="button"
                    data-explore=""
                    aria-label="Clear search"
                    className="absolute right-0.5 top-0.5 flex size-11 items-center justify-center"
                    onClick={() => setQuery("")}
                  >
                    <CrossIcon size={18} />
                  </button>
                ) : null}
              </div>
              {labels.length || stack ? (
                <div className="-mx-[18px] mt-3 flex gap-2 overflow-x-auto px-[18px] py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
                  {stack ? (
                    <Chip on onClick={() => setStack("")}>
                      {all.find((item) => item.groupId === stack)?.title ?? "Stack"}
                    </Chip>
                  ) : null}
                  {labels.map((label) => {
                    const active = on.includes(label);
                    return (
                      <Chip
                        key={label}
                        on={active}
                        onClick={() => {
                          setOn(active ? on.filter((item) => item !== label) : [...on, label]);
                          setSelected([]);
                        }}
                      >
                        {label === FAVOURITES ? <HeartIcon size={16} on /> : null}
                        {label}
                        {active ? null : (
                          <span className="font-medium text-muted">
                            {label === FAVOURITES ? likes : tally.get(label)}
                          </span>
                        )}
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
              {tab === "photo" && (unread.length || reading) ? (
                <div className="mt-3 flex max-w-xl items-center justify-between gap-3 rounded-lg border border-line bg-card py-1.5 pl-3.5 pr-1.5">
                  <p role="status" className="text-[13px] leading-[18px] text-ink-soft">
                    {reading
                      ? `Reading photo ${Math.min(reading.done + 1, reading.of)} of ${reading.of}`
                      : `${count(unread.length, "photo")} can’t be searched by what’s in ${unread.length === 1 ? "it" : "them"} yet.`}
                  </p>
                  {reading ? null : (
                    <Button
                      variant="secondary"
                      className="min-h-11 shrink-0 px-3 text-sm"
                      onClick={() => void readOlder()}
                    >
                      Read {unread.length === 1 ? "it" : "them"}
                    </Button>
                  )}
                </div>
              ) : null}
            </>
          ) : null}

          {error ? (
            <p role="alert" className="mt-3 text-sm font-semibold text-danger">
              {error}
            </p>
          ) : null}

          {all.length ? (
            <div className="mb-1 mt-2 flex min-h-11 items-center justify-between px-1">
              <span role="status" className="text-sm font-semibold">
                {picking ? `${picks.length} selected` : count(shown.length, noun)}
              </span>
              <span className="flex gap-4">
                {!picking && (on.length || stack) ? (
                  <button
                    type="button"
                    data-explore=""
                    className={textButton}
                    onClick={() => {
                      setOn([]);
                      setStack("");
                    }}
                  >
                    Clear filters
                  </button>
                ) : null}
                {picking ? (
                  <button
                    type="button"
                    className={textButton}
                    onClick={() =>
                      setSelected(picks.length === shown.length ? [] : shown.map((item) => item.id))
                    }
                  >
                    {picks.length === shown.length ? "Clear all" : "Select all"}
                  </button>
                ) : null}
                {shown.length || picking ? (
                  <button
                    type="button"
                    className={textButton}
                    onClick={() => {
                      setPicking(!picking);
                      setSelected([]);
                    }}
                  >
                    {picking ? "Cancel" : "Select"}
                  </button>
                ) : null}
              </span>
            </div>
          ) : null}

          {!shown.length ? (
            <Empty
              title={
                query.trim()
                  ? `Nothing found for “${query.trim()}”`
                  : all.length
                    ? "Nothing matches these filters"
                    : `No ${noun}s yet`
              }
              body={
                all.length
                  ? "Try a person, place, outfit or object, such as “Ananya garden”."
                  : "What you shoot is saved here."
              }
            />
          ) : null}

          <div className={cn("grid gap-4", picking && "pb-20")}>
            {groups.map((group) => (
              <section key={group.key} className="min-w-0">
                <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
                  <h2 className="truncate text-[15px] font-semibold leading-5">{group.title}</h2>
                  {tab === "video" ? null : (
                    <span className="shrink-0 text-[13px] text-muted">{group.day}</span>
                  )}
                </div>
                <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
                  {group.items.map((item) => {
                    const chosen = selected.includes(item.id);
                    return (
                      <li key={item.id} className="min-w-0">
                        <button
                          type="button"
                          data-explore=""
                          aria-label={`${picking ? "Select" : "Open"} ${noun}, ${[item.title, ...item.people, ...item.tags].join(", ")}`}
                          aria-pressed={picking ? chosen : undefined}
                          className={cn(
                            "relative block w-full overflow-hidden rounded-md",
                            chosen && "ring-[2.5px] ring-ink",
                          )}
                          onClick={() =>
                            picking
                              ? setSelected(
                                  chosen
                                    ? selected.filter((id) => id !== item.id)
                                    : [...selected, item.id],
                                )
                              : setOpen(item.id)
                          }
                        >
                          <BlobImage
                            blobId={item.thumbId}
                            alt=""
                            className={cn(
                              "w-full object-cover",
                              tab === "video" ? "aspect-[9/16]" : "aspect-[3/4]",
                            )}
                          />
                          {liked(item) ? (
                            <span className="absolute left-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-card text-ink">
                              <HeartIcon size={14} on />
                            </span>
                          ) : null}
                          {item.kind === "video" ? (
                            <span className="absolute bottom-1.5 left-1.5 right-1.5 truncate rounded bg-ink px-1.5 text-left text-[11px] font-semibold leading-[18px] text-card">
                              {item.title}
                              {item.secs ? `, ${item.secs} sec` : ""}
                            </span>
                          ) : null}
                          {picking ? (
                            <span
                              className={cn(
                                "absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full border-[1.5px] border-ink",
                                chosen ? "bg-ink text-card" : "bg-card text-transparent",
                              )}
                            >
                              <TickIcon />
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}

      {picking
        ? createPortal(
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card pb-[env(safe-area-inset-bottom)]">
              {picks.length > most ? (
                <p
                  role="status"
                  className="px-4 pt-2 text-center text-[13px] font-semibold text-danger"
                >
                  {tab === "video"
                    ? "A Reel uses one video. Pick one to create a post."
                    : `One Instagram post holds up to 10 photos. Take out ${picks.length - 10}.`}
                </p>
              ) : null}
              <div className="mx-auto flex h-20 max-w-xl items-center gap-0.5 px-2">
                <Tool
                  label="Favourite"
                  disabled={!picks.length}
                  onClick={() =>
                    favourites.set(
                      picks.map((item) => item.id),
                      !picks.every(liked),
                    )
                  }
                >
                  <HeartIcon size={22} on={picks.length > 0 && picks.every(liked)} />
                </Tool>
                <Tool label="Edit" disabled={picks.length !== 1} onClick={() => edit(picks[0])}>
                  <EditPenIcon size={22} />
                </Tool>
                <Tool label="Save" disabled={!picks.length} onClick={() => void download(picks)}>
                  <DownloadIcon size={22} />
                </Tool>
                <Tool
                  label="Delete"
                  disabled={!picks.length}
                  onClick={() => setAsking(picks.map((item) => item.id))}
                >
                  <TrashIcon size={22} />
                </Tool>
                <Button
                  className="ml-1 min-w-0 flex-1 px-2"
                  disabled={!picks.length || picks.length > most}
                  onClick={() => createPost(picks)}
                >
                  Create post
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}

      {viewing ? (
        <Viewer
          item={viewing}
          index={ordered.indexOf(viewing)}
          total={ordered.length}
          liked={liked(viewing)}
          onStep={(by) => setOpen(ordered[ordered.indexOf(viewing) + by]?.id ?? viewing.id)}
          onClose={() => setOpen("")}
          onLike={() => favourites.set([viewing.id], !liked(viewing))}
          onEdit={() => edit(viewing)}
          onSave={() => void download([viewing])}
          onDelete={() => setAsking([viewing.id])}
          onPost={() => createPost([viewing])}
          onLabel={(label) => {
            setOpen("");
            setQuery("");
            setStack("");
            setOn([label]);
          }}
        />
      ) : null}
      {asking.length ? (
        <ConfirmBox
          title={
            asking.length === 1 ? `Delete this ${noun}?` : `Delete ${count(asking.length, noun)}?`
          }
          body={`${tab === "video" ? "" : "This also takes them out of their shoot. "}Posts you’ve already shared stay on Instagram.`}
          onKeep={() => setAsking([])}
          onConfirm={() => remove(asking)}
        />
      ) : null}
      {showUndo ? <UndoBar text="Deleted" onUndo={undo} /> : null}
    </>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg border border-dashed border-[#b8b8b8] px-5 py-8 text-center">
      <p className="text-base font-semibold [overflow-wrap:anywhere]">{title}</p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted">{body}</p>
    </div>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-explore=""
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold",
        on ? "border-ink bg-ink text-card" : "border-line bg-card hover:bg-paper-2",
      )}
    >
      {children}
    </button>
  );
}

function Tool({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-14 min-w-[52px] flex-col items-center justify-center gap-1 rounded-md px-1 text-xs font-semibold leading-4 hover:bg-paper-2 disabled:opacity-40"
    >
      {children}
      {label}
    </button>
  );
}

/** One photo or video, large, with everything that can be done to it. */
function Viewer({
  item,
  index,
  total,
  liked,
  onStep,
  onClose,
  onLike,
  onEdit,
  onSave,
  onDelete,
  onPost,
  onLabel,
}: {
  item: Item;
  index: number;
  total: number;
  liked: boolean;
  onStep: (by: number) => void;
  onClose: () => void;
  onLike: () => void;
  onEdit: () => void;
  onSave: () => void;
  onDelete: () => void;
  onPost: () => void;
  onLabel: (label: string) => void;
}) {
  const latest = useRef({ onStep, onClose, index, total });
  latest.current = { onStep, onClose, index, total };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const now = latest.current;
      if (event.key === "Escape") now.onClose();
      if (event.key === "ArrowLeft" && now.index > 0) now.onStep(-1);
      if (event.key === "ArrowRight" && now.index < now.total - 1) now.onStep(1);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  const startX = useRef(0);
  const arrow =
    "absolute top-1/2 -mt-[22px] flex size-11 items-center justify-center rounded-full bg-card text-ink";
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      className="fixed inset-0 z-30 flex flex-col bg-ink text-card"
    >
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-3 pt-2">
        <button
          type="button"
          autoFocus
          data-explore=""
          aria-label="Close"
          className="flex size-11 shrink-0 items-center justify-center"
          onClick={onClose}
        >
          <CrossIcon />
        </button>
        <p className="min-w-0 text-center">
          <span className="block truncate text-base font-semibold">{item.title}</span>
          <span className="block text-[13px] leading-[18px] text-[#c7c7c7]">
            {dayName(item.at)}
            {item.secs ? `, ${item.secs} sec` : ""}
          </span>
        </p>
        <button
          type="button"
          aria-label={liked ? "Remove from favourites" : "Add to favourites"}
          aria-pressed={liked}
          className="flex size-11 shrink-0 items-center justify-center"
          onClick={onLike}
        >
          <HeartIcon on={liked} />
        </button>
      </div>
      <div
        className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 items-center justify-center p-3"
        onTouchStart={(event) => {
          startX.current = event.changedTouches[0]?.clientX ?? 0;
        }}
        onTouchEnd={(event) => {
          const moved = (event.changedTouches[0]?.clientX ?? 0) - startX.current;
          if (moved > 48 && index > 0) onStep(-1);
          if (moved < -48 && index < total - 1) onStep(1);
        }}
      >
        {item.kind === "video" ? (
          <VideoView key={item.id} blobId={item.blobId} className="max-h-full max-w-full" />
        ) : (
          <BlobImage
            key={item.id}
            blobId={item.blobId}
            alt={[item.title, ...item.people, ...item.tags].join(", ")}
            className="max-h-full max-w-full bg-transparent object-contain"
          />
        )}
        {index > 0 ? (
          <button
            type="button"
            data-explore=""
            aria-label="Previous"
            className={cn(arrow, "left-3")}
            onClick={() => onStep(-1)}
          >
            <BackIcon />
          </button>
        ) : null}
        {index < total - 1 ? (
          <button
            type="button"
            data-explore=""
            aria-label="Next"
            className={cn(arrow, "right-3")}
            onClick={() => onStep(1)}
          >
            <NextIcon />
          </button>
        ) : null}
      </div>
      {item.lines.length ? (
        <dl
          key={item.id}
          className="mx-auto grid max-h-40 w-full max-w-3xl grid-cols-2 gap-x-4 gap-y-2 overflow-y-auto px-4 pb-3 text-[13px] leading-[18px]"
        >
          {item.lines.map((line, index) => (
            <div key={`${line.label}-${index}`} className={line.wide ? "col-span-2 min-w-0" : "min-w-0"}>
              <dt className="text-[#9a9a9a]">{line.label}</dt>
              <dd className={line.wide ? "" : "truncate"}>{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {item.people.length || item.tags.length ? (
        <div className="mx-auto flex w-full max-w-3xl gap-2 overflow-x-auto px-3 pb-3 [scrollbar-width:none]">
          {[...item.people, ...item.tags].map((label) => (
            <button
              key={label}
              type="button"
              data-explore=""
              aria-label={`Show all with ${label}`}
              className="min-h-11 shrink-0 rounded-full border border-[#8a8a8a] px-3.5 text-sm font-semibold"
              onClick={() => onLabel(label)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="border-t border-line bg-card pb-[env(safe-area-inset-bottom)] text-ink">
        <div className="mx-auto flex h-20 max-w-xl items-center gap-0.5 px-2">
          <Tool label="Edit" onClick={onEdit}>
            <EditPenIcon size={22} />
          </Tool>
          <Tool label="Save" onClick={onSave}>
            <DownloadIcon size={22} />
          </Tool>
          <Tool label="Delete" onClick={onDelete}>
            <TrashIcon size={22} />
          </Tool>
          <Button className="ml-1 min-w-0 flex-1" onClick={onPost}>
            Create post
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
