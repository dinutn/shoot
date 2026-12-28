import { useEffect, useState } from "react";
import { getBlob } from "@/lib/take/db";
import { LIGHT_RATIOS, type LightMode, type LightRatio } from "@/lib/take/types";

const MODES: { id: LightMode; label: string }[] = [
  { id: "reference", label: "Reference" },
  { id: "studio", label: "Studio" },
  { id: "ambient", label: "Ambient" },
  { id: "natural-soft", label: "Soft" },
  { id: "natural-hard", label: "Hard" },
];

export function LightPreview({
  blobId,
  light,
  ratio,
  onPick,
  onRatio,
}: {
  blobId: string | null;
  light: LightMode;
  ratio: LightRatio;
  onPick: (light: LightMode) => void;
  onRatio: (ratio: LightRatio) => void;
}) {
  const [frames, setFrames] = useState<Partial<Record<LightMode, string>>>({});
  const [ratios, setRatios] = useState<Partial<Record<LightRatio, string>>>({});

  useEffect(() => {
    if (!blobId) {
      setFrames({});
      setRatios({});
      return;
    }
    let cancel = false;
    void getBlob(blobId).then(async (blob) => {
      if (!blob || cancel) return;
      const graded = await gradeSet(blob);
      if (!cancel) {
        setFrames(graded.modes);
        setRatios(graded.ratios);
      }
    });
    return () => {
      cancel = true;
    };
  }, [blobId]);

  if (!blobId) {
    return (
      <p className="mt-3 text-sm text-muted">
        Add a reference to preview the light on this device.
      </p>
    );
  }

  const studioSrc = ratios[ratio] ?? frames.studio;

  return (
    <div className="mt-3">
      <p className="mb-2 text-xs leading-relaxed text-faint">
        Quick preview on the reference. It is graded here, not a shoot.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {MODES.map((mode) => {
          const src = mode.id === "studio" ? studioSrc : frames[mode.id];
          const on = light === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(mode.id)}
              className={`overflow-hidden rounded-md border text-left ${on ? "border-ink" : "border-line"}`}
            >
              {src ? (
                <img src={src} alt="" className="aspect-[3/4] w-full object-cover" />
              ) : (
                <div className="aspect-[3/4] w-full bg-paper-2" />
              )}
              <span className={`block px-1.5 py-1 text-xs ${on ? "font-medium" : "text-muted"}`}>
                {mode.label}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mb-2 mt-4 text-xs leading-relaxed text-faint">
        Lighting ratios, key to fill. 1:1 is flat. 8:1 leaves the shadow side deep. Tap one to shoot
        studio light at that contrast.
      </p>
      <div className="grid grid-cols-4 gap-2">
        {LIGHT_RATIOS.map((item) => {
          const on = light === "studio" && ratio === item.id;
          const src = ratios[item.id];
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={on}
              onClick={() => onRatio(item.id)}
              className={`overflow-hidden rounded-md border text-left ${on ? "border-ink" : "border-line"}`}
            >
              {src ? (
                <img src={src} alt="" className="aspect-[3/4] w-full object-cover" />
              ) : (
                <div className="aspect-[3/4] w-full bg-paper-2" />
              )}
              <span className={`block px-1 py-1 text-xs ${on ? "font-medium" : "text-muted"}`}>
                {item.label}
                <span className="block text-[10px]">{item.note}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

async function gradeSet(blob: Blob): Promise<{
  modes: Partial<Record<LightMode, string>>;
  ratios: Partial<Record<LightRatio, string>>;
}> {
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
    const modes: Partial<Record<LightMode, string>> = {};
    const ratios: Partial<Record<LightRatio, string>> = {};
    if (!context) return { modes, ratios };
    context.drawImage(bitmap, 0, 0, width, height);
    const base = context.getImageData(0, 0, width, height);
    const paint = (mode: LightMode, ratio: LightRatio) => {
      const image = new ImageData(new Uint8ClampedArray(base.data), width, height);
      if (mode !== "reference") {
        const data = image.data;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const lit = lightAt(mode, x / width, y / height, ratio);
            const index = (y * width + x) * 4;
            for (let channel = 0; channel < 3; channel += 1) {
              let value = data[index + channel] ?? 0;
              value = value + (128 - value) * lit.flatten;
              value = value * lit.gain + lit.lift + (lit.tint[channel] ?? 0);
              data[index + channel] = value < 0 ? 0 : value > 255 ? 255 : value;
            }
          }
        }
      }
      context.putImageData(image, 0, 0);
      return canvas.toDataURL("image/jpeg", 0.68);
    };
    for (const mode of MODES) {
      if (mode.id === "studio") continue;
      modes[mode.id] = paint(mode.id, "4:1");
    }
    for (const item of LIGHT_RATIOS) {
      ratios[item.id] = paint("studio", item.id);
    }
    modes.studio = ratios["4:1"];
    return { modes, ratios };
  } finally {
    bitmap.close();
  }
}

function lightAt(
  mode: LightMode,
  x: number,
  y: number,
  ratio: LightRatio,
): { gain: number; lift: number; flatten: number; tint: number[] } {
  if (mode === "studio") {
    const fillWeight =
      ratio === "1:1" ? 0.5 : ratio === "2:1" ? 0.26 : ratio === "4:1" ? 0.13 : 0.04;
    const keyWeight = ratio === "8:1" ? 0.7 : 0.48;
    const key = Math.exp(-(((x - 0.22) ** 2 + (y - 0.16) ** 2) / 0.16));
    const fill = Math.exp(-(((x - 0.84) ** 2 + (y - 0.62) ** 2) / 0.42));
    const rim = Math.min(1, Math.abs(x - 0.5) * 1.5) * (ratio === "1:1" ? 0.04 : 0.16);
    const base = ratio === "8:1" ? 0.48 : ratio === "4:1" ? 0.68 : ratio === "2:1" ? 0.8 : 0.92;
    return {
      gain: base + key * keyWeight + fill * fillWeight + rim,
      lift: ratio === "1:1" ? 16 : ratio === "8:1" ? 0 : 8,
      flatten: ratio === "1:1" ? 0.22 : 0.04,
      tint: [8, 3, -4],
    };
  }
  if (mode === "ambient") {
    return { gain: 0.9 + (1 - y) * 0.08, lift: 16, flatten: 0.34, tint: [-4, 0, 6] };
  }
  if (mode === "natural-hard") {
    const hit = x + y * 0.15 < 0.5 ? 1 : Math.max(0, 1 - (x - 0.42) * 3.4);
    return { gain: 0.42 + hit * 0.95, lift: 0, flatten: 0, tint: [6, 2, -6] };
  }
  const soft = 1 - Math.min(1, Math.max(0, x * 0.75 + y * 0.2));
  return { gain: 0.78 + soft * 0.42, lift: 8, flatten: 0.06, tint: [5, 2, -2] };
}
