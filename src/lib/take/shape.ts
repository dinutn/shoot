import type { BodyForm, ModelSex } from "@/lib/take/types";

/**
 * Female shapes follow the Female Figure Identification Technique
 * (Simmons, Istook and Devarajan, 2004; formulas in Lee, Istook, Nam and Park, 2007).
 * Those rules are written in inches of circumference. This app stores widths in
 * head-widths, so each inch rule is used as a fraction of a typical tape
 * (36 in bust, 38 in hip, 40 in hip for the waist drop). The checks run in the
 * published order. Spoon is left out: it needs a high-hip tape, which is not measured.
 * Male shapes are the five apparel builds: trapezoid, inverted triangle, rectangle,
 * oval, and triangle. Shoulder width is not measured, so chest width stands in
 * for the upper line.
 */
export type BodyShape = {
  name: string;
  reason: string;
  keep: string;
  glute: string;
};

export const FEMALE_SILHOUETTES = [
  "Hourglass",
  "Bottom hourglass",
  "Top hourglass",
  "Triangle",
  "Inverted triangle",
  "Oval",
  "Rectangle",
] as const;

export const MALE_SILHOUETTES = [
  "Trapezoid",
  "Inverted triangle",
  "Rectangle",
  "Oval",
  "Triangle",
] as const;

export function silhouettes(sex: ModelSex): readonly string[] {
  return sex === "male" ? MALE_SILHOUETTES : FEMALE_SILHOUETTES;
}

const ONE_INCH = 1 / 36;
const THREE_SIX = 3.6 / 38;
const TEN_ON_BUST = 10 / 36;
const NINE_ON_BUST = 9 / 36;
const NINE_ON_HIP = 9 / 40;
const TEN_ON_HIP = 10 / 40;

export function readBodyShape(form: BodyForm, sex: ModelSex): BodyShape {
  const bust = form.chest;
  const waist = form.waist;
  const hip = form.hip;
  const bustLead = (bust - hip) / bust;
  const hipLead = (hip - bust) / hip;
  const waistUnderBust = (bust - waist) / bust;
  const waistUnderHip = (hip - waist) / hip;
  const shape =
    sex === "male"
      ? maleShape(bust, waist, hip)
      : femaleShape(bustLead, hipLead, waistUnderBust, waistUnderHip);
  return { ...shape, glute: gluteFromProjection(form.glute / hip, sex, hipLead) };
}

export function shownShape(
  form: BodyForm | null | undefined,
  sex: ModelSex,
  mode: string | undefined,
  chosen: string | undefined,
): string {
  if (mode === "custom") return "Custom";
  if (mode === "chosen" && chosen) return chosen;
  return form ? readBodyShape(form, sex).name : "";
}

/** Move waist and hip so the widths match a named shape. Chest, bust shape, and glute stay. */
export function applyShape(form: BodyForm, sex: ModelSex, name: string): BodyForm {
  const chest = form.chest;
  const fit = (waist: number, hip: number): BodyForm => ({
    ...form,
    waist: clamp(waist, 0.9, 3.2),
    hip: clamp(hip, 1.2, 3.6),
  });
  if (sex === "male") {
    if (name === "Oval") return fit(chest * 1.05, chest * 1.02);
    if (name === "Triangle") return fit(chest * 0.9, chest * 1.15);
    if (name === "Inverted triangle") return fit(chest / 1.3, chest / 1.2);
    if (name === "Trapezoid") return fit(chest / 1.22, chest / 1.08);
    return fit(chest * 0.92, chest);
  }
  if (name === "Hourglass") return fit(chest * 0.72, chest);
  if (name === "Bottom hourglass") return fit((chest / 0.86) * 0.72, chest / 0.86);
  if (name === "Top hourglass") return fit(chest * 0.72, chest * 0.92);
  if (name === "Triangle") return fit((chest / 0.86) * 0.88, chest / 0.86);
  if (name === "Inverted triangle") return fit(chest * 0.84 * 0.98, chest * 0.84);
  if (name === "Oval") return fit(chest * 1.08, chest * 0.96);
  return fit(chest * 0.9, chest);
}

function clamp(value: number, min: number, max: number) {
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

function femaleShape(
  bustLead: number,
  hipLead: number,
  waistUnderBust: number,
  waistUnderHip: number,
): Pick<BodyShape, "name" | "reason" | "keep"> {
  if (
    bustLead <= ONE_INCH &&
    hipLead < THREE_SIX &&
    (waistUnderBust >= NINE_ON_BUST || waistUnderHip >= TEN_ON_HIP)
  ) {
    return {
      name: "Hourglass",
      reason: "Bust and hip are close, and the waist is at least a quarter smaller.",
      keep: "Keep the bust and hip balanced and the waist clearly smaller.",
    };
  }
  if (hipLead >= THREE_SIX && hipLead < 10 / 38 && waistUnderHip >= NINE_ON_HIP) {
    return {
      name: "Bottom hourglass",
      reason: "The hip leads the bust, and the waist is clearly smaller. A spoon shape needs a high hip, which is not measured.",
      keep: "Keep the hip wider than the bust and the waist clearly smaller.",
    };
  }
  if (bustLead > ONE_INCH && bustLead < TEN_ON_BUST && waistUnderBust >= NINE_ON_BUST) {
    return {
      name: "Top hourglass",
      reason: "The bust leads the hip, and the waist is clearly smaller.",
      keep: "Keep the bust wider than the hip and the waist clearly smaller.",
    };
  }
  if (hipLead >= THREE_SIX && waistUnderHip >= 0 && waistUnderHip < NINE_ON_HIP) {
    return {
      name: "Triangle",
      reason: "The hip leads the bust, without a deep waist.",
      keep: "Keep the hip wider than the bust. Do not pinch the waist in.",
    };
  }
  if (waistUnderBust < 0 && waistUnderHip >= 0) {
    return {
      name: "Triangle",
      reason: "The waist is wider than the bust, and the hip still leads the waist.",
      keep: "Keep the hip wider than the bust. Do not pinch the waist in.",
    };
  }
  if (bustLead >= THREE_SIX && waistUnderBust < NINE_ON_BUST && waistUnderHip >= 0) {
    return {
      name: "Inverted triangle",
      reason: "The bust leads the hip, without a deep waist.",
      keep: "Keep the bust wider than the hip. Do not add hip width.",
    };
  }
  if (waistUnderHip < 0 && waistUnderBust < 0) {
    return {
      name: "Oval",
      reason: "The waist is the widest of the three.",
      keep: "Keep the waist as the widest part. Do not add a pinched waist.",
    };
  }
  return {
    name: "Rectangle",
    reason: "Bust, waist, and hip stay within a small difference.",
    keep: "Keep the bust, waist, and hip close. Do not invent a pinched waist.",
  };
}

function maleShape(chest: number, waist: number, hip: number): Pick<BodyShape, "name" | "reason" | "keep"> {
  const chestToWaist = chest / waist;
  const chestToHip = chest / hip;
  const waistToHip = waist / hip;
  const hipToChest = hip / chest;
  if (waistToHip >= 0.95 && waist / chest >= 0.9) {
    return {
      name: "Oval",
      reason: "The waist is nearly as wide as the chest and the hip. Chest stands in for the shoulder line.",
      keep: "Keep the waist as the widest part. Do not add a pinched waist.",
    };
  }
  if (hipToChest > 1.05) {
    return {
      name: "Triangle",
      reason: "The hip is wider than the chest.",
      keep: "Keep the hip wider than the chest.",
    };
  }
  if (chestToHip >= 1.15 && chestToWaist >= 1.25) {
    return {
      name: "Inverted triangle",
      reason: "The chest is much wider than the waist and the hip.",
      keep: "Keep the chest much wider than the hip and the waist.",
    };
  }
  if (chestToWaist >= 1.2 && chestToHip >= 1.05 && waistToHip < 0.95) {
    return {
      name: "Trapezoid",
      reason: "The chest is wider than the hip, and the waist is smaller than both.",
      keep: "Keep the chest wider than the hip and the waist smaller.",
    };
  }
  return {
    name: "Rectangle",
    reason: "Chest, waist, and hip stay close.",
    keep: "Keep the chest, waist, and hip close.",
  };
}

function gluteFromProjection(ratio: number, sex: ModelSex, hipLead: number): string {
  if (sex === "male") {
    if (ratio < 0.4) return "flat";
    if (ratio < 0.48) return "square";
    if (ratio < 0.56) return "athletic";
    return "round";
  }
  if (ratio < 0.42) return "square";
  if (ratio >= 0.55 && hipLead > 0.02) return "heart";
  if (hipLead < -0.04 && ratio < 0.5) return "inverted";
  return "round";
}
