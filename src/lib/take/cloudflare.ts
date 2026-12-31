/**
 * Cloudflare image generation for a shoot.
 * Model page: https://developers.cloudflare.com/ai/models/black-forest-labs/flux-3.1-image/
 * REST: POST /accounts/{account_id}/ai/run  body { model, input }
 * Images: up to 10, each a URL or base64. List price: $0.01 per provider unit.
 * Credentials stay in CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
 * CLOUDFLARE_IMAGE=on or CLOUDFLARE_IMAGE=true is the switch that allows shoots to use it.
 */

export const FLUX_MODEL = "black-forest-labs/flux-3.1-image";
/** Published Black Forest Labs unit price on Cloudflare. Not an invoice. */
export const FLUX_LIST_USD = 0.01;

const ASPECTS = new Set([
  "21:9",
  "2:1",
  "16:9",
  "3:2",
  "7:5",
  "4:3",
  "5:4",
  "1:1",
  "4:5",
  "3:4",
  "5:7",
  "2:3",
  "9:16",
  "1:2",
  "9:21",
]);

const PROMPT_LIMIT = 7500;

export function fluxAspect(aspect: string): string {
  return ASPECTS.has(aspect) ? aspect : "3:4";
}

/** The request body. Images stay in the same order as the role lines. */
export function fluxBody(prompt: string, images: string[], aspect: string) {
  return {
    model: FLUX_MODEL,
    input: {
      prompt,
      images: images.slice(0, 10),
      aspect_ratio: fluxAspect(aspect),
      resolution: "1k",
      output_format: "jpeg",
      mode: "fast",
    },
  };
}

/**
 * Grok receives the full prompt. Cloudflare receives the same lines when they fit.
 * Past the limit, the scene, identity, camera, light, bust, and hip lines stay.
 */
export function adaptShootPrompt(engine: "grok" | "cloudflare", lines: string[], roles: string[]): string {
  if (engine === "grok") return lines.join(" ");
  const roleLine = roles.length
    ? `Reference roles, in this order. ${roles
        .map((role, index) => `Image ${index + 1}: ${role.replace(/\s+/g, " ").slice(0, 180)}`)
        .join(" ")} Do not swap these roles. The face photographs are identity only. Body size comes from the numbers, not from a body picture.`
    : "";
  const full = [roleLine, ...lines].filter(Boolean).join(" ");
  if (full.length <= PROMPT_LIMIT) return full;
  const kept = lines.filter((line) =>
    /Checklist|Reference lock|Bust lock|Hip lock|Bust values|Sensitivity lock|Camera lock|Place, shared|measurements:|Identity lock|Expression lock/.test(
      line,
    ),
  );
  const short = [roleLine, ...kept].filter(Boolean).join(" ");
  return short.length <= PROMPT_LIMIT ? short : `${short.slice(0, PROMPT_LIMIT - 1)}…`;
}

/** The activation flag accepts "on" or "true", ignoring surrounding spaces and letter case. */
export function cloudflareFlagOn(value: string | undefined): boolean {
  const flag = (value ?? "").trim().toLowerCase();
  return flag === "on" || flag === "true";
}

export function cloudflareReady(): boolean {
  return (
    cloudflareFlagOn(process.env.CLOUDFLARE_IMAGE) &&
    /^[a-f0-9]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "") &&
    (process.env.CLOUDFLARE_API_TOKEN?.trim().length ?? 0) >= 20
  );
}

/**
 * Cloudflare Free: FLUX.1 [schnell] on Workers AI. A separate engine from FLUX 3.1.
 * REST: POST /accounts/{account_id}/ai/run/@cf/black-forest-labs/flux-1-schnell  body { prompt, steps }
 * Text only: the model takes no reference images. Output is one square 1024x1024 JPEG, base64.
 * It draws on the Workers AI neuron allowance, which is shared by the whole account and limited per day.
 * CLOUDFLARE_SCHNELL_IMAGE=on or true switches it on, apart from the FLUX 3.1 switch.
 */

export const SCHNELL_MODEL = "@cf/black-forest-labs/flux-1-schnell";
/** Default step count. Measured: 172.8 neurons per image at 4 steps, 326.4 at 8. */
export const SCHNELL_STEPS = 4;
/** Longest prompt the model accepts. */
export const SCHNELL_PROMPT_LIMIT = 2048;
/** Measured neurons per image, used only when the response has no cf-ai-neurons header. */
export const SCHNELL_NEURONS: Record<4 | 8, number> = { 4: 172.8, 8: 326.4 };
/** Workers AI price: $0.011 per 1,000 neurons, after the shared daily allowance. */
export const NEURON_USD = 0.011 / 1000;
/** Workers AI free allocation shared across the account, resetting daily at 00:00 UTC (05:30 IST). */
export const SCHNELL_DAILY_FREE_NEURONS = 10_000;
/** Conservative safety margin applied to the per-image reservation before each schnell call. */
export const SCHNELL_RESERVE_FACTOR = 1.1;

export function schnellReady(): boolean {
  return (
    cloudflareFlagOn(process.env.CLOUDFLARE_SCHNELL_IMAGE) &&
    /^[a-f0-9]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "") &&
    (process.env.CLOUDFLARE_API_TOKEN?.trim().length ?? 0) >= 20
  );
}

/** Lines that carry STUDIO's clothing and sensitivity rules. They are never cut. */
const SCHNELL_SAFETY =
  /Sensitivity is |Sensitivity lock\.|Checklist\.|clothed fashion photograph|Do not generate nudity|Reference lock\.|Costume stays/;

/** Lines that only make sense when reference pictures are attached. Schnell gets none. */
const SCHNELL_IMAGE_ONLY = /^Image \d+ is |^Panel \d+ is |Reference roles/i;

function clipWords(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 1) return "";
  const cut = text.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  return (space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd() + "…";
}

/** Positive exposure/lighting cue for schnell without altering subject, framing, or composition. */
const SCHNELL_LIGHTING = "bright, evenly lit, well-exposed, high-key softbox lighting";

/**
 * Positive surface wording for text-bearing products (watches, screens, packaging).
 * Schnell has no negative prompt and can render meta-instructions as text, so only
 * positive visual phrasing is added.
 */
export function schnellSurfaceHints(text: string): string[] {
  const hints: string[] = [];
  if (/\b(watch|wristwatch|timepiece|chronograph|clock)\b/i.test(text)) {
    hints.push("blank unbranded dial, smooth clean watch face");
  }
  if (/\b(phone|smartphone|iphone|android|tablet|ipad|laptop|monitor|screen|display)\b/i.test(text)) {
    hints.push("screen off, smooth glossy black glass");
  }
  if (
    /\b(bottle|box|jar|can|package|packaging|label|perfume|cosmetic|skincare|carton|pouch|tube|tin|container|product)\b/i.test(
      text,
    )
  ) {
    hints.push("plain unlabeled packaging, smooth clean surface");
  }
  return hints;
}

export type SchnellSensitivity = "off" | "low" | "medium" | "high";

/**
 * Positive wording for each existing Content sensitivity level, for schnell only.
 * Schnell follows positive descriptions better than "no X" rules, and can draw
 * instruction-like sentences as text, so these are written as descriptions.
 * The level meanings match SENSITIVITIES in admin.ts, which Grok reads.
 */
const SCHNELL_SENSITIVITY: Record<SchnellSensitivity, string> = {
  off: "Modest professional fashion photograph. The outfit is modest and fully covering, with a high neckline, sleeves, covered shoulders, covered chest, covered midriff and a modest hemline, in professional commercial and editorial styling. One adult model only. If the requested outfit is more revealing, keep its garment and colour in a modest, fully covering version. Relaxed, professional pose and natural expression.",
  low: "Elegant, tasteful fashion photograph with subtle glamour, a modest neckline and little exposed skin, in a relaxed, confident pose.",
  medium:
    "Fashion-forward editorial photograph. Bold fashion, fashionable swimwear and editorial glamour are allowed, with a confident pose and a fashion-oriented silhouette, kept tasteful and non-explicit.",
  high: "Mature fashion-editorial photograph. Daring, revealing fashion and artistic sensuality are allowed, kept non-explicit, with confident poses.",
};

/** Platform safety for every schnell photograph of a person, at every sensitivity level. */
const SCHNELL_PERSON_SAFETY =
  "Every person shown is an adult, and the photograph is non-explicit.";

/** Product-only schnell photograph: objects alone, with nobody in the scene. */
const SCHNELL_PRODUCT_ONLY =
  "Product-only still life photograph of the objects alone, arranged on the surface, with an empty scene and nobody present.";

export function schnellSensitivityLines(level: SchnellSensitivity): string[] {
  return [SCHNELL_SENSITIVITY[level] ?? SCHNELL_SENSITIVITY.off, SCHNELL_PERSON_SAFETY];
}

/** Lines about a person that a product-only photograph must not carry. */
const SCHNELL_PERSON_LINE =
  /^(Identity lock|Expression lock|Bust lock|Body lock|Hip lock|Create a new photograph of|Create one new photograph)|\bmeasurements:|Bust values\.|Sensitivity is |Sensitivity lock\.|clothed fashion photograph|clothed photograph|face swap|same person|micro pores|human being|not a new person/i;


/** Product-only: reword the person-oriented scaffolding of the shoot lines so no person is implied. */
function productOnlyWording(line: string): string {
  return line
    .replace(/Place, shared by everyone:/g, "Scene:")
    .replace(/Dress (?:only )?[^.:]{1,60}? in (?:their costume|the costume of the main reference):/g, "Objects:")
    .replace(/Use this pose unless an interaction below changes how they relate:/g, "Arrangement:")
    .replace(/Expression, in words only, not from any picture and not from the persona photographs:/g, "Detail:")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sensitivity off: steer a revealing outfit or pose in the user's own words to its modest version,
 * keeping the garment and colour, instead of dropping the request.
 */
function modestWording(line: string): string {
  return line
    .replace(/\b(?:deep(?:ly)?[- ]|very[- ])?(?:plunging|low[- ]cut|low[- ]neck(?:line)?|revealing|cleavage[- ]baring|sweetheart)(?:\s+(neckline|neck|bodice|top|dress|gown))?/gi, (_m, noun) => (noun && /neck/i.test(noun) ? "high " + noun : "high-neck " + (noun ?? "neckline")))
    .replace(/\b(?:strapless|bandeau|backless|off[- ]the[- ]shoulder|halter)\b/gi, "high-neck, shoulder-covering")
    .replace(/\b(?:thin|spaghetti|delicate)[- ]straps?\b|\bspaghetti[- ]strap\b/gi, "sleeves")
    .replace(/\b(?:high|thigh[- ]high|deep)[- ]slit\b|\bslit\b/gi, "full-length skirt")
    .replace(/\b(?:lingerie|underwear|bikini|bralette|bodysuit|swimsuit|swimwear|bathing suit|monokini)\b/gi, "modest outfit")
    .replace(/\b(?:sports bra|bralette top|crop top|cropped top|bralet)\b/gi, "modest long-sleeve athletic top")
    .replace(/\b(?:sheer|see[- ]through|transparent)\b/gi, "opaque")
    .replace(/\b(?:bare|exposed|visible) (midriff|stomach|belly|legs|shoulders)\b/gi, "covered $1")
    .replace(/\bshowing the (?:stomach|midriff|belly)\b/gi, "covering the waist")
    .replace(/\b(?:slipping|sliding|falling) off (?:the |her |his )?shoulders\b/gi, "worn closed over the shoulders")
    .replace(/\bunbuttoned(?: low)?\b/gi, "buttoned to the collar")
    .replace(/\b(?:short hem|mini|micro)\b/gi, "knee-length hem")
    .replace(/\b(?:boudoir)\b/gi, "elegant indoor")
    .replace(/\b(?:lace)\b/gi, "smooth")
    .replace(/\b(?:low-rise|low rise)\b/gi, "high-waisted")
    .replace(/\bcover-up open\b/gi, "cover-up worn closed")
    .replace(/\b(?:seductive|sensual|sultry|provocative|sexy)\b/gi, "elegant")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A prompt for schnell within 2,048 characters.
 * The fixed lines (sensitivity or product-only wording, surface hints, lighting) are kept whole.
 * Only the descriptive lines are shortened, and lines that talk about attached pictures are
 * dropped because no picture is sent. In product-only mode every person-related line is dropped.
 */
export function schnellPrompt(
  lines: string[],
  level: SchnellSensitivity,
  options: { productOnly?: boolean } = {},
): string {
  const clean = (items: string[]) =>
    items.map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean);
  const productOnly = options.productOnly === true;
  const seen = new Set<string>();
  const descriptive = clean(lines).filter((line) => {
    if (seen.has(line) || SCHNELL_SAFETY.test(line) || SCHNELL_IMAGE_ONLY.test(line)) return false;
    if (productOnly && SCHNELL_PERSON_LINE.test(line)) return false;
    seen.add(line);
    return true;
  });
  const mapped = descriptive.map((line) => (productOnly ? productOnlyWording(line) : level === "off" ? modestWording(line) : line)).filter(Boolean);
  const rawBodyMapped = mapped.join(" ");
  const rawBody = descriptive.join(" ");
  const cues = [...schnellSurfaceHints(rawBody), SCHNELL_LIGHTING].join(", ");
  const fixed = (productOnly ? [SCHNELL_PRODUCT_ONLY] : schnellSensitivityLines(level)).join(" ");
  const suffix = [cues, fixed].filter(Boolean).join(" ");
  const room = SCHNELL_PROMPT_LIMIT - suffix.length - (suffix ? 1 : 0);
  const body = clipWords(rawBodyMapped, room);
  // The fixed lines are never cut.
  const lead = !productOnly && level === "off" ? SCHNELL_SENSITIVITY.off + " " : "";
  const full = body && suffix ? body + " " + suffix : body || suffix;
  if (!lead) return full;
  // Keep the lead and the fixed suffix whole; shorten only the descriptive middle.
  const middleRoom = SCHNELL_PROMPT_LIMIT - lead.length - (suffix ? suffix.length + 1 : 0);
  const middle = clipWords(rawBodyMapped, middleRoom);
  return (lead + (middle && suffix ? middle + " " + suffix : middle || suffix)).trim();
}

/** Neurons from the cf-ai-neurons response header, or null when it is missing or not a number. */
export function neuronsOf(header: string | null): number | null {
  if (header === null || header.trim() === "") return null;
  const value = Number(header);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
