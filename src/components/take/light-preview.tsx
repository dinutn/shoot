import { useEffect, useState } from "react";
import { Choice } from "@/components/take/parts";
import { getBlob } from "@/lib/take/db";
import {
  LIGHT_PATTERNS,
  LIGHT_RATIOS,
  TIMES_OF_DAY,
  type LightMode,
  type LightPattern,
  type LightRatio,
  type NaturalLight,
  type TimeOfDay,
} from "@/lib/take/types";

export function LightPreview({
  blobId,
  light,
  ratio,
  pattern,
  time,
  naturalLight,
  onLight,
  onRatio,
  onPattern,
  onTime,
  onNatural,
}: {
  blobId: string | null;
  light: LightMode;
  ratio: LightRatio;
  pattern: LightPattern;
  time: TimeOfDay;
  naturalLight: NaturalLight;
  onLight: (light: LightMode) => void;
  onRatio: (ratio: LightRatio) => void;
  onPattern: (pattern: LightPattern) => void;
  onTime: (time: TimeOfDay) => void;
  onNatural: (naturalLight: NaturalLight) => void;
}) {
  const [preview, setPreview] = useState("");

  useEffect(() => {
    if (!blobId || light === "reference") {
      setPreview("");
      return;
    }
    let cancel = false;
    void getBlob(blobId).then(async (blob) => {
      if (!blob || cancel) return;
      const graded = await gradeOne(blob, light, ratio, pattern, time, naturalLight);
      if (!cancel) setPreview(graded);
    });
    return () => {
      cancel = true;
    };
  }, [blobId, light, ratio, pattern, time, naturalLight]);

  return (
    <div className="grid gap-5">
      <div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["reference", "Reference"],
              ["studio", "Studio"],
              ["natural", "Natural"],
            ] as const
          ).map(([id, label]) => (
            <Choice key={id} on={light === id} onClick={() => onLight(id)}>
              {label}
            </Choice>
          ))}
        </div>
        <p className="mt-2 text-[13px] leading-[18px] text-muted">
          {light === "studio"
            ? "A softbox. 1:1 is even. 1:8 leaves the shadow side deep. The name is where the box sits."
            : light === "natural"
              ? "Daylight. Pick the hour, then hard sun or cloud."
              : "The light stays the light in the reference."}
        </p>
      </div>
      {light === "studio" ? (
        <>
          <div>
            <p className="text-sm font-medium">Softbox ratio</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {LIGHT_RATIOS.map((item) => (
                <Choice key={item.id} on={ratio === item.id} onClick={() => onRatio(item.id)}>
                  {item.label}
                </Choice>
              ))}
            </div>
          </div>
          <div>
            <p className="text-sm font-medium">Pattern</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {LIGHT_PATTERNS.map((item) => (
                <Choice key={item.id} on={pattern === item.id} onClick={() => onPattern(item.id)}>
                  {item.label}
                </Choice>
              ))}
            </div>
          </div>
        </>
      ) : null}
      {light === "natural" ? (
        <>
          <div>
            <p className="text-sm font-medium">Time of day</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {TIMES_OF_DAY.map((item) => (
                <Choice key={item.id} on={time === item.id} onClick={() => onTime(item.id)}>
                  {item.label}
                </Choice>
              ))}
            </div>
          </div>
          <div>
            <p className="text-sm font-medium">Sun</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Choice on={naturalLight === "hard"} onClick={() => onNatural("hard")}>
                Hard
              </Choice>
              <Choice on={naturalLight === "overcast"} onClick={() => onNatural("overcast")}>
                Overcast
              </Choice>
            </div>
          </div>
        </>
      ) : null}
      {preview ? (
        <img src={preview} alt="" className="aspect-[3/4] w-full max-w-48 rounded-md object-cover" />
      ) : null}
    </div>
  );
}

async function gradeOne(
  blob: Blob,
  light: LightMode,
  ratio: LightRatio,
  pattern: LightPattern,
  time: TimeOfDay,
  naturalLight: NaturalLight,
): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    const edge = 220;
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return "";
    context.drawImage(bitmap, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    const data = image.data;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const lit = shade(light, x / width, y / height, ratio, pattern, time, naturalLight);
        const index = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          let value = data[index + channel] ?? 0;
          value = value + (128 - value) * lit.flatten;
          value = value * lit.gain + lit.lift + (lit.tint[channel] ?? 0);
          data[index + channel] = value < 0 ? 0 : value > 255 ? 255 : value;
        }
      }
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.68);
  } finally {
    bitmap.close();
  }
}

function shade(
  light: LightMode,
  x: number,
  y: number,
  ratio: LightRatio,
  pattern: LightPattern,
  time: TimeOfDay,
  naturalLight: NaturalLight,
): { gain: number; lift: number; flatten: number; tint: number[] } {
  if (light === "studio") {
    const fill = ratio === "1:1" ? 0.82 : ratio === "1:2" ? 0.5 : ratio === "1:4" ? 0.28 : 0.1;
    const key =
      pattern === "butterfly"
        ? { x: 0.5, y: 0.02, spread: 0.2 }
        : pattern === "rembrandt"
          ? { x: 0.16, y: 0.14, spread: 0.12 }
          : pattern === "split"
            ? { x: 0, y: 0.45, spread: 0.07 }
            : pattern === "front"
              ? { x: 0.5, y: 0.38, spread: 0.32 }
              : { x: 0.28, y: 0.18, spread: 0.15 };
    const hit = Math.exp(-(((x - key.x) ** 2 + (y - key.y) ** 2) / key.spread));
    return {
      gain: 0.55 + hit * (pattern === "front" ? 0.35 : 0.7) + (1 - hit) * fill * 0.45,
      lift: ratio === "1:1" ? 14 : ratio === "1:8" ? 0 : 6,
      flatten: pattern === "front" || ratio === "1:1" ? 0.2 : 0.04,
      tint: [8, 3, -4],
    };
  }
  const hour =
    time === "dawn"
      ? { x: 0.12, y: 0.78, tint: [16, 6, 14], gain: 0.72 }
      : time === "morning"
        ? { x: 0.1, y: 0.32, tint: [10, 4, -2], gain: 1 }
        : time === "noon"
          ? { x: 0.5, y: 0, tint: [2, 2, -4], gain: 1.12 }
          : time === "golden"
            ? { x: 0.88, y: 0.74, tint: [26, 8, -14], gain: 1.04 }
            : time === "dusk"
              ? { x: 0.18, y: 0.82, tint: [-10, -2, 18], gain: 0.58 }
              : time === "night"
                ? { x: 0.72, y: 0.5, tint: [6, 0, -8], gain: 0.38 }
                : { x: 0.86, y: 0.42, tint: [14, 5, -6], gain: 1.02 };
  const hard = naturalLight === "hard";
  const spread = hard ? 0.08 : 0.4;
  const hit = Math.exp(-(((x - hour.x) ** 2 + (y - hour.y) ** 2) / spread));
  return {
    gain: hour.gain * (hard ? 0.45 + hit * 0.9 : 0.82 + hit * 0.18),
    lift: hard ? 0 : 12,
    flatten: hard ? 0 : 0.28,
    tint: hour.tint,
  };
}
