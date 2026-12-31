import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { getBlob } from "@/lib/take/db";
import { prepareFace } from "@/lib/take/functions";
import { blobToDataUrl, cropImage, dataUrlToBlob, fileToJpegBlob } from "@/lib/take/images";
import { errorWords, refreshUsage } from "@/lib/take/usage";

type Crop = { x: number; y: number; w: number; h: number };
type Corner = "nw" | "ne" | "sw" | "se";
type Mode = "move" | Corner;

const MIN = 0.08;

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function nextCrop(
  mode: Mode,
  origin: Crop,
  dx: number,
  dy: number,
  point: { x: number; y: number },
): Crop {
  if (mode === "move") {
    return {
      w: origin.w,
      h: origin.h,
      x: clamp(origin.x + dx, 0, 1 - origin.w),
      y: clamp(origin.y + dy, 0, 1 - origin.h),
    };
  }
  if (mode === "se") {
    const x2 = clamp(point.x, origin.x + MIN, 1);
    const y2 = clamp(point.y, origin.y + MIN, 1);
    return { x: origin.x, y: origin.y, w: x2 - origin.x, h: y2 - origin.y };
  }
  if (mode === "nw") {
    const x1 = clamp(point.x, 0, origin.x + origin.w - MIN);
    const y1 = clamp(point.y, 0, origin.y + origin.h - MIN);
    return { x: x1, y: y1, w: origin.x + origin.w - x1, h: origin.y + origin.h - y1 };
  }
  if (mode === "ne") {
    const x2 = clamp(point.x, origin.x + MIN, 1);
    const y1 = clamp(point.y, 0, origin.y + origin.h - MIN);
    return { x: origin.x, y: y1, w: x2 - origin.x, h: origin.y + origin.h - y1 };
  }
  const x1 = clamp(point.x, 0, origin.x + origin.w - MIN);
  const y2 = clamp(point.y, origin.y + MIN, 1);
  return { x: x1, y: origin.y, w: origin.x + origin.w - x1, h: y2 - origin.y };
}

const CORNERS: { id: Corner; label: string; className: string }[] = [
  { id: "nw", label: "Top left", className: "left-0 top-0 -translate-x-1/2 -translate-y-1/2" },
  { id: "ne", label: "Top right", className: "right-0 top-0 translate-x-1/2 -translate-y-1/2" },
  { id: "sw", label: "Bottom left", className: "bottom-0 left-0 -translate-x-1/2 translate-y-1/2" },
  {
    id: "se",
    label: "Bottom right",
    className: "bottom-0 right-0 translate-x-1/2 translate-y-1/2",
  },
];

/** Narrower than this, a face loses the detail that makes it look like the person. */
const SMALL = 300;

const ASPECTS = [
  ["1:1", 1],
  ["3:4", 3 / 4],
  ["4:3", 4 / 3],
  ["2:3", 2 / 3],
  ["3:2", 3 / 2],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
] as const;

function nearestAspect(width: number, height: number): (typeof ASPECTS)[number][0] {
  const ratio = width / Math.max(1, height);
  return ASPECTS.reduce((best, item) =>
    Math.abs(item[1] - ratio) < Math.abs(best[1] - ratio) ? item : best,
  )[0];
}

/** Full-screen crop for one picture. Drag the box or a corner, then keep it. */
export function CropScreen({
  blobId,
  title = "Crop this reference",
  hint,
  prepare = false,
  onCancel,
  onSave,
}: {
  blobId: string;
  title?: string;
  hint?: string;
  /** Face photos can be made sharper or cleaned before they are kept. */
  prepare?: boolean;
  onCancel: () => void;
  onSave: (blob: Blob) => Promise<void>;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: Mode; x: number; y: number; crop: Crop } | null>(null);
  const [source, setSource] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, w: 1, h: 1 });
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<"" | "crop" | "upscale" | "clean">("");
  const [error, setError] = useState("");

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [onCancel, busy]);

  useEffect(() => {
    let cancel = false;
    void getBlob(blobId).then((blob) => {
      if (cancel) return;
      if (!blob) setError("That picture is missing.");
      else setSource(blob);
    });
    return () => {
      cancel = true;
    };
  }, [blobId]);

  useEffect(() => {
    if (!source) return;
    const objectUrl = URL.createObjectURL(source);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [source]);

  function point(event: { clientX: number; clientY: number }) {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || rect.width < 1 || rect.height < 1) return { x: 0, y: 0 };
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }

  function start(mode: Mode, event: ReactPointerEvent) {
    if (busy) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = point(event);
    drag.current = { mode, x: at.x, y: at.y, crop };
  }

  function move(event: ReactPointerEvent) {
    const current = drag.current;
    if (!current) return;
    const at = point(event);
    setCrop(nextCrop(current.mode, current.crop, at.x - current.x, at.y - current.y, at));
  }

  function stop() {
    drag.current = null;
  }

  async function apply() {
    if (!source) return;
    setBusy(true);
    setTask("crop");
    setError("");
    try {
      await onSave(await cropImage(source, crop));
    } catch (err) {
      setError(errorWords(err, "Couldn’t crop that photo."));
      setBusy(false);
      setTask("");
    }
  }

  async function preparePart(mode: "upscale" | "clean") {
    if (!source) return;
    setBusy(true);
    setTask(mode);
    setError("");
    try {
      const part = await cropImage(source, crop);
      const bitmap = await createImageBitmap(part);
      const aspect = nearestAspect(bitmap.width, bitmap.height);
      bitmap.close();
      let jpeg = await fileToJpegBlob(part, 1280, 0.84);
      let image = await blobToDataUrl(jpeg);
      if (image.length > 1_800_000) {
        jpeg = await fileToJpegBlob(part, 960, 0.72);
        image = await blobToDataUrl(jpeg);
      }
      const result = await prepareFace({ data: { image, mode, aspect } });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSource(dataUrlToBlob(result.dataUrl));
      setCrop({ x: 0, y: 0, w: 1, h: 1 });
    } catch (err) {
      setError(errorWords(err, mode === "upscale" ? "Couldn’t upscale that photo." : "Couldn’t clean that photo."));
    } finally {
      void refreshUsage();
      setBusy(false);
      setTask("");
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex flex-col justify-center gap-3 bg-ink px-[18px] text-card"
    >
      <div className="mx-auto flex w-full max-w-xl items-center justify-between">
        <span className="text-base font-semibold">{title}</span>
        <button type="button" className="min-h-11 px-2 text-sm font-semibold" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="mx-auto flex h-[62vh] w-full max-w-xl items-center justify-center">
        {url ? (
          <div ref={frame} className="relative inline-block max-h-full max-w-full touch-none">
            <img
              src={url}
              alt="Picture to crop"
              onLoad={(event) => setWidth(event.currentTarget.naturalWidth)}
              className="max-h-[62vh] max-w-full select-none"
              draggable={false}
            />
            {/* The shade stays on the picture, so the buttons below it keep their colour. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden"
            >
              <div
                className="absolute"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                  boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                }}
              />
            </div>
            <div
              className="absolute border-2 border-white"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
              }}
              onPointerDown={(event) => start("move", event)}
              onPointerMove={move}
              onPointerUp={stop}
              onPointerCancel={stop}
            >
              <div className="pointer-events-none absolute inset-0">
                <span className="absolute inset-y-0 left-1/3 w-px bg-white/50" />
                <span className="absolute inset-y-0 left-2/3 w-px bg-white/50" />
                <span className="absolute inset-x-0 top-1/3 h-px bg-white/50" />
                <span className="absolute inset-x-0 top-2/3 h-px bg-white/50" />
              </div>
              {CORNERS.map((corner) => (
                <button
                  key={corner.id}
                  type="button"
                  aria-label={corner.label}
                  className={`absolute flex size-11 items-center justify-center ${corner.className}`}
                  onPointerDown={(event) => start(corner.id, event)}
                  onPointerMove={move}
                  onPointerUp={stop}
                  onPointerCancel={stop}
                >
                  <span className="size-4 rounded-full border-2 border-ink bg-white" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm">Opening the photo…</p>
        )}
      </div>
      {hint ? (
        <p
          role="status"
          className="mx-auto w-full max-w-xl text-[13px] leading-[18px] text-[#d6d6d6]"
        >
          {width && width * crop.w < SMALL
            ? "This part is small, so it may look less like them. Use a closer photo if you have one."
            : prepare
              ? `${hint} Upscale makes a sharper copy. Clean up removes blur and noise. The face stays the same.`
              : hint}
        </p>
      ) : null}
      {error ? (
        <p className="mx-auto w-full max-w-xl text-sm font-semibold text-danger">{error}</p>
      ) : null}
      {prepare ? (
        <div className="mx-auto grid w-full max-w-xl grid-cols-2 gap-2">
          <button
            type="button"
            className="min-h-12 rounded-md border border-card text-[15px] font-semibold disabled:opacity-50"
            disabled={!url || busy}
            onClick={() => void preparePart("upscale")}
          >
            {task === "upscale" ? "Upscaling" : "Upscale"}
          </button>
          <button
            type="button"
            className="min-h-12 rounded-md border border-card text-[15px] font-semibold disabled:opacity-50"
            disabled={!url || busy}
            onClick={() => void preparePart("clean")}
          >
            {task === "clean" ? "Cleaning up" : "Clean up"}
          </button>
        </div>
      ) : null}
      <div className="mx-auto grid w-full max-w-xl grid-cols-2 gap-2">
        <button
          type="button"
          className="min-h-12 rounded-md border border-card text-[15px] font-semibold"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="min-h-12 rounded-md bg-card text-[15px] font-semibold text-ink disabled:opacity-50"
          disabled={!url || busy}
          onClick={() => void apply()}
        >
          {task === "crop" ? "Saving" : prepare ? "Save" : "Use crop"}
        </button>
      </div>
    </div>,
    document.body,
  );
}
