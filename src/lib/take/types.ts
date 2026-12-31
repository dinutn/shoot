export const ASPECTS = [
  { id: "1:1", label: "Square" },
  { id: "3:4", label: "Portrait" },
  { id: "9:16", label: "Story" },
] as const;

export type AspectId = (typeof ASPECTS)[number]["id"];

export type FaceReading = {
  shape: string;
  eyes: string;
  brows: string;
  nose: string;
  lips: string;
  skin: string;
  marks: string;
};

export type HairReading = {
  type: string;
  length: string;
  color: string;
  texture: string;
  style: string;
};

export type BodyForm = {
  upperArm: number;
  chest: number;
  waist: number;
  hip: number;
  glute: number;
  thigh: number;
  /** Silhouette of the bust, such as round or teardrop. Empty until it is set. */
  bustShape: string;
  /** Clothing cup that matches the volume. Empty until it is set. */
  cup: string;
  /** Clothed glute silhouette. The choices depend on whether the model is male or female. */
  gluteShape: string;
  sideMeasured: boolean;
  /** Sizes no photo showed clearly, so they are a judgement and not a reading. */
  estimated: string[];
};

export const BUST_SHAPES = ["round", "teardrop", "bell", "east-west", "slender", "asymmetric"] as const;
export const CUP_SIZES = ["AA", "A", "B", "C", "D", "DD", "E", "F", "G", "H"] as const;
export const FEMALE_GLUTE_SHAPES = ["round", "heart", "square", "inverted"] as const;
export const MALE_GLUTE_SHAPES = ["flat", "square", "round", "athletic"] as const;
export type ModelSex = "female" | "male";
export type ModelOrigin = "ai" | "real";
export type ShapeMode = "detected" | "chosen" | "custom";

export function modelSex(value: unknown): ModelSex {
  return value === "male" ? "male" : "female";
}

export function gluteShapes(sex: ModelSex): readonly string[] {
  return sex === "male" ? MALE_GLUTE_SHAPES : FEMALE_GLUTE_SHAPES;
}

function listed(value: unknown, options: readonly string[]): string {
  if (typeof value !== "string") return "";
  const text = value
    .trim()
    .toLowerCase()
    .replace(/cup/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .replace("tear-drop", "teardrop")
    .replace("peardrop", "teardrop")
    .replace("pear-drop", "teardrop")
    .replace("pear", "teardrop")
    .replace("eastwest", "east-west");
  return options.find((item) => item.toLowerCase() === text) ?? "";
}

function ratio(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return Math.round(number * 100) / 100;
}

function firstRatio(raw: Record<string, unknown>, keys: string[], min: number, max: number): number | null {
  for (const key of keys) {
    const found = ratio(raw[key], min, max);
    if (found != null) return found;
  }
  return null;
}

export const BODY_SIZES = [
  { id: "upperArm", label: "Upper arm" },
  { id: "chest", label: "Bust" },
  { id: "waist", label: "Waist" },
  { id: "hip", label: "Hip" },
  { id: "glute", label: "Glute" },
  { id: "thigh", label: "Thighs" },
] as const;

export function readBodyForm(value: unknown): BodyForm | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const upperArm = firstRatio(raw, ["upperArm", "arm"], 0.15, 0.9);
  const chest = firstRatio(raw, ["chest", "bust"], 1.1, 3.6);
  const waist = firstRatio(raw, ["waist"], 0.9, 3.2);
  const hip = firstRatio(raw, ["hip"], 1.2, 3.6);
  const glute = firstRatio(raw, ["glute", "seatDepth"], 0.5, 2.8);
  const thigh = firstRatio(raw, ["thigh", "thighs"], 0.35, 1.8);
  if (upperArm == null || chest == null || waist == null || hip == null || glute == null || thigh == null) return null;
  return {
    upperArm,
    chest,
    waist,
    hip,
    glute,
    thigh,
    bustShape: listed(raw.bustShape, BUST_SHAPES),
    cup: listed(raw.cup, CUP_SIZES),
    gluteShape: listed(raw.gluteShape, [...FEMALE_GLUTE_SHAPES, ...MALE_GLUTE_SHAPES]),
    sideMeasured: raw.sideMeasured === true,
    estimated: Array.isArray(raw.estimated)
      ? BODY_SIZES.map((size) => size.id).filter((id) => (raw.estimated as unknown[]).includes(id))
      : [],
  };
}

/** A new photo reading must not replace a bust shape, cup, or glute shape already set. */
export function mergeBodyForm(previous: BodyForm | null | undefined, next: BodyForm | null): BodyForm | null {
  if (!next) return previous ?? null;
  if (!previous) return next;
  return {
    ...next,
    bustShape: previous.bustShape || next.bustShape,
    cup: previous.cup || next.cup,
    gluteShape: previous.gluteShape || next.gluteShape,
  };
}

/** US fitting: inches the full bust is larger than the underbust. One cup is one inch, except AA. */
const CUP_INCHES: Record<string, number> = {
  AA: 0.5,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  DD: 5,
  E: 6,
  F: 7,
  G: 8,
  H: 9,
};

const CUP_ORDER = ["AA", "A", "B", "C", "D", "DD", "E", "F", "G", "H"] as const;

/** The name shown for a bust shape. Pear is stored as teardrop. */
export function bustShapeLabel(shape: string): string {
  return shape === "teardrop" ? "pear" : shape;
}

/** Inches the full bust measures over the underbust, for this cup. */
export function cupInches(cup: string): number | null {
  return CUP_INCHES[cup.trim().toUpperCase()] ?? null;
}

/** The three bust measures, for the screen and for gallery. */
export function bustMeasureLine(form: { chest: number; bustShape: string; cup: string }): string {
  const model = bustSolve(form.chest, form.bustShape, form.cup);
  if (!model) return "";
  return `${model.shape}, cup ${model.cup}. W=${fixed(model.width)} C=${fixed(model.inches)} P=${fixed(model.forward)} A=${fixed(model.apex)} Ru=${fixed(model.ru)} Rl=${fixed(model.rl)} S=${fixed(model.side)}`;
}

const BUST_GEOMETRY: Record<string, { name: string; apex: number; gap: number; upper: number; depth: number; ru: number; rl: number }> = {
  round: { name: "round", apex: 0.5, gap: 0.46, upper: 0.5, depth: 1, ru: 0.5, rl: 0.5 },
  teardrop: { name: "pear", apex: 0.72, gap: 0.44, upper: 0.32, depth: 1, ru: 0.72, rl: 0.28 },
  bell: { name: "bell", apex: 0.82, gap: 0.58, upper: 0.28, depth: 1, ru: 0.78, rl: 0.18 },
  "east-west": { name: "east-west", apex: 0.48, gap: 0.72, upper: 0.5, depth: 0.62, ru: 0.48, rl: 0.48 },
  slender: { name: "slender", apex: 0.55, gap: 0.36, upper: 0.5, depth: 0.62, ru: 0.4, rl: 0.4 },
  asymmetric: { name: "asymmetric", apex: 0.5, gap: 0.46, upper: 0.5, depth: 1, ru: 0.5, rl: 0.5 },
};

/** Side-view depth for the body diagram. Same numbers the prompt uses. */
export type BustModel = {
  shape: string;
  cup: string;
  /** Front width, in head-widths. */
  width: number;
  /** Inches the full bust is over the underbust. */
  inches: number;
  /** How far the fullest point projects, in head-widths. */
  forward: number;
  /** 0 is the top of the breast, 1 is the bottom. */
  apex: number;
  /** Distance between the two fullest points, as a fraction of the width. */
  gap: number;
  /** Share of the volume above the apex. */
  upper: number;
  lower: number;
  depth: number;
  /** Radius of the curve above the fullest line. */
  ru: number;
  /** Radius of the curve below the fullest line. */
  rl: number;
  smallerCup: string;
  smallerInches: number | null;
  largerCup: string;
  largerInches: number | null;
  /** Extra projection on her own left side, in head-widths. Zero unless asymmetric. */
  side: number;
};

/** One calculation for a shape and a cup. The diagram, the prompt, and the screen all use this. */
export function bustSolve(chest: number, shape?: string, cup?: string): BustModel | null {
  const geo = BUST_GEOMETRY[shape?.trim().toLowerCase() ?? ""];
  const size = cup?.trim().toUpperCase() ?? "";
  const inches = cupInches(size);
  if (!geo || inches == null || !Number.isFinite(chest)) return null;
  const index = CUP_ORDER.indexOf(size as (typeof CUP_ORDER)[number]);
  const smallerCup = index > 0 ? CUP_ORDER[index - 1] : "";
  const largerCup = index >= 0 && index < CUP_ORDER.length - 1 ? CUP_ORDER[index + 1] : "";
  return {
    shape: geo.name,
    cup: size,
    width: Math.round(chest * 100) / 100,
    inches,
    forward: Math.round(inches * 0.28 * geo.depth * 100) / 100,
    apex: geo.apex,
    gap: geo.gap,
    upper: geo.upper,
    lower: Math.round((1 - geo.upper) * 100) / 100,
    depth: geo.depth,
    ru: geo.ru,
    rl: geo.rl,
    smallerCup,
    smallerInches: smallerCup ? cupInches(smallerCup) : null,
    largerCup,
    largerInches: largerCup ? cupInches(largerCup) : null,
    side: geo.name === "asymmetric" ? Math.round(0.28 * geo.depth * 100) / 100 : 0,
  };
}

export function bustForward(shape: string, cup: string): number | null {
  return bustSolve(1, shape, cup)?.forward ?? null;
}

function fixed(value: number): string {
  return value.toFixed(2);
}

/** The bust as one equation. The same shape and cup always print the same line. */
export function bustMath(chest: number, shape?: string, cup?: string): string {
  const model = bustSolve(chest, shape, cup);
  if (!model) return "";
  return `Bust equation. W is width in head-widths. C is inches over the band. P is projection in head-widths, and P = C × 0.28 × D. The curve is max(0, 1 - ((t - A) / R)^2). t is 0 at the top and 1 at the hem. R is Ru above A and Rl below A. Asymmetry is a second copy of that curve, on her body, not on the camera. Her own left side, the side of her left arm, is zL(t) = (P + S) × curve. Her own right side is zR(t) = P × curve. S = 0 means the sides match. S = 0.28 means her left projects one inch, one cup, more than her right. That side of her body stays larger in every photograph, including when she turns or the camera moves. Do not swap the sides, do not follow the viewer's left, and do not even them. W=${fixed(model.width)} C=${fixed(model.inches)} P=${fixed(model.forward)} D=${fixed(model.depth)} A=${fixed(model.apex)} Ru=${fixed(model.ru)} Rl=${fixed(model.rl)} G=${fixed(model.gap)} S=${fixed(model.side)} Use both curves exactly. The costume covers the chest.`;
}

const SHAPE_LOOK: Record<string, string> = {
  round:
    "The fullest line of the clothed bust sits halfway down. The curve above that line equals the curve below it. The two fullest points sit a moderate distance apart.",
  pear: "The fullest line sits low, about three quarters of the way down. The top of the bust is smaller and the bottom is fuller.",
  bell: "The fullest line sits near the underbust band. Most of the volume is at the bottom. The top is narrow and the bottom is wide.",
  "east-west":
    "The two fullest points sit far apart, toward the sides of the chest. The front is wide and the projection is shallow.",
  slender: "The bust is narrow. The two fullest points sit close together. The projection is shallow.",
  asymmetric:
    "The shape is round, but her own left side projects further than her own right side. The left side of her body stays larger when she turns.",
};

/** The numbers only, short enough to stay the last word on the bust. */
export function bustValues(chest: number, shape?: string, cup?: string): string {
  const model = bustSolve(chest, shape, cup);
  if (!model) return "";
  const apart = (model.gap * model.width).toFixed(2);
  const down = Math.round(model.apex * 100);
  return `Bust values. Shape ${model.shape}. Cup ${model.cup}. W=${fixed(model.width)} C=${fixed(model.inches)} P=${fixed(model.forward)} A=${fixed(model.apex)} Ru=${fixed(model.ru)} Rl=${fixed(model.rl)} G=${fixed(model.gap)} S=${fixed(model.side)}. Projects ${fixed(model.forward)} head-widths. Fullest line ${down}% down. Points ${apart} apart. Curve z(t) = ${fixed(model.forward)} × max(0, 1 - ((t - ${fixed(model.apex)}) / R)^2). R=${fixed(model.ru)} above the fullest line and R=${fixed(model.rl)} below it. Use these numbers. Do not guess a larger or rounder bust.`;
}
export function bustLook(chest: number, shape?: string, cup?: string): string {
  const model = bustSolve(chest, shape, cup);
  if (!model) return "";
  const smaller = model.smallerCup
    ? bustSolve(chest, shape, model.smallerCup)
    : null;
  const larger = model.largerCup ? bustSolve(chest, shape, model.largerCup) : null;
  const beside = [
    smaller
      ? `This is one cup larger than ${smaller.cup}. Cup ${smaller.cup} is only ${smaller.inches.toFixed(2)} inches over the band and projects ${smaller.forward.toFixed(2)}. Do not draw cup ${smaller.cup}.`
      : "",
    larger
      ? `This is one cup smaller than ${larger.cup}. Cup ${larger.cup} is ${larger.inches.toFixed(2)} inches over the band and projects ${larger.forward.toFixed(2)}. Do not draw cup ${larger.cup}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const apart = model.gap * model.width;
  const down = Math.round(model.apex * 100);
  const roundForward = Math.round(model.inches * 0.28 * 100) / 100;
  const flatter =
    model.forward + 0.05 < roundForward
      ? `A round cup ${model.cup} would project ${roundForward.toFixed(2)}. This projects ${model.forward.toFixed(2)}. Draw ${model.forward.toFixed(2)}, not ${roundForward.toFixed(2)}.`
      : "";
  const which =
    model.shape === "round"
      ? "This is the round shape."
      : `This is not a round bust. Do not draw a round bust.`;
  const side =
    model.side > 0
      ? `Her own left side projects ${(model.forward + model.side).toFixed(2)} head-widths. Her own right side projects ${model.forward.toFixed(2)}. The left side is visibly larger.`
      : "The two sides match in size.";
  return `${which} Replace the bust. Shape ${model.shape}, cup ${model.cup}. ${SHAPE_LOOK[model.shape] ?? ""} Projection ${model.forward.toFixed(2)} head-widths from the ribcage. The fullest line is ${down}% of the way from the collarbone down to the underbust band. The two fullest points are ${apart.toFixed(2)} head-widths apart. Upper volume ${model.upper.toFixed(2)}, lower volume ${model.lower.toFixed(2)}. ${side} ${flatter} ${beside} Values, use these exactly. W=${fixed(model.width)} C=${fixed(model.inches)} P=${fixed(model.forward)} D=${fixed(model.depth)} A=${fixed(model.apex)} Ru=${fixed(model.ru)} Rl=${fixed(model.rl)} G=${fixed(model.gap)} U=${fixed(model.upper)} L=${fixed(model.lower)} S=${fixed(model.side)}. Curve z(t) = P × max(0, 1 - ((t - A) / R)^2). t is 0 at the top and 1 at the band. R is Ru above A and Rl below A. Her left side is zL(t) = (P + S) × curve. Her right side is zR(t) = P × curve. The costume stays on. Do not copy the bust from the reference, the costume, or any other picture.`.replace(
    /\s+/g,
    " ",
  );
}

const GLUTE_GEOMETRY: Record<string, { lift: number; width: number }> = {
  round: { lift: 0.5, width: 1 },
  heart: { lift: 0.62, width: 0.92 },
  square: { lift: 0.4, width: 1.08 },
  inverted: { lift: 0.7, width: 0.84 },
  flat: { lift: 0.15, width: 1 },
  athletic: { lift: 0.35, width: 0.95 },
};

export type GluteModel = {
  shape: string;
  depth: number;
  /** 0 is the bottom, 1 is the waist. */
  lift: number;
  /** Width relative to a round glute. 1 is round. */
  width: number;
};

/** One calculation for a glute size and shape. */
export function gluteSolve(depth: number, shape?: string): GluteModel | null {
  const geo = GLUTE_GEOMETRY[shape?.trim().toLowerCase() ?? ""];
  if (!geo || !Number.isFinite(depth)) return null;
  return {
    shape: shape?.trim().toLowerCase() ?? "",
    depth: Math.round(depth * 100) / 100,
    lift: geo.lift,
    width: geo.width,
  };
}

/** The hip in words the picture can follow. The same numbers always print the same line. */
export function hipLook(form: {
  waist: number;
  hip: number;
  thigh: number;
  glute: number;
  gluteShape: string;
  chest: number;
} | null): string {
  if (!form || ![form.waist, form.hip, form.thigh, form.glute, form.chest].every((value) => Number.isFinite(value))) return "";
  const extra = Math.max(0, Math.round((form.hip - form.waist) * 100) / 100);
  const model = gluteSolve(form.glute, form.gluteShape);
  const againstBust = form.hip <= form.chest + 0.05 ? "The hip is not wider than the bust." : "The hip is only a little wider than the bust.";
  return `Hip lock. This wins over the reference body. Do not copy the hips, the seat, or the thighs from the reference or from a costume. Waist ${form.waist.toFixed(2)} head-widths. Hip ${form.hip.toFixed(2)} head-widths across, only ${extra.toFixed(2)} wider than the waist. ${againstBust} Each thigh is ${form.thigh.toFixed(2)} head-widths and stays under the hip, not ballooned beside it. The glute projects ${form.glute.toFixed(2)} head-widths backward only, shape ${form.gluteShape || "as measured"}. It does not flare out to the sides. ${model ? `Glute curve y(t) = ${model.depth.toFixed(2)} × ${model.width.toFixed(2)} × max(0, 1 - ((t - ${model.lift.toFixed(2)}) / 0.50)^2). Use this curve for the seat only.` : ""} Do not widen the hips.`.replace(/\s+/g, " ");
}
export function gluteMath(depth: number, shape?: string): string {
  const model = gluteSolve(depth, shape);
  if (!model) return "";
  return `Glute equation. Gd is depth in head-widths. Shape y(t) = Gd × Gw × max(0, 1 - ((t - Gl) / 0.50)^2). t is 0 at the bottom and 1 at the waist. Gl is the fullest point. Gw is the width against a round glute, and 1 is round. Gd=${fixed(model.depth)} Gl=${fixed(model.lift)} Gw=${fixed(model.width)} Use this curve exactly.`;
}

/** Width, cup, and shape stated the same way on every shoot. */
export function bustSpec(chest: number, shape?: string, cup?: string): string {
  return bustMath(chest, shape, cup);
}

/** The clothed bust in words, from the equation. No measurement card. */
export function bustPrompt(chest: number, shape?: string, cup?: string): string {
  const look = bustLook(chest, shape, cup);
  return look ? `No bust picture is attached. ${look}` : "";
}

function gluteLine(form: BodyForm): string {
  return gluteMath(form.glute, form.gluteShape) || `Glute ${form.glute} head-widths deep. Keep that size.`;
}

export function bodySizeLine(form: BodyForm | null | undefined, sex: ModelSex = "female"): string {
  if (!form) return "";
  const chest =
    sex === "male"
      ? `This person is a man. Chest ${form.chest} head-widths across. Do not add a bust, a cup, or breast volume. Keep that chest width.`
      : bustSpec(form.chest, form.bustShape, form.cup) ||
        `Bust ${form.chest} head-widths across at the fullest part${form.bustShape ? `, ${form.bustShape} in shape` : ""}${form.cup ? `, cup ${form.cup}` : ""}. Keep that size, that shape, and that cup.`;
  const estimated = BODY_SIZES.filter((size) => form.estimated.includes(size.id) && size.id !== "chest")
    .map((size) => size.label.toLowerCase())
    .join(", ");
  return `Body sizes in head-widths. Keep the arm, waist, hip, and thigh as written. The bust comes only from the bust values below, not from a photograph. ${chest} ${gluteLine(form)} Upper arm ${form.upperArm}, waist ${form.waist}, hip ${form.hip}, thighs ${form.thigh}.${
    estimated ? ` These sizes are estimates: ${estimated}.` : ""
  }`;
}

/** The chest or bust, stated on its own so a long prompt cannot drop it. */
export function bustLock(
  name: string,
  form: BodyForm | null | undefined,
  bodyType?: string,
  sex: ModelSex = "female",
): string {
  if (!form) return "";
  const who = name.trim() || "This person";
  const type = bodyType?.trim() ? `${who} is ${bodyType.trim()}. ` : "";
  if (sex === "male") {
    return `${type}${who} is a man. Chest ${form.chest} head-widths across. Do not add a bust, a cup, or breast volume. ${gluteLine(form)} Do not take the chest or the glute from a reference, a costume, or anyone else.`;
  }
  const spec = bustSpec(form.chest, form.bustShape, form.cup);
  return `${spec || `${who}'s bust is ${form.chest} head-widths across.`} ${gluteLine(form)} Do not take the bust or the glute from a reference, a costume, or anyone else.`;
}

/** The measurement written on a picture, so that picture keeps this model's shape. */
export function bustWithPicture(
  name: string,
  chest: number | null | undefined,
  shape?: string,
  cup?: string,
  sex: ModelSex = "female",
  glute?: number | null,
  gluteShape?: string,
  words = false,
): string {
  if (typeof chest !== "number" || !Number.isFinite(chest)) return "";
  const who = name.trim() || "This person";
  const seat =
    typeof glute === "number" && Number.isFinite(glute)
      ? ` ${gluteMath(glute, gluteShape) || `Glute ${glute} head-widths deep. Keep that size.`}`
      : "";
  if (sex === "male") {
    return `${who} is a man. Chest ${chest} head-widths across. Do not add a bust or breast volume.${seat} Do not slim the chest, enlarge it, or change its width.`;
  }
  const spec = words ? bustPrompt(chest, shape, cup) : bustSpec(chest, shape, cup);
  const kind = [shape?.trim(), cup?.trim() ? `cup ${cup.trim()}` : ""].filter(Boolean).join(", ");
  return `${spec || `${who}'s bust is ${chest} head-widths across${kind ? `, ${kind}` : ""}. Keep this size, this shape, and this cup.`}${seat} Do not take the bust from a reference, a costume, or another view.`;
}

/** Why a shoot should wait, or "" when the relevant sizes and shapes are set. */
export function bustReady(person: {
  name: string;
  sex?: ModelSex | null;
  origin?: string | null;
  analysis?: { body?: { form?: BodyForm | null } | null } | null;
}): string {
  if (person.origin === "real") return "";
  const form = person.analysis?.body?.form;
  const who = person.name.trim() || "This model";
  const sex = modelSex(person.sex);
  if (!form) return `${who} has no measured body yet. Check the photos before shooting.`;
  if (sex === "female" && (!form.bustShape || !form.cup))
    return `${who} needs a bust size, shape, and cup. Open the model, then Body shape, and set them.`;
  if (!form.gluteShape || !gluteShapes(sex).includes(form.gluteShape))
    return `${who} needs a glute shape. Open the model, then Body shape, and set one.`;
  return "";
}

/** The body a shoot will use, once size, shape, and cup are set. */
export function bodyCheckLine(person: {
  name: string;
  sex?: ModelSex | null;
  analysis?: { body?: { type?: string; form?: BodyForm | null } | null } | null;
}): string {
  const wait = bustReady(person);
  if (wait) return wait;
  const form = person.analysis?.body?.form;
  if (!form) return wait;
  const type = person.analysis?.body?.type?.trim();
  const who = person.name.trim() || "This model";
  const sex = modelSex(person.sex);
  if (sex === "male") {
    return `${who} is a man${type ? `, ${type}` : ""}. Chest ${form.chest.toFixed(2)} head-widths. Glute ${form.glute.toFixed(2)} head-widths, ${form.gluteShape}. Waist ${form.waist.toFixed(2)}, hip ${form.hip.toFixed(2)}.`;
  }
  return `${who}${type ? ` is ${type}` : ""}. Bust ${form.chest.toFixed(2)} head-widths, ${form.bustShape}, cup ${form.cup}. Glute ${form.glute.toFixed(2)} head-widths, ${form.gluteShape}. Waist ${form.waist.toFixed(2)}, hip ${form.hip.toFixed(2)}.`;
}

export type DefaultScale = {
  /** Longest span of the object, divided by the head width in that picture. */
  length: number | null;
  /** Widest part of the object, in the same head-widths. */
  width: number | null;
  /** Where it rests on the body, such as "mid-chest". */
  sits: string;
};

export function readScale(value: unknown): DefaultScale | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<DefaultScale>;
  const num = (input: unknown, max: number) => {
    const number = typeof input === "number" ? input : Number(input);
    if (!Number.isFinite(number)) return null;
    const rounded = Math.round(number * 10) / 10;
    if (rounded <= 0 || rounded > max) return null;
    return rounded;
  };
  const length = num(raw.length, 8);
  const width = num(raw.width, 4);
  const sits = typeof raw.sits === "string" ? raw.sits.trim().slice(0, 80) : "";
  if (length == null && width == null && !sits) return null;
  return { length, width, sits };
}

/** The line printed under a default, and repeated when shooting. */
export function printDefaultScale(name: string, scale: DefaultScale | null | undefined): string {
  if (!scale) return "";
  const bits = [
    scale.length != null ? `${scale.length} head-widths long` : "",
    scale.width != null ? `${scale.width} head-widths wide` : "",
    scale.sits ? `sits ${scale.sits}` : "",
  ].filter(Boolean);
  if (!bits.length) return "";
  return `${name} is ${bits.join(", ")}. Keep this exact size in every photograph.`;
}

/** How a defaults reference picture is named. The note is the instruction for how to use it. */
export function defaultItemLine(
  person: string,
  item: string,
  note?: string,
  scale?: DefaultScale | null,
): string {
  const who = person.trim() || "This person";
  const how = note?.trim();
  const size = printDefaultScale(item, scale);
  const use = how
    ? `${who}'s ${item} only. How to use this ${item}: ${how}. Follow that for the ${item} and for nothing else in the picture.`
    : `${who}'s ${item} only. Take only the ${item} from this picture.`;
  return `${use} ${size || `Match the ${item}'s design and its real scale against the body. Do not make it larger or smaller.`} Do not take the dress, clothes, other jewelry, face, body, hair, pose, or background. Those are not part of this default.`.replace(/\s+/g, " ").trim();
}

/** The defaults instruction, stated on its own so a long prompt cannot drop it. */
export function defaultScaleLock(
  person: string,
  items: { name: string; note?: string; scale?: DefaultScale | null }[],
): string {
  if (!items.length) return "";
  const who = person.trim() || "This person";
  return items
    .map((item) => {
      const how = item.note?.trim();
      const size = printDefaultScale(item.name, item.scale);
      const use = how
        ? `${who}'s ${item.name} only. How to use this ${item.name}: ${how}.`
        : `${who}'s ${item.name} only. Take only that item from the defaults picture.`;
      return `${use} ${size} Do not take the dress, clothes, other jewelry, face, body, or background from a defaults picture.`.replace(/\s+/g, " ").trim();
    })
    .join(" ");
}

export type BodyReading = {
  type: string;
  build: string;
  proportions: string;
  form: BodyForm | null;
};

export type StatureReading = {
  heightCm: number | null;
  weightKg: number | null;
  note: string;
};

export type Confidence = {
  face: number;
  body: number;
  faceTips: string[];
  bodyTips: string[];
  photoKey: string;
};

export type Analysis = {
  refused: boolean;
  reason: string;
  face: FaceReading;
  hair: HairReading;
  body: BodyReading;
  stature: StatureReading;
  presentation: string;
  brief: string;
  imagePrompt: string;
  confidence: Confidence | null;
};

export const PHOTO_LIMIT = 6;

export type GrokReference = {
  id: string;
  blobId: string;
  label: string;
};

export type GrokSource = {
  id: string;
  url: string;
  kind: "image" | "video";
  seed: string;
  visualIdentity: string;
  voice: string;
  model: string;
  prompt: string;
  posterBlobId: string | null;
  references: GrokReference[];
  addedAt: number;
};

export type PhotoKind = "face" | "body";

export const VOICE_TONES = [
  { id: "slow", label: "Slow" },
  { id: "fast", label: "Fast" },
  { id: "joy", label: "Joy" },
  { id: "excitement", label: "Excitement" },
  { id: "sleepy", label: "Sleepy" },
  { id: "high", label: "High" },
  { id: "love", label: "Love" },
  { id: "sensual", label: "Sensual" },
  { id: "energetic", label: "Energetic" },
] as const;

export type VoiceTone = (typeof VOICE_TONES)[number]["id"];

export const GENERATED_VOICES = [
  { id: "eve", label: "Eve" },
  { id: "ara", label: "Ara" },
  { id: "rex", label: "Rex" },
  { id: "sal", label: "Sal" },
  { id: "leo", label: "Leo" },
  { id: "luna", label: "Luna" },
] as const;

export type PersonaVoice = {
  id: string;
  name: string;
  tone: VoiceTone;
  blobId: string;
  kind: "sample" | "generated";
  isDefault: boolean;
};

export function normalizeVoices(value: unknown): PersonaVoice[] {
  if (!Array.isArray(value)) return [];
  const tones = new Set(VOICE_TONES.map((tone) => tone.id));
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const voice = item as Partial<PersonaVoice>;
    if (!voice.id || !voice.blobId || !voice.tone || !tones.has(voice.tone)) return [];
    return [
      {
        id: voice.id,
        name: (voice.name || "Voice").slice(0, 40),
        tone: voice.tone,
        blobId: voice.blobId,
        kind: voice.kind === "generated" ? ("generated" as const) : ("sample" as const),
        isDefault: voice.isDefault === true,
      },
    ];
  }).slice(0, 6);
}

export type PersonaPhoto = {
  id: string;
  blobId: string;
  kind: PhotoKind;
  sourceUrl?: string;
  view?: string;
  /** Who set `view`. The app may correct its own guess, never the person’s choice. */
  viewBy?: "app" | "person";
  /** Cropped by hand, so it is sent whole. Other face photos lose their edges first. */
  cropped?: boolean;
};

export const BODY_VIEWS = [
  { id: "front", label: "Front", words: ["front", "facing", "face on", "toward the camera"] },
  { id: "back", label: "Back", words: ["back", "behind", "from behind", "rear"] },
  { id: "side", label: "Side", words: ["side", "profile", "three-quarter", "three quarter"] },
  { id: "upper", label: "Upper", words: ["upper", "torso", "chest", "waist up", "bust"] },
  { id: "lower", label: "Lower", words: ["lower", "hips", "legs", "waist down", "thigh"] },
] as const;

export const FACE_VIEWS = [
  { id: "front", label: "Front" },
  { id: "threequarter", label: "Three-quarter" },
  { id: "left", label: "Facing left" },
  { id: "right", label: "Facing right" },
] as const;

export function viewsFor(kind: PhotoKind): readonly { id: string; label: string }[] {
  return kind === "face" ? FACE_VIEWS : BODY_VIEWS;
}

/** The app may set this photo's view: nobody chose one. Views from before `viewBy` were chosen. */
export function viewIsOpen(photo: PersonaPhoto): boolean {
  return photo.viewBy === "app" || (!photo.view && photo.viewBy !== "person");
}

export function withViews(photos: PersonaPhoto[], views: Map<string, string>): PersonaPhoto[] {
  return photos.map((photo) => {
    const view = views.get(photo.id);
    if (!view || !viewIsOpen(photo) || photo.view === view) return photo;
    if (!viewsFor(photoKind(photo)).some((item) => item.id === view)) return photo;
    return { ...photo, view, viewBy: "app" as const };
  });
}

export function bodyViewLabel(id: string | undefined): string {
  if (!id) return "";
  return BODY_VIEWS.find((view) => view.id === id)?.label ?? "";
}

export function viewScore(viewId: string | undefined, text: string): number {
  const view = BODY_VIEWS.find((item) => item.id === viewId);
  if (!view || !text) return 0;
  const hay = text.toLowerCase();
  return view.words.reduce((score, word) => score + (hay.includes(word) ? 1 : 0), 0);
}

export function pickBodyPhotos<T extends { id: string; view?: string }>(photos: T[], cap: number): T[] {
  const rank = (view?: string) => {
    const index = BODY_VIEWS.findIndex((item) => item.id === view);
    return index < 0 ? 99 : index;
  };
  const ordered = [...photos].sort((a, b) => rank(a.view) - rank(b.view));
  const picked: T[] = [];
  const used = new Set<string>();
  for (const photo of ordered) {
    if (photo.view && used.has(photo.view)) continue;
    picked.push(photo);
    if (photo.view) used.add(photo.view);
    if (picked.length >= cap) return picked;
  }
  for (const photo of ordered) {
    if (picked.some((item) => item.id === photo.id)) continue;
    picked.push(photo);
    if (picked.length >= cap) break;
  }
  return picked;
}

export type PersonaDefault = {
  id: string;
  name: string;
  note: string;
  blobId: string | null;
  enabled: boolean;
  scale: DefaultScale | null;
};

export const DEFAULT_SUGGESTIONS = [
  "Hairstyle",
  "Watch",
  "Mangalsutra",
  "Chain",
  "Bangle",
  "Earrings",
  "Nose stud",
  "Birth marks and moles",
  "Makeup",
] as const;

export function normalizeDefaults(value: unknown): PersonaDefault[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: PersonaDefault[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<PersonaDefault>;
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID(),
      name,
      note: typeof raw.note === "string" ? raw.note.trim().slice(0, 160) : "",
      blobId: typeof raw.blobId === "string" && raw.blobId ? raw.blobId : null,
      enabled: raw.enabled !== false,
      scale: readScale(raw.scale),
    });
    if (items.length === 8) break;
  }
  return items;
}

export type Persona = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  photos: PersonaPhoto[];
  coverPhotoId: string | null;
  analysis: Analysis | null;
  bodyFigureId: string | null;
  grokSources: GrokSource[];
  voices: PersonaVoice[];
  defaults: PersonaDefault[];
  /** Female keeps bust shape and cup. Male uses chest width and a male glute shape. */
  sex: ModelSex;
  /** AI models can choose a shape. Real people are read from the photos. Empty until asked. */
  origin: ModelOrigin | "";
  /** Detected from the photos, chosen by the user, or custom after a manual change. */
  shapeMode: ShapeMode;
  chosenShape: string;
};

export type ReferenceImage = {
  id: string;
  blobId: string;
  source: "instagram" | "upload";
  remoteUrl?: string;
  selected: boolean;
};

export type FaceMatch = {
  personaId: string;
  /** The face photos it was measured against, from `faceKey`. */
  key: string;
  /** 0 to 100, or null when the face isn't clear enough in the picture to compare. */
  score: number | null;
};

export type FrameStatus = "taking" | "ready" | "error";

export type FrameRefs = { sent: string[]; held: string[] };

/** What the image service reported for one shoot. No secrets. */
export type FrameGen = {
  provider: "grok" | "cloudflare" | "cloudflare-schnell";
  model: string;
  id: string;
  /** US dollars. Null when the service did not report a price and no list price applies. */
  cost: number | null;
  /** reported = in the response. list = the published unit price. unknown = not charged or not stated. */
  price: "reported" | "list" | "unknown";
  /** Workers AI neurons consumed by this generation, when applicable. */
  neurons?: number | null;
  /** Whether this generation fell within the free daily allocation or incurred paid usage. */
  billing?: "free" | "paid";
  /** Total recorded neurons used on this UTC day after this generation. */
  neuronsToday?: number | null;
  ms: number;
  ok: boolean;
  retry: "none" | "once";
  error: string;
};

export function readFrameGen(value: unknown): FrameGen | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Partial<FrameGen>;
  if (raw.provider !== "grok" && raw.provider !== "cloudflare" && raw.provider !== "cloudflare-schnell")
    return undefined;
  if (typeof raw.model !== "string" || !raw.model.trim()) return undefined;
  const price = raw.price === "reported" || raw.price === "list" || raw.price === "unknown" ? raw.price : "unknown";
  const cost = typeof raw.cost === "number" && Number.isFinite(raw.cost) && raw.cost >= 0 ? Math.round(raw.cost * 10000) / 10000 : null;
  const neurons = typeof raw.neurons === "number" && Number.isFinite(raw.neurons) && raw.neurons >= 0 ? Math.round(raw.neurons * 100) / 100 : undefined;
  const billing = raw.billing === "free" || raw.billing === "paid" ? raw.billing : undefined;
  const neuronsToday = typeof raw.neuronsToday === "number" && Number.isFinite(raw.neuronsToday) && raw.neuronsToday >= 0 ? Math.round(raw.neuronsToday * 100) / 100 : undefined;
  return {
    provider: raw.provider,
    model: raw.model.trim().slice(0, 80),
    id: typeof raw.id === "string" ? raw.id.trim().slice(0, 80) : "",
    cost,
    price,
    ...(neurons !== undefined ? { neurons } : {}),
    ...(billing !== undefined ? { billing } : {}),
    ...(neuronsToday !== undefined ? { neuronsToday } : {}),
    ms: typeof raw.ms === "number" && Number.isFinite(raw.ms) ? Math.max(0, Math.round(raw.ms)) : 0,
    ok: raw.ok === true,
    retry: raw.retry === "once" ? "once" : "none",
    error: typeof raw.error === "string" ? raw.error.trim().slice(0, 240) : "",
  };
}

export function readFrameRefs(value: unknown): FrameRefs | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as { sent?: unknown; held?: unknown };
  const list = (items: unknown) =>
    Array.isArray(items)
      ? items
          .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
          .map((item) => item.trim().slice(0, 80))
          .slice(0, 16)
      : [];
  const sent = list(record.sent);
  const held = list(record.held);
  if (!sent.length && !held.length) return undefined;
  return { sent, held };
}

export type FrameMetaLine = { label: string; value: string; wide?: boolean };

export function readFrameMeta(value: unknown): FrameMetaLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines = value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as { label?: unknown; value?: unknown; wide?: unknown };
    const label = typeof record.label === "string" ? record.label.trim().slice(0, 40) : "";
    const text = typeof record.value === "string" ? record.value.trim().slice(0, 500) : "";
    if (!label || !text) return [];
    return [{ label, value: text, ...(record.wide === true ? { wide: true as const } : {}) }];
  });
  return lines.length ? lines.slice(0, 24) : undefined;
}

export type Frame = {
  id: string;
  referenceId: string;
  note: string;
  aspect: AspectId;
  blobId: string | null;
  status: FrameStatus;
  error?: string;
  createdAt: number;
  startedAt?: number;
  version: number;
  jobId?: string;
  fromFrameId?: string;
  /** False leaves this photograph out of the post. Missing means it goes in. */
  keep?: boolean;
  /** How closely each model's face matches their own photos. Missing until it is measured. */
  match?: FaceMatch[];
  /** What is in the picture, for Gallery search and filters. Missing until it is read. */
  tags?: string[];
  /** More words for the same things, for search only. */
  words?: string;
  /** Camera, light, body, and the rest, as they were when this photo was shot. */
  meta?: FrameMetaLine[];
  /** Which reference pictures the model received, and which were left out. */
  refs?: FrameRefs;
  /** What the image service reported. Missing on older photographs. */
  gen?: FrameGen;
};

export const SCENE_PARTS = [
  { id: "environment", label: "Environment", uses: "environment and setting" },
  { id: "costume", label: "Costume", uses: "clothing and costume" },
  { id: "pose", label: "Pose", uses: "pose" },
  { id: "expression", label: "Expression", uses: "facial expression" },
  { id: "camera", label: "Camera angle", uses: "camera angle" },
  { id: "framing", label: "Framing", uses: "framing and crop" },
] as const;

export type ScenePartId = (typeof SCENE_PARTS)[number]["id"];

export type SceneOverride = {
  id: ScenePartId;
  enabled: boolean;
  note: string;
  blobId: string | null;
  sourceUrl: string;
};

export type PersonaCostume = {
  personaId: string;
  enabled: boolean;
  note: string;
  blobId: string | null;
  sourceUrl: string;
};

export function emptyCostume(personaId: string): PersonaCostume {
  return { personaId, enabled: false, note: "", blobId: null, sourceUrl: "" };
}

export function normalizeCostumes(value: unknown): PersonaCostume[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const costumes: PersonaCostume[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<PersonaCostume>;
    if (typeof raw.personaId !== "string" || !raw.personaId || seen.has(raw.personaId)) continue;
    seen.add(raw.personaId);
    costumes.push({
      personaId: raw.personaId,
      enabled: Boolean(raw.enabled),
      note: typeof raw.note === "string" ? raw.note.slice(0, 400) : "",
      blobId: typeof raw.blobId === "string" && raw.blobId ? raw.blobId : null,
      sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl.slice(0, 500) : "",
    });
  }
  return costumes.slice(0, 6);
}

/** Costume and override pictures share one board. Four is as many as stay readable. */
export const MAX_OVERRIDE_IMAGES = 4;

export function emptyOverrides(): SceneOverride[] {
  return SCENE_PARTS.map((part) => ({ id: part.id, enabled: false, note: "", blobId: null, sourceUrl: "" }));
}

const LEGACY_PART: Record<string, ScenePartId> = { place: "environment" };

export function normalizeOverrides(value: unknown): SceneOverride[] {
  const incoming = Array.isArray(value) ? value : [];
  return SCENE_PARTS.map((part) => {
    const found = incoming.find((item) => {
      if (!item || typeof item !== "object") return false;
      const id = (item as { id?: unknown }).id;
      if (id === part.id) return true;
      return typeof id === "string" && LEGACY_PART[id] === part.id;
    }) as Partial<SceneOverride> | undefined;
    return {
      id: part.id,
      enabled: Boolean(found?.enabled),
      note: typeof found?.note === "string" ? found.note.slice(0, 400) : "",
      blobId: typeof found?.blobId === "string" && found.blobId ? found.blobId : null,
      sourceUrl: typeof found?.sourceUrl === "string" ? found.sourceUrl.slice(0, 500) : "",
    };
  });
}

export function liveOverrides(overrides: SceneOverride[]): SceneOverride[] {
  return overrides.filter((item) => item.enabled && (item.note.trim() || item.blobId));
}

export function overrideImageCount(overrides: SceneOverride[]): number {
  return liveOverrides(overrides).filter((item) => item.blobId).length;
}

export function shotPictureCount(overrides: SceneOverride[], costumes: PersonaCostume[]): number {
  const costumePictures = costumes.filter((item) => item.enabled && item.blobId).length;
  return overrideImageCount(overrides) + costumePictures;
}

export type Post = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  instagramUrl: string;
  sourceCaption: string;
  personaId: string | null;
  personaIds: string[];
  interaction: string;
  interactionTags: string[];
  aspect: AspectId;
  caption: string;
  /** Instagram accounts added to the end of the caption, without the @. */
  mentions?: string[];
  savedAt: number | null;
  realistic: boolean;
  amateur: boolean;
  bio: boolean;
  photo: boolean;
  light: LightMode;
  lightRatio: LightRatio;
  /** Softbox pattern. Used when light is studio. */
  lightPattern: LightPattern;
  /** Hour of the day. Used when light is natural. */
  timeOfDay: TimeOfDay;
  /** Hard sun or cloud. Used when light is natural. */
  naturalLight: NaturalLight;
  /** Reference keeps the crop in the picture. Professional uses a shot size. Amateur is a handheld crop. */
  framing: FramingMode;
  /** Used only when framing is professional. */
  shot: ShotId;
  /** Full-frame focal length. Null keeps the lens of the reference. */
  lens: LensMm | null;
  /** f-stop. Null keeps the aperture of the reference. */
  aperture: ApertureStop | null;
  /** Product-only: objects alone, no person. Only used with the schnell engine. Missing means a person shoot. */
  productOnly?: boolean;
  /** This shoot’s sensitivity. Null uses the account level. */
  sensitivity?: "off" | "low" | "medium" | "high" | null;
  /** Image sends the bust diagram. Prompt sends the written shape and cup instead. */
  bustSend?: BustSend;
  overrides: SceneOverride[];
  costumes: PersonaCostume[];
  references: ReferenceImage[];
  frames: Frame[];
};

export type BustSend = "image" | "prompt";

export function normalizeBustSend(value: unknown): BustSend {
  return value === "prompt" ? "prompt" : "image";
}

export type LightMode = "reference" | "studio" | "natural";
export type LightRatio = "1:1" | "1:2" | "1:4" | "1:8";
export type LightPattern = "butterfly" | "rembrandt" | "loop" | "split" | "front";
export type TimeOfDay = "dawn" | "morning" | "noon" | "afternoon" | "golden" | "dusk" | "night";
export type NaturalLight = "hard" | "overcast";

export const LIGHT_RATIOS: { id: LightRatio; label: string }[] = [
  { id: "1:1", label: "1:1" },
  { id: "1:2", label: "1:2" },
  { id: "1:4", label: "1:4" },
  { id: "1:8", label: "1:8" },
];

export const LIGHT_PATTERNS: { id: LightPattern; label: string }[] = [
  { id: "butterfly", label: "Butterfly" },
  { id: "rembrandt", label: "Rembrandt" },
  { id: "loop", label: "Loop" },
  { id: "split", label: "Split" },
  { id: "front", label: "Front" },
];

export const TIMES_OF_DAY: { id: TimeOfDay; label: string }[] = [
  { id: "dawn", label: "Dawn" },
  { id: "morning", label: "Morning" },
  { id: "noon", label: "Noon" },
  { id: "afternoon", label: "Afternoon" },
  { id: "golden", label: "Golden hour" },
  { id: "dusk", label: "Dusk" },
  { id: "night", label: "Night" },
];

export function normalizeRatio(value: unknown): LightRatio {
  if (value === "2:1" || value === "1:2") return "1:2";
  if (value === "4:1" || value === "1:4") return "1:4";
  if (value === "8:1" || value === "1:8") return "1:8";
  if (value === "1:1") return "1:1";
  return "1:4";
}

export function normalizeLight(value: unknown): LightMode {
  if (value === "studio") return "studio";
  if (value === "natural" || value === "ambient" || value === "natural-soft" || value === "natural-hard") return "natural";
  return "reference";
}

export function normalizePattern(value: unknown): LightPattern {
  if (value === "butterfly" || value === "rembrandt" || value === "loop" || value === "split" || value === "front") return value;
  return "loop";
}

export function normalizeTime(value: unknown): TimeOfDay {
  if (
    value === "dawn" ||
    value === "morning" ||
    value === "noon" ||
    value === "afternoon" ||
    value === "golden" ||
    value === "dusk" ||
    value === "night"
  ) {
    return value;
  }
  return "afternoon";
}

export function normalizeNatural(value: unknown, light?: unknown): NaturalLight {
  if (value === "hard" || value === "overcast") return value;
  if (light === "natural-hard") return "hard";
  return "overcast";
}

export type FramingMode = "reference" | "professional" | "amateur";

export const SHOTS = [
  { id: "ecu", label: "Extreme close-up", crop: "the eyes and mouth fill the frame" },
  { id: "cu", label: "Close-up", crop: "the head fills the frame, with a little of the neck" },
  { id: "mcu", label: "Medium close-up", crop: "the head and shoulders fill the frame" },
  { id: "ms", label: "Medium", crop: "the frame runs from the waist up" },
  { id: "mfs", label: "Medium full", crop: "the frame runs from mid-thigh up" },
  { id: "fs", label: "Full shot", crop: "the whole body is in frame, head to feet, with a little ground" },
  { id: "ws", label: "Wide", crop: "the person is small in the place, with room around them" },
  { id: "ews", label: "Extreme wide", crop: "the place dominates and the person is far away" },
] as const;

export type ShotId = (typeof SHOTS)[number]["id"];

export const LENSES = [18, 24, 35, 50, 85, 120, 200, 300] as const;
export type LensMm = (typeof LENSES)[number];

/** f/5.6 stands in for the stop after f/4, then f/8 and f/11. */
export const APERTURES = [1.4, 2.8, 3.2, 4, 5.6, 8, 11] as const;
export type ApertureStop = (typeof APERTURES)[number];

export function normalizeFraming(value: unknown): FramingMode {
  if (value === "professional" || value === "amateur") return value;
  return "reference";
}

export function normalizeShot(value: unknown): ShotId {
  const found = SHOTS.find((shot) => shot.id === value);
  return found ? found.id : "ms";
}

export function normalizeLens(value: unknown): LensMm | null {
  const number = typeof value === "number" ? value : Number(value);
  return LENSES.find((item) => item === number) ?? null;
}

export function normalizeAperture(value: unknown): ApertureStop | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  return APERTURES.find((item) => Math.abs(item - number) < 0.05) ?? null;
}

export const MAX_PERSONAS = 2;

export const INTERACTIONS = [
  { id: "reference", label: "As in the reference" },
  { id: "hug", label: "Hug" },
  { id: "apart", label: "Stand apart" },
  { id: "handshake", label: "Handshake" },
  { id: "side", label: "Side by side" },
  { id: "look", label: "Look at each other" },
] as const;

export function chosenPersonaIds(post: { personaId: string | null; personaIds?: string[] }): string[] {
  const ids = (post.personaIds ?? []).filter((id) => typeof id === "string" && id);
  if (ids.length) return ids.slice(0, MAX_PERSONAS);
  return post.personaId ? [post.personaId] : [];
}

export function photoKind(photo: { kind?: string }): PhotoKind {
  return photo.kind === "body" ? "body" : "face";
}

export function photosOf(persona: Persona, kind: PhotoKind): PersonaPhoto[] {
  return persona.photos.filter((photo) => photoKind(photo) === kind);
}

export function coverBlobId(persona: Persona): string | null {
  const faces = photosOf(persona, "face");
  const photo =
    faces.find((item) => item.id === persona.coverPhotoId) ?? faces[0] ?? persona.photos[0];
  return photo?.blobId ?? null;
}

export function personaCanTake(persona: Persona | null | undefined): boolean {
  return Boolean(
    persona &&
      photosOf(persona, "face").length > 0 &&
      photosOf(persona, "body").length > 0 &&
      persona.analysis &&
      !persona.analysis.refused &&
      persona.analysis.imagePrompt.trim(),
  );
}

export function nextVersion(frames: { version?: number }[]): number {
  return frames.reduce((max, frame) => Math.max(max, frame.version && frame.version > 0 ? frame.version : 0), 0) + 1;
}

export function versionName(version: number): string {
  return `v${version}`;
}

export function slugName(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return slug || "person";
}

export type PhotoTips = {
  faceTips: string[];
  bodyTips: string[];
};

export function photoKey(persona: Persona): string {
  return persona.photos
    .map((photo) => photo.id)
    .slice()
    .sort()
    .join(".");
}

export function stampConfidence(analysis: Analysis, persona: Persona): Analysis {
  if (!analysis.confidence) return analysis;
  return {
    ...analysis,
    confidence: { ...analysis.confidence, photoKey: photoKey(persona) },
  };
}

function uniqueTips(tips: string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const tip of tips) {
    const text = tip.trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length === 3) break;
  }
  return kept;
}

/** What to add or retake. The face score itself is measured, in likeness.ts. */
export function photoTips(persona: Persona): PhotoTips {
  const faces = photosOf(persona, "face");
  const bodies = photosOf(persona, "body");
  const faceTips: string[] = [];
  const bodyTips: string[] = [];
  if (!faces.length) faceTips.push("Add a clear front-facing face photo in daylight.");
  if (!bodies.length) bodyTips.push("Add a clothed full-length photo, head to feet.");
  else if (bodies.length === 1)
    bodyTips.push("Add a second body photo from the side or three-quarter.");
  else if (bodies.length === 2)
    bodyTips.push("Add one photo standing straight, in even light, fully clothed.");

  const saved = persona.analysis?.confidence ?? null;
  if (saved && (!saved.photoKey || saved.photoKey === photoKey(persona))) {
    if (faces.length) faceTips.push(...saved.faceTips);
    if (bodies.length) bodyTips.push(...saved.bodyTips);
  } else if (persona.photos.length) {
    bodyTips.push("Press Check photos for tips on these exact photos.");
  }
  return { faceTips: uniqueTips(faceTips), bodyTips: uniqueTips(bodyTips) };
}
