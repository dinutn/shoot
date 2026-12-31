import { useRef, useState, type PointerEvent } from "react";
import { BODY_SIZES, bustForward, type BodyForm } from "@/lib/take/types";

const LIMITS = {
  upperArm: [0.15, 0.9],
  chest: [1.1, 3.6],
  waist: [0.9, 3.2],
  hip: [1.2, 3.6],
  glute: [0.5, 2.8],
  thigh: [0.35, 1.8],
} as const;

type SizeId = keyof typeof LIMITS;

const UNIT = 46;
const TOP = 22;
const FRONT = 112;
const SIDE = 286;

function yOf(heads: number) {
  return TOP + heads * UNIT;
}

function clampSize(id: SizeId, value: number) {
  const [min, max] = LIMITS[id];
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

/** Front and side, in head-widths. Drag a handle to change that measurement. */
export function BodyFigure({
  form,
  onChange,
  editable = true,
  sex = "female",
}: {
  form: BodyForm;
  onChange: (form: BodyForm) => void;
  editable?: boolean;
  sex?: "female" | "male";
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<SizeId | null>(null);
  const [active, setActive] = useState<SizeId | null>(null);
  const bust = form.chest / 2;
  const waist = form.waist / 2;
  const hip = form.hip / 2;
  const thigh = Math.min(form.thigh, hip * 0.96);
  const arm = form.upperArm;
  const profile =
    form.bustShape === "round"
      ? { y: 2.65, drop: 0.5, tuck: 0.15 }
      : form.bustShape === "teardrop"
        ? { y: 3.35, drop: 0.12, tuck: 0.96 }
        : form.bustShape === "bell"
          ? { y: 3.3, drop: 0.1, tuck: 0.8 }
          : form.bustShape === "east-west"
            ? { y: 2.75, drop: 0.28, tuck: 0.35 }
            : form.bustShape === "slender"
              ? { y: 2.8, drop: 0.3, tuck: 0.22 }
              : { y: 2.95, drop: 0.36, tuck: 0.55 };
  const forward = Math.min(1.85, bustForward(form.bustShape, form.cup) ?? Math.min(0.5, form.chest * 0.16));
  const bustY = profile.y;
  const back = form.glute;
  const leg = Math.min(form.thigh, back);

  function pointerX(event: PointerEvent) {
    const svg = svgRef.current;
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    if (!box.width) return null;
    return ((event.clientX - box.left) / box.width) * 380;
  }

  function apply(id: SizeId, x: number) {
    const fromFront = (x - FRONT) / UNIT;
    const fromSide = (x - SIDE) / UNIT;
    const value =
      id === "chest" || id === "waist" || id === "hip"
        ? fromFront * 2
        : id === "thigh"
          ? hip - fromFront
          : id === "upperArm"
            ? fromFront - bust
            : fromSide;
    const next = clampSize(id, value);
    if (next === form[id]) return;
    onChange({
      ...form,
      [id]: next,
      estimated: form.estimated.filter((item) => item !== id),
    });
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const id = drag.current;
    if (!id) return;
    const x = pointerX(event);
    if (x == null) return;
    apply(id, x);
  }

  function nudge(id: SizeId, by: number) {
    const next = clampSize(id, form[id] + by);
    if (next === form[id]) return;
    onChange({
      ...form,
      [id]: next,
      estimated: form.estimated.filter((item) => item !== id),
    });
  }

  const front = [
    [0, 0.02],
    [0.46, 0.08],
    [0.5, 0.62],
    [0.4, 1.12],
    [0.18, 1.34],
    [bust + 0.04, 1.62],
    [bust, 2.2],
    [bust, bustY],
    [waist, 3.95],
    [hip, 5.05],
    [0.05, 5.42],
    [-0.05, 5.42],
    [-hip, 5.05],
    [-waist, 3.95],
    [-bust, bustY],
    [-bust, 2.2],
    [-(bust + 0.04), 1.62],
    [-0.18, 1.34],
    [-0.4, 1.12],
    [-0.5, 0.62],
    [-0.46, 0.08],
  ] as const;

  const side = [
    [0, 0.02],
    [-0.48, 0.2],
    [-0.5, 0.7],
    [-0.28, 1.2],
    [-forward * 0.3, 1.65],
    [-forward, bustY],
    [-forward * profile.tuck, bustY + profile.drop],
    [-waist * 0.16, 3.95],
    [-hip * 0.12, 5.05],
    [-leg * 0.42, 5.45],
    [-leg * 0.32, 8.05],
    [leg * 0.5, 8.05],
    [back * 0.72, 5.45],
    [back, 4.7],
    [back * 0.55, 3.9],
    [0.42, 2.4],
    [0.38, 1.6],
    [0.46, 0.7],
    [0.2, 0.08],
  ] as const;

  const handles: { id: SizeId; x: number; y: number; label: string }[] = [
    { id: "upperArm", x: FRONT + (bust + arm) * UNIT, y: yOf(2.9), label: "Arm" },
    { id: "chest", x: FRONT + bust * UNIT, y: yOf(bustY), label: "Bust" },
    { id: "waist", x: FRONT + waist * UNIT, y: yOf(3.95), label: "Waist" },
    { id: "hip", x: FRONT + hip * UNIT, y: yOf(5.05), label: "Hip" },
    { id: "thigh", x: FRONT + (hip - thigh) * UNIT, y: yOf(6.6), label: "Thigh" },
    { id: "glute", x: SIDE + back * UNIT, y: yOf(4.7), label: "Glute" },
  ];

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 380 ${yOf(8.45)}`}
      className="w-full touch-none select-none"
      role="group"
      aria-label="Body measurements, front and side"
      onPointerMove={move}
      onPointerUp={() => {
        drag.current = null;
        setActive(null);
      }}
      onPointerLeave={() => {
        drag.current = null;
        setActive(null);
      }}
    >
      <text x={FRONT} y={16} textAnchor="middle" fontSize="13" fontWeight="600" fill="#1c1915">
        Front
      </text>
      <text x={SIDE} y={16} textAnchor="middle" fontSize="13" fontWeight="600" fill="#1c1915">
        Side
      </text>
      <Figure cx={FRONT} points={front} />
      {([-1, 1] as const).map((dir) => (
        <g key={dir}>
          <Figure
            cx={FRONT}
            points={[
              [dir * (bust + 0.03), 1.72],
              [dir * (bust + arm), 1.78],
              [dir * (bust + arm) * 0.98, 4.15],
              [dir * (bust + 0.03), 4.15],
            ]}
          />
          <Figure
            cx={FRONT}
            points={[
              [dir * Math.max(0.05, hip - thigh), 5.38],
              [dir * hip, 5.38],
              [dir * hip * 0.86, 8.05],
              [dir * Math.max(0.05, hip - thigh) * 0.7, 8.05],
            ]}
          />
        </g>
      ))}
      <Figure cx={SIDE} points={side} />
      {handles.map((handle) => {
        const [min, max] = LIMITS[handle.id];
        const name =
          handle.id === "chest" && sex === "male"
            ? "Chest"
            : (BODY_SIZES.find((item) => item.id === handle.id)?.label ?? handle.label);
        return (
          <g key={handle.id}>
            <line
              x1={handle.id === "glute" ? SIDE : FRONT}
              y1={handle.y}
              x2={handle.x}
              y2={handle.y}
              stroke="#8a847a"
              strokeDasharray="3 3"
            />
            <text
              x={handle.id === "glute" ? handle.x + 14 : Math.min(handle.x + 12, 168)}
              y={handle.y + 4}
              fontSize="11"
              fill="#5c574e"
            >
              {handle.label} {form[handle.id].toFixed(2)}
            </text>
            <circle
              cx={handle.x}
              cy={handle.y}
              r={active === handle.id ? 9 : 7}
              fill="#fff"
              stroke="#1c1915"
              strokeWidth="2"
              role="slider"
              tabIndex={0}
              aria-label={`${name}, ${form[handle.id].toFixed(2)} head-widths`}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={form[handle.id]}
              className={editable ? "cursor-ew-resize" : ""}
              onPointerDown={(event) => {
                if (!editable) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = handle.id;
                setActive(handle.id);
              }}
              onKeyDown={(event) => {
                if (!editable) return;
                const step = event.shiftKey ? 0.1 : 0.02;
                if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                  event.preventDefault();
                  nudge(handle.id, step);
                }
                if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                  event.preventDefault();
                  nudge(handle.id, -step);
                }
              }}
            />
          </g>
        );
      })}
    </svg>
  );
}

function Figure({ cx, points }: { cx: number; points: readonly (readonly [number, number])[] }) {
  const d = points
    .map(([x, heads], index) => `${index === 0 ? "M" : "L"} ${cx + x * UNIT} ${yOf(heads)}`)
    .join(" ");
  return <path d={`${d} Z`} fill="#1c1915" />;
}
