import { useNavigate } from "@tanstack/react-router";
import { Choice } from "@/components/take/parts";
import { useClips } from "@/lib/take/clip-watch";
import { useKind, type Kind } from "@/lib/take/current";

/** Edit holds photos and clips. This moves between them once there is a clip. */
export function KindSwitch({ kind }: { kind: Kind }) {
  const navigate = useNavigate();
  const clips = useClips();
  if (kind === "photo" && !clips.length) return null;
  return (
    <div className="mb-5 grid max-w-xl grid-cols-2 gap-2">
      <Choice
        explore
        on={kind === "photo"}
        onClick={() => {
          useKind.getState().use("photo");
          void navigate({ to: "/edit" });
        }}
      >
        Photos
      </Choice>
      <Choice explore on={kind === "clip"} onClick={() => void navigate({ to: "/clips" })}>
        Clips
      </Choice>
    </div>
  );
}
