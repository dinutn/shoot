import { Choice } from "@/components/take/parts";
import {
  APERTURES,
  LENSES,
  SHOTS,
  type ApertureStop,
  type FramingMode,
  type LensMm,
  type ShotId,
} from "@/lib/take/types";

export function CameraPick({
  framing,
  shot,
  lens,
  aperture,
  onFraming,
  onShot,
  onLens,
  onAperture,
}: {
  framing: FramingMode;
  shot: ShotId;
  lens: LensMm | null;
  aperture: ApertureStop | null;
  onFraming: (framing: FramingMode) => void;
  onShot: (shot: ShotId) => void;
  onLens: (lens: LensMm | null) => void;
  onAperture: (aperture: ApertureStop | null) => void;
}) {
  return (
    <div className="grid gap-5">
      <div>
        <p className="text-sm font-medium">Framing</p>
        <p className="mt-1 text-[13px] leading-[18px] text-muted">
          Reference keeps the crop in the picture. Professional uses a set shot. Amateur is a
          handheld crop.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {(
            [
              ["reference", "Reference"],
              ["professional", "Professional"],
              ["amateur", "Amateur"],
            ] as const
          ).map(([id, label]) => (
            <Choice key={id} on={framing === id} onClick={() => onFraming(id)}>
              {label}
            </Choice>
          ))}
        </div>
        {framing === "professional" ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {SHOTS.map((item) => (
              <Choice key={item.id} on={shot === item.id} onClick={() => onShot(item.id)}>
                {item.label}
              </Choice>
            ))}
          </div>
        ) : null}
      </div>
      <div>
        <p className="text-sm font-medium">Lens</p>
        <p className="mt-1 text-[13px] leading-[18px] text-muted">Full-frame focal length.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Choice on={lens == null} onClick={() => onLens(null)}>
            Reference
          </Choice>
          {LENSES.map((mm) => (
            <Choice key={mm} on={lens === mm} onClick={() => onLens(mm)}>
              {mm}mm
            </Choice>
          ))}
        </div>
      </div>
      <div>
        <p className="text-sm font-medium">Aperture</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Choice on={aperture == null} onClick={() => onAperture(null)}>
            Reference
          </Choice>
          {APERTURES.map((stop) => (
            <Choice key={stop} on={aperture === stop} onClick={() => onAperture(stop)}>
              f/{stop}
            </Choice>
          ))}
        </div>
      </div>
    </div>
  );
}
