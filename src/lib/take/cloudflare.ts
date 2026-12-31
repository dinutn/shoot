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
