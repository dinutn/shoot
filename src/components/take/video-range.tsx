import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CrossIcon } from "@/components/take/icons";
import { Button } from "@/components/ui/button";
import { getBlob } from "@/lib/take/db";
import { MAX_CLIP_SECS, fitWindow, moveIn, moveOut } from "@/lib/take/clip-cut";

const stamp = (value: number) => value.toFixed(1);

/**
 * The reference video. Tap it to open a player, scrub, and mark the part to
 * send. That part is never longer than 8.7 seconds.
 */
export function VideoRange({
  blobId,
  from,
  to,
  onChange,
}: {
  blobId: string;
  from: number;
  to: number | null;
  onChange: (next: { from: number; to: number }) => void;
}) {
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [open, setOpen] = useState(false);
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let revoke = "";
    let dead = false;
    void getBlob(blobId).then((blob) => {
      if (!blob || dead) return;
      revoke = URL.createObjectURL(blob);
      setUrl(revoke);
    });
    return () => {
      dead = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [blobId]);

  const end = to ?? Math.min(duration || MAX_CLIP_SECS, MAX_CLIP_SECS);
  const span = Math.max(0, end - from);

  function know(length: number) {
    setDuration(length);
    if (to == null) onChange(fitWindow(length, 0, Math.min(length, MAX_CLIP_SECS)));
  }

  if (!url) return <p className="text-sm text-muted">Opening the video…</p>;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative block w-full overflow-hidden rounded-md bg-ink text-left"
      >
        <video
          ref={preview}
          src={url}
          muted
          playsInline
          preload="metadata"
          className="pointer-events-none aspect-[9/16] max-h-72 w-full object-contain"
          onLoadedMetadata={(event) => {
            const length = event.currentTarget.duration;
            if (Number.isFinite(length)) know(length);
            event.currentTarget.currentTime = from;
          }}
        />
        <span className="absolute inset-x-0 bottom-0 bg-ink/80 px-3 py-2 text-sm font-semibold text-card">
          {duration > MAX_CLIP_SECS + 0.05
            ? `Choose ${stamp(span)}s · video is ${stamp(duration)}s`
            : `Choose part · ${stamp(from)}–${stamp(end)}s`}
        </span>
      </button>
      {open ? (
        <RangeDialog
          url={url}
          duration={duration}
          from={from}
          to={end}
          onDuration={know}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function RangeDialog({
  url,
  duration,
  from,
  to,
  onDuration,
  onChange,
  onClose,
}: {
  url: string;
  duration: number;
  from: number;
  to: number;
  onDuration: (length: number) => void;
  onChange: (next: { from: number; to: number }) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [playhead, setPlayhead] = useState(from);
  const length = duration || Math.max(to, MAX_CLIP_SECS);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [onClose]);

  const playingPart = useRef(false);

  function playPart() {
    const node = video.current;
    if (!node) return;
    playingPart.current = true;
    node.currentTime = from;
    void node.play();
  }

  function setHere(which: "in" | "out") {
    const node = video.current;
    if (!node || !duration) return;
    const at = node.currentTime;
    onChange(which === "in" ? moveIn(duration, from, to, at) : moveOut(duration, from, to, at));
  }

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose part of the video"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[20px] bg-card px-[18px] pb-[calc(20px+env(safe-area-inset-bottom))] pt-3.5 sm:rounded-[20px]"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">Choose the part</h2>
          <button
            type="button"
            autoFocus
            aria-label="Close"
            onClick={onClose}
            className="flex size-11 items-center justify-center rounded-md hover:bg-paper-2"
          >
            <CrossIcon size={22} />
          </button>
        </div>
        <video
          ref={video}
          src={url}
          controls
          playsInline
          className="max-h-[46vh] w-full rounded-md bg-ink object-contain"
          onLoadedMetadata={(event) => {
            const next = event.currentTarget.duration;
            if (Number.isFinite(next) && next > 0) onDuration(next);
            event.currentTarget.currentTime = from;
          }}
          onTimeUpdate={(event) => {
            const at = event.currentTarget.currentTime;
            setPlayhead(at);
            if (playingPart.current && at >= to - 0.02) {
              playingPart.current = false;
              event.currentTarget.pause();
            }
          }}
        />
        <p className="mt-3 text-sm leading-5 text-ink-soft">
          Scrub the video, then set the start and end. At most {MAX_CLIP_SECS} seconds.
          Expression is taken from this part.
        </p>
        <p className="mt-1 text-base font-semibold">
          {stamp(from)}s – {stamp(to)}s
          <span className="ml-2 font-normal text-muted">{stamp(to - from)} seconds</span>
        </p>
        <RangeTrack
          duration={length}
          from={from}
          to={to}
          playhead={playhead}
          onFrom={(next) => duration && onChange(moveIn(duration, from, to, next))}
          onTo={(next) => duration && onChange(moveOut(duration, from, to, next))}
          onSeek={(next) => {
            const node = video.current;
            if (node) node.currentTime = next;
          }}
        />
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setHere("in")}>
            Set start
          </Button>
          <Button variant="secondary" onClick={() => setHere("out")}>
            Set end
          </Button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={playPart}>
            Play this part
          </Button>
          <Button onClick={onClose}>Use this part</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function RangeTrack({
  duration,
  from,
  to,
  playhead,
  onFrom,
  onTo,
  onSeek,
}: {
  duration: number;
  from: number;
  to: number;
  playhead: number;
  onFrom: (value: number) => void;
  onTo: (value: number) => void;
  onSeek: (value: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<"in" | "out" | null>(null);

  function at(clientX: number) {
    const box = track.current?.getBoundingClientRect();
    if (!box || !duration) return 0;
    return Math.min(duration, Math.max(0, ((clientX - box.left) / box.width) * duration));
  }

  function pick(clientX: number) {
    const time = at(clientX);
    const which = drag.current ?? (Math.abs(time - from) <= Math.abs(time - to) ? "in" : "out");
    drag.current = which;
    if (which === "in") onFrom(time);
    else onTo(time);
    onSeek(time);
  }

  const left = duration ? (from / duration) * 100 : 0;
  const right = duration ? (to / duration) * 100 : 100;
  const head = duration ? (Math.min(playhead, duration) / duration) * 100 : 0;

  return (
    <div
      ref={track}
      className="relative mt-4 h-11 touch-none"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        pick(event.clientX);
      }}
      onPointerMove={(event) => {
        if (drag.current) pick(event.clientX);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      <div className="absolute left-0 right-0 top-4 h-3 rounded-full bg-paper-2" />
      <div
        className="absolute top-4 h-3 bg-ink"
        style={{ left: `${left}%`, width: `${Math.max(0, right - left)}%` }}
      />
      <div
        className="absolute top-3 h-5 w-0.5 bg-danger"
        style={{ left: `calc(${head}% - 1px)` }}
      />
      <Thumb at={left} label="Start" />
      <Thumb at={right} label="End" />
    </div>
  );
}

function Thumb({ at, label }: { at: number; label: string }) {
  return (
    <span
      aria-hidden
      className="absolute top-2 size-7 -translate-x-1/2 rounded-full border-2 border-card bg-ink"
      style={{ left: `${at}%` }}
      title={label}
    />
  );
}
