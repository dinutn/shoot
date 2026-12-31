import { createServerFn } from "@tanstack/react-start";
import jpegJs from "jpeg-js";
import { authMiddleware } from "@/lib/auth/middleware";
import { parseGrokPost, grokPostTarget, isGrokImageUrl, scrapeGrokImages } from "@/lib/take/grok-link";
import {
  captionFromDescription,
  extractCarouselImages,
  extractImageUrls,
  extractVideoUrls,
  handleFromMeta,
  instagramTarget,
  isAllowedImageHost,
  isInstagramHost,
  metaContent,
  pickBestImages,
} from "@/lib/take/ig-parse";
import {
  adaptShootPrompt,
  cloudflareReady,
  FLUX_LIST_USD,
  FLUX_MODEL,
  fluxBody,
  NEURON_USD,
  neuronsOf,
  SCHNELL_MODEL,
  SCHNELL_NEURONS,
  SCHNELL_PROMPT_LIMIT,
  SCHNELL_STEPS,
  schnellPrompt,
  schnellReady,
} from "@/lib/take/cloudflare";
import { SCENE_PARTS, SHOTS, bodyViewLabel, bustLook, bustShapeLabel, bustSolve, bustValues, bustWithPicture, defaultItemLine, defaultScaleLock, hipLook, modelSex, readScale, normalizeAperture, normalizeFraming, normalizeLens, normalizeLight, normalizeNatural, normalizePattern, normalizeRatio, normalizeShot, normalizeTime, readBodyForm, viewScore, type Analysis, type AspectId, type BodyForm, type DefaultScale, type FrameGen, type LightMode, type LightPattern, type LightRatio, type ModelSex, type NaturalLight, type ScenePartId, type TimeOfDay } from "@/lib/take/types";
import { normalizeEngine, normalizeSensitivity, sensitivityLock, sensitivityText } from "@/lib/take/admin";
import { shotsFromReading } from "@/lib/take/shots";

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const ASPECTS = new Set<AspectId>(["1:1", "3:4", "9:16"]);
const SCENE_USES = Object.fromEntries(SCENE_PARTS.map((part) => [part.id, part.uses])) as Record<ScenePartId, string>;

type XaiResult = { ok: true; json: unknown } | { ok: false; error: string };

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function coded(code: string, reason: string): string {
  let clean = reason.replace(/^GEN-[A-Z0-9]+\s·\s/, "").trim();
  if (/abort|timeout/i.test(clean)) {
    clean =
      code === "READ"
        ? "Reading the reference timed out."
        : "The image service timed out before the photograph was finished.";
  } else if (/fetch failed|network|econnreset|socket|other side closed/i.test(clean)) {
    clean = "The connection to the image service dropped.";
  }
  return `GEN-${code} · ${clean}`.slice(0, 420);
}

function readError(json: unknown, status: number): string {
  let reason = "";
  if (json && typeof json === "object") {
    const record = json as { error?: { message?: string; code?: string } | string; message?: string; code?: string };
    if (typeof record.error === "string" && record.error) reason = record.error;
    else if (record.error && typeof record.error === "object" && record.error.message) reason = record.error.message;
    else if (typeof record.message === "string") reason = record.message;
    const apiCode =
      (record.error && typeof record.error === "object" && record.error.code) ||
      (typeof record.code === "string" ? record.code : "");
    if (apiCode && reason) reason = `${apiCode}: ${reason}`;
  }
  if (!reason && (status === 401 || status === 403)) reason = "Image generation isn’t available right now.";
  if (!reason && status === 429) reason = "The image service is busy. Wait a moment and try again.";
  if (!reason) reason = "The image service returned an error.";
  return coded(String(status), reason);
}

async function xai(path: string, body: unknown, timeoutMs = 90_000): Promise<XaiResult> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return { ok: false, error: coded("KEY", "Image generation isn’t available in this preview yet.") };
  let response: Response;
  try {
    response = await fetch(`https://api.x.ai/v1${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) return { ok: false, error: readError(json, response.status) };
    return { ok: true, json };
  } catch (error) {
    return { ok: false, error: coded("NET", errorMessage(error, "The image service didn’t respond.")) };
  }
}

function messageText(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const choice = (json as { choices?: { message?: { content?: unknown } }[] }).choices?.[0];
  const content = choice?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part && typeof part.text === "string") return part.text;
        return "";
      })
      .join("");
  }
  return "";
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Couldn’t structure that reading. Try again.");
  return JSON.parse(text.slice(start, end + 1));
}

function asText(value: unknown, fallback = "Unclear from these photos"): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : fallback;
}

function asScore(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function readForm(value: unknown): BodyForm | null {
  return readBodyForm(value);
}

function asMeasure(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function assertDataUrl(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("data:image/")) throw new Error(`${label} isn’t a photo.`);
  if (trimmed.length > 2_000_000) throw new Error(`${label} is too large. Use a smaller photo.`);
  return trimmed;
}

async function fetchHtml(url: string): Promise<{ html: string; finalUrl: string; status: number }> {
  const response = await fetch(url, {
    redirect: "follow",
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(15_000),
  });
  return { html: await response.text(), finalUrl: response.url, status: response.status };
}

async function resolveMediaUrl(mediaUrl: string): Promise<string | null> {
  try {
    const response = await fetch(mediaUrl, {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "image/avif,image/webp,image/*,*/*" },
      signal: AbortSignal.timeout(15_000),
    });
    const type = response.headers.get("content-type") ?? "";
    if (response.ok && type.startsWith("image/") && isAllowedImageHost(response.url)) return response.url;
  } catch {
    return null;
  }
  return null;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function downloadImage(url: string, allow: (raw: string) => boolean): Promise<string> {
  if (!allow(url)) throw new Error("That image host isn’t allowed.");
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": UA, Accept: "image/avif,image/webp,image/*,*/*" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok || !allow(response.url)) throw new Error("Couldn’t download that image.");
  const type = (response.headers.get("content-type") ?? "").split(";")[0] || "";
  if (!type.startsWith("image/")) throw new Error("That link isn’t an image.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > 8_000_000) throw new Error("That image is too large.");
  return bytesToDataUrl(bytes, type);
}

function publicImageUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (/^(10\.|127\.|0\.0\.0\.0|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

async function imageJsonToDataUrl(json: unknown): Promise<string> {
  const record = json as { data?: { b64_json?: string; url?: string; mime_type?: string }[]; url?: string };
  const first = record?.data?.[0];
  if (first?.b64_json) {
    const mime = first.mime_type?.startsWith("image/") ? first.mime_type : "image/jpeg";
    return `data:${mime};base64,${first.b64_json}`;
  }
  const remote = first?.url || record?.url;
  if (remote && remote.startsWith("https://")) {
    let last = "Couldn’t download the generated image.";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(remote, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) {
          last = "Couldn’t download the generated image.";
        } else {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.byteLength) {
            const mime = (response.headers.get("content-type") ?? "image/jpeg").split(";")[0] || "image/jpeg";
            return bytesToDataUrl(bytes, mime);
          }
          last = "The image service returned an empty file.";
        }
      } catch (error) {
        last = errorMessage(error, "Couldn’t download the generated image.");
      }
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    throw new Error(/abort|timeout/i.test(last) ? "The photograph was ready, but saving it timed out. Shoot it again." : last);
  }
  throw new Error("The image service returned nothing.");
}

export const fetchInstagram = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { url?: unknown }).url !== "string") {
      throw new Error("Paste a link first.");
    }
    const url = (input as { url: string }).url.trim();
    if (!url) throw new Error("Paste a link first.");
    if (url.length > 600) throw new Error("That link is too long.");
    return { url };
  })
  .handler(async ({ data }) => {
    try {
      let target = instagramTarget(data.url);
      if (!target.ok && isInstagramHost(data.url)) {
        const hopped = await fetchHtml(data.url);
        target = instagramTarget(hopped.finalUrl);
        if (!target.ok) {
          const found = hopped.html.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
          if (found?.[1]) target = instagramTarget(`https://www.instagram.com/p/${found[1]}/`);
        }
      }
      if (!target.ok) return { ok: false as const, error: target.error };
      if (target.type === "cdn") {
        return { ok: true as const, images: [target.imageUrl], caption: "", handle: "" };
      }
      const embed = await fetchHtml(target.embedUrl).catch(() => null);
      let sidecar = embed ? extractCarouselImages(embed.html) : [];
      if (sidecar.length < 2) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        const again = await fetchHtml(target.embedUrl).catch(() => null);
        const more = again ? extractCarouselImages(again.html) : [];
        if (more.length > sidecar.length) sidecar = more;
      }
      const page = sidecar.length > 1 ? null : await fetchHtml(target.pageUrl).catch(() => null);
      if (!sidecar.length && page && (page.status === 404 || page.status === 401 || page.status === 403)) {
        return { ok: false as const, error: "Instagram wouldn’t open that post. It may be private or removed." };
      }
      if (!sidecar.length && page) sidecar = extractCarouselImages(page.html);
      const media = await resolveMediaUrl(target.mediaUrl);
      const urls = sidecar.length
        ? [...sidecar, ...(media ? [media] : [])]
        : [
            ...(page ? extractImageUrls(page.html) : []),
            ...(embed ? extractImageUrls(embed.html) : []),
            ...(media ? [media] : []),
          ];
      const images = pickBestImages(urls, 20);
      if (!images.length) {
        return {
          ok: false as const,
          error: "No stills on that link. Private posts, some reels, and profiles don’t expose frames. Upload the pictures instead.",
        };
      }
      const description = page ? metaContent(page.html, "og:description") || metaContent(page.html, "name=\"description\"") : "";
      const title = page ? metaContent(page.html, "og:title") : "";
      return {
        ok: true as const,
        images,
        caption: captionFromDescription(description),
        handle: handleFromMeta(title, description),
      };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that Instagram link.") };
    }
  });

export const pullImage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { url?: unknown }).url !== "string") {
      throw new Error("Missing image.");
    }
    const url = (input as { url: string }).url.trim();
    if (!isAllowedImageHost(url)) throw new Error("That image host isn’t allowed.");
    return { url };
  })
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, dataUrl: await downloadImage(data.url, isAllowedImageHost) };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t download that image.") };
    }
  });

export const pullPublicImage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { url?: unknown }).url !== "string") {
      throw new Error("Missing image.");
    }
    const url = (input as { url: string }).url.trim();
    if (!publicImageUrl(url)) throw new Error("Use a public https image link.");
    return { url };
  })
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, dataUrl: await downloadImage(data.url, publicImageUrl) };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t download that image.") };
    }
  });

const REFERENCE_VIDEO_BYTES = 16_000_000;

function videoUrlsIn(html: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const candidate = value.replace(/\\u0026/g, "&").replace(/\\\//g, "/").replace(/&/g, "&").trim();
    if (!candidate.startsWith("https://") || seen.has(candidate) || !publicImageUrl(candidate)) return;
    seen.add(candidate);
    found.push(candidate);
  };
  for (const match of html.matchAll(/property=["']og:video(?::url)?["']\s+content=["']([^"']+)["']/gi)) {
    if (match[1]) push(match[1]);
  }
  for (const match of html.matchAll(/https:\/\/[^"'\\\s<>]+\.(?:mp4|webm|mov)(?:\?[^"'\\\s<>]*)?/gi)) {
    push(match[0]);
  }
  return found;
}

async function resolveInstagramVideo(raw: string): Promise<string> {
  let target = instagramTarget(raw);
  if (!target.ok && isInstagramHost(raw)) {
    const hopped = await fetchHtml(raw);
    target = instagramTarget(hopped.finalUrl);
    if (!target.ok) {
      const found = hopped.html.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
      if (found?.[1]) target = instagramTarget(`https://www.instagram.com/reel/${found[1]}/`);
    }
  }
  if (!target.ok) throw new Error(target.error);
  if (target.type === "cdn") {
    if (/\.mp4$/i.test(new URL(target.imageUrl).pathname)) return target.imageUrl;
    throw new Error("That link is a picture. Paste it on a photo shoot.");
  }
  const embed = await fetchHtml(target.embedUrl).catch(() => null);
  const page = await fetchHtml(target.pageUrl).catch(() => null);
  const videos = extractVideoUrls(`${embed?.html ?? ""}\n${page?.html ?? ""}`);
  if (!videos.length) {
    throw new Error("That Instagram post has no video. Paste a reel, or use the photo link on a shoot.");
  }
  return videos[0];
}

async function resolveReferenceVideo(raw: string): Promise<string> {
  const pageUrl = raw.trim();
  if (!publicImageUrl(pageUrl)) throw new Error("Use a public https video link.");
  if (isInstagramHost(pageUrl) || instagramTarget(pageUrl).ok) return resolveInstagramVideo(pageUrl);
  const path = new URL(pageUrl).pathname;
  if (/\.(mp4|webm|mov)$/i.test(path)) return pageUrl;
  const target = grokPostTarget(pageUrl);
  if (!target) return pageUrl;
  const page = await fetchHtml(target.id ? `https://grok.com/imagine/post/${target.id}` : target.page);
  let parsed = null;
  const match = page.html.match(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i);
  if (match?.[1]) {
    try {
      parsed = parseGrokPost(JSON.parse(match[1]), target.seed);
    } catch {
      parsed = null;
    }
  }
  if (parsed?.kind === "video" && parsed.mediaUrl && publicImageUrl(parsed.mediaUrl)) return parsed.mediaUrl;
  if (parsed?.kind === "image") throw new Error("That link is an image. Paste it on a photo shoot.");
  const video = videoUrlsIn(page.html)[0];
  if (video) return video;
  throw new Error("That link has no video. Paste a Grok video, an Instagram reel, or a public mp4 link.");
}

async function downloadReferenceVideo(url: string): Promise<string> {
  if (!publicImageUrl(url)) throw new Error("Use a public https video link.");
  const headers: Record<string, string> = { "User-Agent": UA, Accept: "video/mp4,video/*,*/*" };
  if (isAllowedImageHost(url)) headers.Referer = "https://www.instagram.com/";
  const response = await fetch(url, {
    redirect: "follow",
    headers,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok || !publicImageUrl(response.url)) throw new Error("Couldn’t download that video.");
  const mime = (response.headers.get("content-type") ?? "").split(";")[0] || "";
  const bytes = new Uint8Array(await response.arrayBuffer());
  const tag = bytes.length > 12 ? String.fromCharCode(...bytes.subarray(4, 8)) : "";
  if (!mime.startsWith("video/") && tag !== "ftyp") throw new Error("That link isn’t a video.");
  if (bytes.byteLength > REFERENCE_VIDEO_BYTES) {
    throw new Error("That video is too large. Use one under about 16 MB, then choose up to 8.7 seconds.");
  }
  return bytesToDataUrl(bytes, mime.startsWith("video/") ? mime : "video/mp4");
}

/** A Grok video, an Instagram reel, or a public mp4, saved so a new clip can follow it. */
export const pullReferenceVideo = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { url?: unknown }).url !== "string") {
      throw new Error("Paste a video link.");
    }
    const url = (input as { url: string }).url.trim();
    if (!url) throw new Error("Paste a video link.");
    if (url.length > 600) throw new Error("That link is too long.");
    return { url };
  })
  .handler(async ({ data }) => {
    try {
      const videoUrl = await resolveReferenceVideo(data.url);
      return { ok: true as const, dataUrl: await downloadReferenceVideo(videoUrl) };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that video link.") };
    }
  });

export const readGrokImagine = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { url?: unknown }).url !== "string") {
      throw new Error("Paste a Grok Imagine link.");
    }
    const url = (input as { url: string }).url.trim();
    if (!url) throw new Error("Paste a Grok Imagine link.");
    return { url };
  })
  .handler(async ({ data }) => {
    try {
      const target = grokPostTarget(data.url);
      if (!target) return { ok: false as const, error: "Paste a Grok Imagine image or video link." };
      if (!target.id && isGrokImageUrl(target.page)) {
        const dataUrl = await downloadImage(target.page, isGrokImageUrl).catch(() => "");
        if (!dataUrl) return { ok: false as const, error: "Couldn’t download that Grok image." };
        return {
          ok: true as const,
          kind: "image" as const,
          seed: target.seed,
          visualIdentity: "",
          voice: "",
          model: "",
          prompt: "",
          posterDataUrl: dataUrl,
          references: [],
        };
      }
      const page = await fetchHtml(target.id ? `https://grok.com/imagine/post/${target.id}` : target.page);
      let parsed = null;
      const match = page.html.match(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i);
      if (match?.[1]) {
        try {
          parsed = parseGrokPost(JSON.parse(match[1]), target.seed);
        } catch {
          parsed = null;
        }
      }
      if (!parsed) {
        const jsonStart = page.html.indexOf("{");
        if (jsonStart >= 0) {
          try {
            parsed = parseGrokPost(JSON.parse(page.html.slice(jsonStart)), target.seed);
          } catch {
            parsed = null;
          }
        }
      }
      const scraped = scrapeGrokImages(page.html);
      let posterDataUrl = "";
      const posterCandidates = [parsed?.posterUrl ?? "", ...scraped];
      if (target.id) posterCandidates.push(`https://grok.com/imagine/post/${target.id}/image`);
      for (const candidate of posterCandidates) {
        if (!candidate || !isGrokImageUrl(candidate)) continue;
        posterDataUrl = await downloadImage(candidate, isGrokImageUrl).catch(() => "");
        if (posterDataUrl) break;
      }
      const references: { label: string; dataUrl: string }[] = [];
      const extra = [
        ...(parsed?.references.map((item) => item.url) ?? []),
        ...scraped.filter((url) => url !== parsed?.posterUrl),
      ];
      for (const url of extra) {
        if (references.length >= 5 || !isGrokImageUrl(url)) continue;
        const dataUrl = await downloadImage(url, isGrokImageUrl).catch(() => "");
        if (dataUrl && dataUrl !== posterDataUrl) references.push({ label: "Reference", dataUrl });
      }
      if (!posterDataUrl && !references.length) {
        return {
          ok: false as const,
          error: "Couldn’t read an image from that Grok link. Open it, copy the picture, and paste it on the person.",
        };
      }
      return {
        ok: true as const,
        kind: parsed?.kind ?? "image",
        seed: parsed?.seed || target.seed,
        visualIdentity: parsed?.visualIdentity ?? "",
        voice: parsed?.voice ?? "",
        model: parsed?.model ?? "",
        prompt: parsed?.prompt ?? "",
        posterDataUrl,
        references,
      };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that Grok Imagine link.") };
    }
  });

function emptyAnalysis(reason: string): Analysis {
  return {
    refused: true,
    reason,
    face: { shape: "", eyes: "", brows: "", nose: "", lips: "", skin: "", marks: "" },
    hair: { type: "", length: "", color: "", texture: "", style: "" },
    body: { type: "", build: "", proportions: "", form: null },
    stature: { heightCm: null, weightKg: null, note: "" },
    presentation: "",
    brief: "",
    imagePrompt: "",
    confidence: null,
  };
}

export const drawBodyFigure = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Add a body photo first.");
    const record = input as { images?: unknown; views?: unknown; sizes?: unknown };
    if (!Array.isArray(record.images) || !record.images.length) throw new Error("Add a body photo first.");
    const images = record.images
      .filter((item): item is string => typeof item === "string")
      .slice(0, 5)
      .map((item) => assertDataUrl(item, "A body photo"));
    const views = Array.isArray(record.views)
      ? record.views.filter((item): item is string => typeof item === "string").slice(0, images.length)
      : [];
    const sizes = typeof record.sizes === "string" ? record.sizes.trim().slice(0, 500) : "";
    return { images, views, sizes };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const named = data.images
      .map((_, index) => {
        const view = data.views[index] || "body";
        return `Image ${index + 1} is the ${view} view of the same clothed body.`;
      })
      .join(" ");
    return editPhotograph({
      model: "grok-imagine-image-2.0",
      prompt: `${named} ${data.sizes} Draw one clothed measurement diagram on a plain off-white background. Two ink outlines of that same person standing straight, wearing a plain fitted top and trousers: front view on the left, side view on the right. Match the photographs for upper-arm width, chest width, waist, hip, glute, and thigh. Do not slim or enlarge the chest. Keep the clothes on. No face, no scene, no text.`,
      images: data.images.map((url) => ({ type: "image_url", url })),
      aspect_ratio: "1:1",
      resolution: "1k",
      quality: "low",
      response_format: "url",
      n: 1,
    });
  });

export const measureDefault = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Add a picture first.");
    const record = input as { name?: unknown; image?: unknown };
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 40) : "";
    if (!name) throw new Error("Name the default first.");
    const image = typeof record.image === "string" ? assertDataUrl(record.image, "The default picture") : "";
    if (!image) throw new Error("Add a picture first.");
    return { name, image };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0,
        max_tokens: 400,
        messages: [
          {
            role: "system",
            content:
              "You measure one worn object in a photograph. Reply with JSON only. Sizes are head-widths: divide the object by the width of that person's head, cheek to cheek. Do not beautify and do not guess a flattering size.",
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `The object is ${data.name}. Measure the object that is actually in this picture, against the head of the person wearing it. length is its longest span in head-widths, one decimal. width is its widest part in head-widths, one decimal. sits is where it rests on the body, in a few words, such as "mid-chest" or "on the wrist". If the head is cropped out, estimate the head width from the neck and shoulders. If no person is visible, set length and width to null and sits to "". Return JSON with keys length, width, sits.`,
              },
              { type: "image_url", image_url: { url: data.image } },
            ],
          },
        ],
      },
      40_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    const scale = readScale(extractJson(messageText(result.json)));
    if (!scale) return { ok: false as const, error: "Couldn’t measure that picture. Use one that shows the object on the person." };
    return { ok: true as const, scale };
  });

export const keepDefaultItem = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Add a picture first.");
    const record = input as { name?: unknown; image?: unknown };
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 40) : "";
    if (!name) throw new Error("Name the default first.");
    const image = typeof record.image === "string" ? assertDataUrl(record.image, "The default picture") : "";
    if (!image) throw new Error("Add a picture first.");
    return { name, image };
  })
  .handler(async ({ data }) => {
    const image = await isolateDefaultItem(data.image, data.name);
    return { ok: true as const, dataUrl: image };
  });

export const analyzePersona = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Add a photo first.");
    const record = input as { images?: unknown; faceCount?: unknown; note?: unknown; views?: unknown; sex?: unknown };
    if (!Array.isArray(record.images) || !record.images.length) throw new Error("Add a photo first.");
    const images = record.images.filter((item): item is string => typeof item === "string").slice(0, 12).map((item) => assertDataUrl(item, "A persona photo"));
    const faceCount = typeof record.faceCount === "number" ? Math.max(0, Math.min(images.length, Math.round(record.faceCount))) : 0;
    const note = typeof record.note === "string" ? record.note.trim().slice(0, 700) : "";
    const views = Array.isArray(record.views)
      ? record.views.filter((item): item is string => typeof item === "string").slice(0, images.length)
      : [];
    const sex = modelSex(record.sex);
    return { images, faceCount, note, views, sex };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0.1,
        max_tokens: 2000,
        messages: [
          {
            role: "system",
            content:
              "You read photographs of one adult for a private casting note. Reply with JSON only. Describe the real face and body. Do not beautify. If the photos are not of a person, set refused true.",
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `${data.sex === "male" ? "This adult is a man. Measure chest width, not breast volume. Do not set a bust shape or a cup. form.gluteShape is one of flat, square, round, athletic." : "This adult is a woman. form.bustShape is one of round, teardrop, bell, east-west, slender, asymmetric. form.cup is one of AA, A, B, C, D, DD, E, F, G, H. form.gluteShape is one of round, heart, square, inverted."} ${data.views.length ? data.views.map((view, index) => `Image ${index + 1} is ${view === "face" ? "a face photo" : view === "body" ? "a clothed body photo with no view marked" : `the ${view} view of the clothed body`}.`).join(" ") : `The first ${data.faceCount} image${data.faceCount === 1 ? " is a face photo" : "s are face photos"}. The rest are clothed body photos.`} ${data.note ? `Extra identity note: ${data.note}` : ""} The body photos may be casual ones: seated, turned, cropped, or in loose clothes. Judge the real body from whatever they show together, allowing for the pose, the camera angle, the lens and the clothes. Always give body type, build and all six sizes, even when no straight view exists. In form.estimated list the names of the sizes that no photograph shows clearly. In photos add one entry for each body image: image (its number) and view (front, back, side, upper or lower; upper or lower only when just that half of the body shows). Measure the body that is actually in the photographs. Do not use a standard fashion figure and do not beautify. Every size is divided by the head width. Front view sets chest, waist, hip, and thigh width. Chest is the width at the fullest part of the chest, not the ribcage under it. Upper view sets upper-arm width and chest. Lower view sets hip and thigh width. Side or back view sets glute depth. Measure inside loose clothes, not the garment's flare. Set sideMeasured true only if a side or back view was provided. The glute shape is the clothed silhouette, not a nude description. Return JSON with keys refused, reason, face (shape, eyes, brows, nose, lips, skin, marks), hair (type, length, color, texture, style), body (type, build, proportions), stature (heightCm, weightKg, note), presentation, brief, imagePrompt, confidence (face, body, faceTips, bodyTips), form (upperArm, chest, waist, hip, glute, thigh, bustShape, cup, gluteShape, sideMeasured, estimated), photos. imagePrompt must include the chest or bust width, the glute size and glute shape, and the other sizes, and must not include clothes, pose, or place.`,
              },
              ...data.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
            ],
          },
        ],
      },
      60_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    try {
      const record = extractJson(messageText(result.json)) as Record<string, unknown>;
      const refused = record.refused === true;
      const face = (record.face ?? {}) as Record<string, unknown>;
      const hair = (record.hair ?? {}) as Record<string, unknown>;
      const body = (record.body ?? {}) as Record<string, unknown>;
      const stature = (record.stature ?? {}) as Record<string, unknown>;
      const confidence = (record.confidence ?? {}) as Record<string, unknown>;
      const analysis: Analysis = refused
        ? emptyAnalysis(asText(record.reason, "Those photos couldn’t be read as one person."))
        : {
            refused: false,
            reason: "",
            face: {
              shape: asText(face.shape, ""),
              eyes: asText(face.eyes, ""),
              brows: asText(face.brows, ""),
              nose: asText(face.nose, ""),
              lips: asText(face.lips, ""),
              skin: asText(face.skin, ""),
              marks: asText(face.marks, ""),
            },
            hair: {
              type: asText(hair.type, ""),
              length: asText(hair.length, ""),
              color: asText(hair.color, ""),
              texture: asText(hair.texture, ""),
              style: asText(hair.style, ""),
            },
            body: {
              type: asText(body.type, ""),
              build: asText(body.build, ""),
              proportions: asText(body.proportions, ""),
              form: readForm(record.form),
            },
            stature: {
              heightCm: asMeasure(stature.heightCm, 120, 220),
              weightKg: asMeasure(stature.weightKg, 35, 200),
              note: asText(stature.note, "Visual guess only. Photos rarely show scale, so this can be far off. Not a measurement."),
            },
            presentation: asText(record.presentation, ""),
            brief: asText(typeof record.brief === "string" ? record.brief : record.castingBrief, ""),
            imagePrompt: asText(record.imagePrompt, "").slice(0, 900),
            confidence: {
              face: asScore(confidence.face) ?? 0,
              body: asScore(confidence.body) ?? 0,
              faceTips: Array.isArray(confidence.faceTips) ? confidence.faceTips.filter((item): item is string => typeof item === "string").slice(0, 4) : [],
              bodyTips: Array.isArray(confidence.bodyTips) ? confidence.bodyTips.filter((item): item is string => typeof item === "string").slice(0, 4) : [],
              photoKey: "",
            },
          };
      const views = data.images.map(() => "");
      if (Array.isArray(record.photos))
        for (const entry of record.photos) {
          const item = (entry ?? {}) as { image?: unknown; view?: unknown };
          const index = Math.round(Number(item.image)) - 1;
          const view = typeof item.view === "string" ? item.view.trim().toLowerCase() : "";
          if (index >= data.faceCount && index < views.length && bodyViewLabel(view)) views[index] = view;
        }
      /** What each image shows, in the order they were sent. Empty for faces and unknowns. */
      return { ok: true as const, analysis, views };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that person.") };
    }
  });

export const draftCaption = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Nothing to caption.");
    const record = input as { name?: unknown; brief?: unknown; source?: unknown };
    return {
      name: typeof record.name === "string" ? record.name.trim().slice(0, 80) : "",
      brief: typeof record.brief === "string" ? record.brief.trim().slice(0, 600) : "",
      source: typeof record.source === "string" ? record.source.trim().slice(0, 1200) : "",
    };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0.4,
        max_tokens: 220,
        messages: [
          {
            role: "user",
            content: `Write one short Instagram caption in the voice of a personal photograph. No hashtags. Person: ${data.name || "someone"}. Note: ${data.brief || "none"}. The reference caption, for mood only, not to copy: ${data.source || "none"}. Return JSON with key caption.`,
          },
        ],
      },
      30_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    try {
      const parsed = extractJson(messageText(result.json)) as { caption?: unknown };
      const caption = asText(parsed.caption, "").slice(0, 400);
      if (!caption) return { ok: false as const, error: "No caption came back." };
      return { ok: true as const, caption };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t draft a caption.") };
    }
  });

function validateTake(input: unknown) {
  if (!input || typeof input !== "object") throw new Error("Nothing to shoot.");
  const record = input as Record<string, unknown>;
  const faceDataUrls = Array.isArray(record.faceDataUrls)
    ? record.faceDataUrls.filter((item): item is string => typeof item === "string").slice(0, 4).map((item) => assertDataUrl(item, "A face photo"))
    : [];
  const bodyDataUrl = typeof record.bodyDataUrl === "string" && record.bodyDataUrl.trim() ? assertDataUrl(record.bodyDataUrl, "The body photo") : "";
  const sceneDataUrl = typeof record.sceneDataUrl === "string" && record.sceneDataUrl.trim() ? assertDataUrl(record.sceneDataUrl, "The main reference") : "";
  const anchorDataUrl = typeof record.anchorDataUrl === "string" && record.anchorDataUrl.trim() ? assertDataUrl(record.anchorDataUrl, "The earlier photograph") : "";
  if (!anchorDataUrl && !sceneDataUrl) throw new Error("Choose a main reference.");
  const aspect = typeof record.aspect === "string" && ASPECTS.has(record.aspect as AspectId) ? (record.aspect as AspectId) : "3:4";
  const imagePrompt = typeof record.imagePrompt === "string" ? record.imagePrompt.trim().slice(0, 900) : "";
  const note = typeof record.note === "string" ? record.note.trim().slice(0, 400) : "";
  const overrides: { id: ScenePartId; note: string; dataUrl?: string }[] = [];
  if (Array.isArray(record.overrides)) {
    for (const item of record.overrides) {
      if (!item || typeof item !== "object") continue;
      const id = (item as { id?: unknown }).id;
      if (typeof id !== "string" || !SCENE_PARTS.some((part) => part.id === id)) continue;
      const text = typeof (item as { note?: unknown }).note === "string" ? (item as { note: string }).note.trim().slice(0, 280) : "";
      const raw = (item as { dataUrl?: unknown }).dataUrl;
      const dataUrl = typeof raw === "string" && raw.trim() ? assertDataUrl(raw, "An override picture") : undefined;
      if (!text && !dataUrl) continue;
      overrides.push({ id: id as ScenePartId, note: text, dataUrl });
    }
  }
  const jobRaw = typeof record.jobId === "string" ? record.jobId.trim() : "";
  const jobId = /^[0-9a-f-]{16,80}$/i.test(jobRaw) ? jobRaw : "";
  const interaction = typeof record.interaction === "string" ? record.interaction.trim().slice(0, 80) : "";
  const wantsProduct = record.productOnly === true;
  if (wantsProduct && normalizeEngine(record.engine) !== "cloudflare-schnell") {
    throw new Error("Product-only shoots need the Cloudflare Free (FLUX.1 schnell) engine. Choose that engine, or switch the shoot subject back to a person.");
  }
  // Product-only carries no person, so the person checks below are skipped for it only.
  const people = wantsProduct ? [] : readPeople(record, faceDataUrls, bodyDataUrl, imagePrompt);
  if (!wantsProduct && !people.length) throw new Error("Choose a person.");
  if (!wantsProduct && !faceDataUrls.length && !people.some((person) => person.faceDataUrls.length)) throw new Error("Add a face photo.");
  if (!wantsProduct && !anchorDataUrl && !bodyDataUrl && !people.some((person) => person.bodyDataUrl)) {
    throw new Error("Add a clothed body photo.");
  }
  for (const person of wantsProduct ? [] : people) {
    if (!person.faceDataUrls.length) throw new Error(`Add a face photo for ${person.name}.`);
    if (!anchorDataUrl && !person.bodyDataUrl) throw new Error(`Add a clothed body photo for ${person.name}.`);
  }
  return {
    faceDataUrls,
    bodyDataUrl,
    sceneDataUrl,
    imagePrompt,
    note,
    aspect,
    overrides,
    jobId,
    anchorDataUrl,
    realistic: record.realistic === true,
    amateur: record.amateur === true,
    bio: record.bio === true,
    photo: record.photo === true,
    light: normalizeLight(record.light),
    lightRatio: normalizeRatio(record.lightRatio),
    lightPattern: normalizePattern(record.lightPattern),
    timeOfDay: normalizeTime(record.timeOfDay),
    naturalLight: normalizeNatural(record.naturalLight, record.light),
    framing: normalizeFraming(record.framing),
    shot: normalizeShot(record.shot),
    lens: normalizeLens(record.lens),
    aperture: normalizeAperture(record.aperture),
    sensitivity: normalizeSensitivity(record.sensitivity),
    bustSend: record.bustSend === "prompt" ? "prompt" : "image",
    engine: normalizeEngine(record.engine),
    // Product-only: a schnell photograph of objects alone. Only honoured for the schnell engine.
    productOnly: record.productOnly === true && normalizeEngine(record.engine) === "cloudflare-schnell",
    interaction,
    people,
  };
}

function readDefaults(value: unknown): { name: string; note: string; dataUrl: string; scale: DefaultScale | null }[] {
  if (!Array.isArray(value)) return [];
  const items: { name: string; note: string; dataUrl: string; scale: DefaultScale | null }[] = [];
  for (const item of value.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { name?: unknown; note?: unknown; dataUrl?: unknown; scale?: unknown };
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    if (!name) continue;
    const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 160) : "";
    const dataUrl = typeof raw.dataUrl === "string" && raw.dataUrl.trim() ? assertDataUrl(raw.dataUrl, name) : "";
    items.push({ name, note, dataUrl, scale: readScale(raw.scale) });
  }
  return items;
}

/** Every photo of one kind on one picture, with its views in reading order. */
type ViewSheet = { dataUrl: string; count: number; views: string[] };

function readSheet(value: unknown): ViewSheet | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { dataUrl?: unknown; count?: unknown; views?: unknown };
  if (typeof raw.dataUrl !== "string" || !raw.dataUrl.trim()) return null;
  const count = Math.max(1, Math.min(6, Math.round(Number(raw.count)) || 1));
  const views = Array.isArray(raw.views)
    ? raw.views.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 20)).slice(0, count)
    : [];
  return { dataUrl: assertDataUrl(raw.dataUrl, "The photo sheet"), count, views };
}

function readPeople(
  record: Record<string, unknown>,
  fallbackFaces: string[],
  fallbackBody: string,
  fallbackPrompt: string,
): { name: string; imagePrompt: string; sizes: string; bust: number | null; bustShape: string; cup: string; sex: ModelSex; glute: number | null; gluteShape: string; waist: number | null; hip: number | null; thigh: number | null; faceDataUrls: string[]; bodyDataUrl: string; bodyRefs: { dataUrl: string; view: string }[]; faceSheet: ViewSheet | null; faceWhole: boolean; bodySheet: ViewSheet | null; costumeNote: string; costumeDataUrl: string; defaults: { name: string; note: string; dataUrl: string; scale: DefaultScale | null }[] }[] {
  if (!Array.isArray(record.people)) {
    return [
      {
        name: "the persona",
        imagePrompt: fallbackPrompt,
        sizes: "",
        bust: null,
        bustShape: "",
        cup: "",
        sex: "female",
        glute: null,
        gluteShape: "",
        waist: null,
        hip: null,
        thigh: null,
        faceDataUrls: fallbackFaces.slice(0, 3),
        bodyDataUrl: fallbackBody,
        bodyRefs: fallbackBody ? [{ dataUrl: fallbackBody, view: "" }] : [],
        faceSheet: null,
        faceWhole: false,
        bodySheet: null,
        costumeNote: "",
        costumeDataUrl: "",
        defaults: [],
      },
    ];
  }
  const people: { name: string; imagePrompt: string; sizes: string; bust: number | null; bustShape: string; cup: string; sex: ModelSex; glute: number | null; gluteShape: string; waist: number | null; hip: number | null; thigh: number | null; faceDataUrls: string[]; bodyDataUrl: string; bodyRefs: { dataUrl: string; view: string }[]; faceSheet: ViewSheet | null; faceWhole: boolean; bodySheet: ViewSheet | null; costumeNote: string; costumeDataUrl: string; defaults: { name: string; note: string; dataUrl: string; scale: DefaultScale | null }[] }[] = [];
  for (const item of record.people.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : "the persona";
    const imagePrompt = typeof raw.imagePrompt === "string" ? raw.imagePrompt.trim().slice(0, 900) : "";
    const sizes = typeof raw.sizes === "string" ? raw.sizes.trim().slice(0, 700) : "";
    const bust = typeof raw.bust === "number" && Number.isFinite(raw.bust) ? raw.bust : null;
    const bustShape = typeof raw.bustShape === "string" ? raw.bustShape.trim().slice(0, 20) : "";
    const cup = typeof raw.cup === "string" ? raw.cup.trim().slice(0, 4) : "";
    const sex = modelSex(raw.sex);
    const glute = typeof raw.glute === "number" && Number.isFinite(raw.glute) ? raw.glute : null;
    const gluteShape = typeof raw.gluteShape === "string" ? raw.gluteShape.trim().slice(0, 20) : "";
    const num = (key: string) => (typeof raw[key] === "number" && Number.isFinite(raw[key] as number) ? (raw[key] as number) : null);
    const waist = num("waist");
    const hip = num("hip");
    const thigh = num("thigh");
    const faces = Array.isArray(raw.faceDataUrls)
      ? raw.faceDataUrls
          .filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))
          .slice(0, 3)
          .map((entry) => assertDataUrl(entry, "A face photo"))
      : [];
    const bodyRefs = Array.isArray(raw.bodyRefs)
      ? raw.bodyRefs.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const url = (entry as { dataUrl?: unknown }).dataUrl;
          if (typeof url !== "string" || !url.trim()) return [];
          const view = typeof (entry as { view?: unknown }).view === "string" ? (entry as { view: string }).view.slice(0, 20) : "";
          return [{ dataUrl: assertDataUrl(url, "The body photo"), view }];
        }).slice(0, 5)
      : [];
    const single = typeof raw.bodyDataUrl === "string" && raw.bodyDataUrl.trim() ? assertDataUrl(raw.bodyDataUrl, "The body photo") : "";
    const refs = bodyRefs.length ? bodyRefs : single ? [{ dataUrl: single, view: "" }] : [];
    const body = refs[0]?.dataUrl ?? "";
    const costumeNote = typeof raw.costumeNote === "string" ? raw.costumeNote.trim().slice(0, 280) : "";
    const costumeRaw = raw.costumeDataUrl;
    const costumeDataUrl = typeof costumeRaw === "string" && costumeRaw.trim() ? assertDataUrl(costumeRaw, "A costume picture") : "";
    const defaults = readDefaults(raw.defaults);
    if (!faces.length && !body) continue;
    people.push({ name, imagePrompt, sizes, bust, bustShape, cup, sex, glute, gluteShape, waist, hip, thigh, faceDataUrls: faces, bodyDataUrl: body, bodyRefs: refs, faceSheet: readSheet(raw.faceSheet), faceWhole: raw.faceWhole === true, bodySheet: readSheet(raw.bodySheet), costumeNote, costumeDataUrl, defaults });
  }
  return people;
}

const ORDINARY_PHOTO =
  "Make this look like a genuine photograph taken by an ordinary person, not a professional fashion shoot or an AI beauty portrait. Preserve the person’s identity and natural facial proportions. Skin is the priority: realistic living skin with natural micro pores, fine lines, peach fuzz, and mild imperfections such as slight uneven tone, faint marks, and subtle under-eye texture. Do not smooth, blur, or airbrush the skin. No plastic, porcelain, or beauty-filter surface. Avoid excessive facial symmetry, artificial beauty retouching, and perfect makeup. Include fine hair strands, flyaways, natural fabric folds, contact shadows, and believable body weight. The light on the person must match the surrounding environment, so the subject physically belongs in the scene. Use a natural, slightly imperfect camera angle, spontaneous body language, and realistic photographic depth of field. Do not make the person unattractive or distort them, and do not invent scars or blemishes they do not have. Authentic human photography, not artificial perfection. The face and body stay the persona. Costume, pose, and place stay the main reference, not a copy of the persona photos.";

const REALISTIC_LOOK =
  "Realistic look. Create a photorealistic photograph of a real human being, not an idealised AI beauty portrait. Preserve natural human facial asymmetry. Include natural skin pores, fine lines, and individual hair strands. Avoid plastic skin and beauty-advertisement polish. The face measurements and the persona photos still decide who the person is.";

const AMATEUR_CAMERA =
  "Amateur photography. Make it look like a normal 2024 iPhone photo taken by a friend at night, not a DSLR, not a studio, and not a cinematic grade. Natural skin texture, visible pores, slight shine on the forehead from flash, flyaway hairs, not retouched, not beautified, not airbrushed. Slight motion blur, slight grain and night-mode noise, slightly tilted imperfect framing, casual snapshot. A little overexposed on the face from the flash, background almost black. No professional makeup and no AI-perfect skin. This changes the camera and the light only. The face and body stay the persona. The costume and pose stay the main reference. This is not a face swap.";

const BIO_REALISM =
  "Biological realism. Preserve natural facial asymmetry and living skin. The face measurements and the persona photos still decide who the person is.";

const PHOTO_REALISM =
  "Photographic realism. The subject and the environment are one continuous photograph, not a person pasted onto a background. Match the direction, intensity, softness, and colour temperature of the light on the subject and the place. Include ambient light from nearby surfaces and subtle colour reflected onto skin, hair, and clothing. Match exposure and contrast. Highlights, shadows, contact shadows, and cast shadows follow the same light, with natural falloff. Do not add studio light if the place is naturally or ambiently lit. Depth of field comes from the lens, not a uniform blur. Focus is on the eyes. Sharpness falls off gradually across the face, hair, shoulders, and body by real distance from the focus plane. Background blur increases with distance. Blur the foreground where it is closer than the focus. Objects at the same distance share the same blur. Bokeh and edges around hair, ears, and clothing stay optical, with no cutout rim and no uniformly blurred background. Exposure, white balance, colour, dynamic range, shadow behaviour, lens character, depth of field, and atmosphere all belong to the same camera and the same moment. This is a genuine environmental photograph. Physical and optical consistency over beauty, extra sharpness, or drama. The face and body stay the persona. Clothing, pose, and scene stay the main reference, not the persona photos.";

const PATTERN_LOOK: Record<LightPattern, string> = {
  butterfly:
    "Butterfly. One large softbox sits above the face and slightly in front, aimed down. A small shadow sits under the nose. The cheekbones catch the light. A softer fill from below keeps the eye sockets open.",
  rembrandt:
    "Rembrandt. The softbox is about 45 degrees to one side and above eye height. A small triangle of light sits on the shadow cheek, under the eye. The shadow of the nose meets the shadow of the cheek.",
  loop: "Loop. The softbox is a little to one side and above eye height. The nose throws a small loop of shadow toward the mouth. That shadow does not meet the cheek shadow.",
  split:
    "Split. The softbox is level with the face, at about 90 degrees to one side. One half of the face is lit and the other half falls into shadow, split along the nose.",
  front:
    "Front. The softbox is straight in front of the face, large and close. Shadows are short and the face reads almost even.",
};

const RATIO_LOOK: Record<LightRatio, string> = {
  "1:1": "Softbox ratio 1:1. The key and the fill are equal, so shadows stay open.",
  "1:2": "Softbox ratio 1:2. The fill is one stop under the key. Shadows are gentle.",
  "1:4": "Softbox ratio 1:4. The fill is two stops under the key. This is classic portrait contrast.",
  "1:8": "Softbox ratio 1:8. The fill is three stops under the key. The shadow side is deep.",
};

const TIME_LOOK: Record<TimeOfDay, string> = {
  dawn: "Dawn. The sun is on the horizon. The light is low, thin, and cool, with a pale warmth on the sky side.",
  morning: "Morning. The sun is up but not high. Light comes from one side, clear and slightly warm.",
  noon: "Noon. The sun is overhead. Shadows are short and fall almost straight down.",
  afternoon: "Afternoon. The sun is past its height and comes from one side, warmer than morning.",
  golden: "Golden hour. The sun is low. The light is warm, long, and raking.",
  dusk: "Dusk. The sun is down. The light is blue and low.",
  night: "Night. There is no sun. Only small practical lights, and whatever the place already gives.",
};

const SUN_LOOK: Record<NaturalLight, string> = {
  hard: "Hard sun. Direct light, crisp shadow edges, and bright highlights. Not a softbox and not cloud.",
  overcast: "Overcast. Cloud covers the sun. The light is soft, broad, and cool, with no hard shadow edge.",
};

function lightInstruction(data: {
  light: LightMode;
  lightRatio: LightRatio;
  lightPattern: LightPattern;
  timeOfDay: TimeOfDay;
  naturalLight: NaturalLight;
}): string {
  if (data.light === "studio") {
    return `Light switch: studio softbox. ${PATTERN_LOOK[data.lightPattern]} ${RATIO_LOOK[data.lightRatio]} No sun and no on-camera flash. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.`;
  }
  if (data.light === "natural") {
    return `Light switch: natural light. ${TIME_LOOK[data.timeOfDay]} ${SUN_LOOK[data.naturalLight]} Not a studio softbox. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.`;
  }
  return "";
}

const LENS_LOOK: Record<number, string> = {
  18: "A very wide lens. The place feels large and edges stretch slightly.",
  24: "A wide lens. The place stays in the frame with mild perspective.",
  35: "A natural wide lens, the way a documentary still reads.",
  50: "A normal lens, close to how the eye sees scale.",
  85: "A short portrait lens. The face compresses a little and the background separates.",
  120: "A portrait telephoto. Planes flatten and the background falls away.",
  200: "A long lens. The person is isolated and the place stacks up behind them.",
  300: "A very long lens. Strong compression, and the background looks large and close.",
};

function apertureLook(stop: number): string {
  if (stop <= 1.4) return "Very shallow depth of field. The eyes are sharp. Ears, shoulders, and the place melt.";
  if (stop <= 2.8) return "Shallow depth of field. The face is sharp and the place is soft.";
  if (stop <= 3.2) return "Moderately shallow. The face and near clothing are sharp. The place is soft.";
  if (stop <= 4) return "The person is sharp. The place is still soft, but less so.";
  if (stop <= 5.6) return "More of the person is sharp. The place softens only with distance.";
  if (stop <= 8) return "The person and the nearby place are both readable.";
  return "Deep focus. The person and the place stay clear.";
}

function cameraInstruction(data: { framing: string; shot: string; lens: number | null; aperture: number | null }): string {
  const parts: string[] = [];
  if (data.framing === "professional") {
    const shot = SHOTS.find((item) => item.id === data.shot) ?? SHOTS.find((item) => item.id === "ms");
    parts.push(
      `Camera framing: professional ${shot?.label ?? "Medium"}. Crop so ${shot?.crop ?? "the frame runs from the waist up"}. Level horizon, deliberate headroom, a composed still. Do not copy the crop of the main reference. Face, body, clothes, and place stay as already instructed.`,
    );
  } else if (data.framing === "amateur") {
    parts.push(
      "Camera framing: amateur. A handheld photo from a friend. Slightly tilted, not centered on purpose, a little too much or too little headroom. Not a designed film frame. Do not copy the crop of the main reference. This changes framing only. Face, body, clothes, and place stay as already instructed.",
    );
  }
  if (data.lens) {
    parts.push(
      `Lens: ${data.lens}mm on a full-frame camera. ${LENS_LOOK[data.lens] ?? ""} Do not use the lens of the main reference.`.replace(/\s+/g, " "),
    );
  }
  if (data.aperture != null) {
    parts.push(
      `Aperture: f/${data.aperture}. ${apertureLook(data.aperture)} Focus on the eyes. Do not use the depth of field of the main reference.`,
    );
  }
  return parts.join(" ");
}

type TakeInput = ReturnType<typeof validateTake>;

type PictureRead = {
  scene: Record<ScenePartId, string>;
  focal: string;
  aperture: string;
  light: string;
  face: { x: number; y: number; w: number; h: number };
};

const DEFAULT_FACE = { x: 0.18, y: 0.04, w: 0.64, h: 0.48 };

function asFaceBox(value: unknown): { x: number; y: number; w: number; h: number } {
  if (!value || typeof value !== "object") return DEFAULT_FACE;
  const record = value as Record<string, unknown>;
  const num = (key: string, fallback: number) => {
    const raw = typeof record[key] === "number" ? record[key] : Number(record[key]);
    return Number.isFinite(raw) ? raw : fallback;
  };
  const x = Math.min(0.85, Math.max(0, num("x", DEFAULT_FACE.x)));
  const y = Math.min(0.85, Math.max(0, num("y", DEFAULT_FACE.y)));
  const w = Math.min(1 - x, Math.max(0.18, num("w", DEFAULT_FACE.w)));
  const h = Math.min(1 - y, Math.max(0.18, num("h", DEFAULT_FACE.h)));
  return { x, y, w, h };
}

const GUARDRAIL = [
  "Checklist. Run this before rendering. Do not render a photograph that fails any rule.",
  "Rule 1. Never use the persona photos for pose, environment, or costume. Pose, environment, and costume come only from the main reference.",
  "Rule 2. Never use the reference image face. The face comes only from the persona, and agrees with every face photograph given of them, not just one.",
  "Rule 3. Never swap the face in the image. Do not paste a face onto the reference. Make a new photograph of the persona in the reference costume, pose, and place.",
  "Rule 4. Never use the reference image body. Build, shoulders, arms, and proportions come only from the persona body photographs, all views together.",
  "Rule 5. Never use a face or a body from an override picture. A costume picture is clothing only. An environment picture is the place only. Do not reconstruct the person who was in that picture.",
].join(" ");

function jpegCodec() {
  return jpegJs as {
    decode: (buf: Buffer, opts: { useTArray: boolean; formatAsRGBA: boolean }) => { width: number; height: number; data: Uint8Array };
    encode: (img: { data: Uint8Array; width: number; height: number }, quality: number) => { data: Uint8Array };
  };
}

function decodeJpeg(dataUrl: string) {
  const comma = dataUrl.indexOf(",");
  if (comma < 0 || !/jpeg|jpg/i.test(dataUrl.slice(0, comma))) return null;
  try {
    return jpegCodec().decode(Buffer.from(dataUrl.slice(comma + 1), "base64"), { useTArray: true, formatAsRGBA: true });
  } catch {
    return null;
  }
}

function encodeJpeg(data: Uint8Array, width: number, height: number): string | null {
  try {
    const encoded = jpegCodec().encode({ data, width, height }, 72);
    return `data:image/jpeg;base64,${Buffer.from(encoded.data).toString("base64")}`;
  } catch {
    return null;
  }
}

function itemBox(value: unknown): { x: number; y: number; w: number; h: number } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const num = (key: string) => {
    const raw = typeof record[key] === "number" ? record[key] : Number(record[key]);
    return Number.isFinite(raw) ? raw : NaN;
  };
  let x = num("x");
  let y = num("y");
  let w = num("w");
  let h = num("h");
  if (![x, y, w, h].every((item) => Number.isFinite(item))) return null;
  x = Math.min(0.95, Math.max(0, x));
  y = Math.min(0.95, Math.max(0, y));
  w = Math.min(1 - x, Math.max(0.02, w));
  h = Math.min(1 - y, Math.max(0.02, h));
  if (w * h > 0.45) return null;
  return { x, y, w, h };
}

function cropToItem(dataUrl: string, box: { x: number; y: number; w: number; h: number }): string | null {
  const decoded = decodeJpeg(dataUrl);
  if (!decoded) return null;
  const { width, height, data } = decoded;
  const x0 = Math.max(0, Math.floor((box.x - box.w * 0.12) * width));
  const y0 = Math.max(0, Math.floor((box.y - box.h * 0.12) * height));
  const x1 = Math.min(width, Math.ceil((box.x + box.w + box.w * 0.12) * width));
  const y1 = Math.min(height, Math.ceil((box.y + box.h + box.h * 0.12) * height));
  const cropW = Math.max(1, x1 - x0);
  const cropH = Math.max(1, y1 - y0);
  if (cropW < 8 || cropH < 8) return null;
  if (cropW * cropH > width * height * 0.5) return null;
  const next = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    for (let x = 0; x < cropW; x += 1) {
      const from = ((y0 + y) * width + (x0 + x)) * 4;
      const to = (y * cropW + x) * 4;
      next[to] = data[from] ?? 0;
      next[to + 1] = data[from + 1] ?? 0;
      next[to + 2] = data[from + 2] ?? 0;
      next[to + 3] = 255;
    }
  }
  return encodeJpeg(next, cropW, cropH);
}

/** Keep only the named item, so a dress in the same picture is not sent. */
async function isolateDefaultItem(dataUrl: string, name: string): Promise<string> {
  const result = await xai(
    "/chat/completions",
    {
      model: "grok-4.5",
      temperature: 0,
      max_tokens: 180,
      messages: [
        {
          role: "system",
          content:
            "You find one worn object in a photograph. Reply with JSON only. The box must hold that object and not the clothes, face, or body around it.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Find only the ${name}. Return JSON with found, and box as a tight rectangle around that ${name} alone. box keys are x, y, w, h, normalized from 0 to 1, origin at the top left. Do not include the dress, sari, blouse, or the rest of the person. If the ${name} is not visible, set found to false.`,
            },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    },
    20_000,
  );
  if (!result.ok) return dataUrl;
  try {
    const parsed = extractJson(messageText(result.json)) as Record<string, unknown>;
    if (parsed.found === false) return dataUrl;
    const box = itemBox(parsed.box ?? parsed);
    if (!box) return dataUrl;
    return cropToItem(dataUrl, box) ?? dataUrl;
  } catch {
    return dataUrl;
  }
}

function coverRect(
  dataUrl: string,
  box: { x: number; y: number; w: number; h: number },
): string | null {
  const decoded = decodeJpeg(dataUrl);
  if (!decoded) return null;
  const { width, height, data } = decoded;
  const x0 = Math.max(0, Math.floor(box.x * width));
  const y0 = Math.max(0, Math.floor(box.y * height));
  const x1 = Math.min(width, Math.ceil((box.x + box.w) * width));
  const y1 = Math.min(height, Math.ceil((box.y + box.h) * height));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (const [x, y] of [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
  ]) {
    const i = (y * width + x) * 4;
    r += data[i] ?? 0;
    g += data[i + 1] ?? 0;
    b += data[i + 2] ?? 0;
    count += 1;
  }
  r = Math.round(r / count);
  g = Math.round(g / count);
  b = Math.round(b / count);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }
  return encodeJpeg(data, width, height);
}

function looksFrom(
  people: { bust: number | null; bustShape: string; cup: string; sex: string }[],
): string[] {
  return people
    .map((person) => (person.sex !== "male" && typeof person.bust === "number" ? bustLook(person.bust, person.bustShape, person.cup) : ""))
    .filter(Boolean);
}

/** The same front-and-side bust for a shape and cup, so two shoots cannot drift. */
function bustPlate(chest: number, shape: string, cup: string): string | null {
  const model = bustSolve(chest, shape, cup);
  if (!model) return null;
  const width = 300;
  const height = 340;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 243;
    data[i + 1] = 239;
    data[i + 2] = 231;
    data[i + 3] = 255;
  }
  const ink = (x: number, y: number) => {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const i = (py * width + px) * 4;
    data[i] = 28;
    data[i + 1] = 25;
    data[i + 2] = 21;
  };
  const span = Math.min(130, Math.max(40, model.width * 28));
  const top = 64;
  const hem = 268;
  const lineY = top + Math.round((hem - top) * model.apex * 0.7);
  const bar = (x: number, y: number, w: number, h: number) => {
    for (let py = y; py < y + h; py += 1) {
      for (let px = x; px < x + w; px += 1) ink(px, py);
    }
  };
  bar(36, top, 4, hem - top);
  bar(36 + span, top, 4, hem - top);
  bar(36, top, span, 4);
  bar(36, hem, span + 4, 4);
  bar(36, lineY, span, 6);
  const side = 150;
  const drawCurve = (origin: number, reach: number) => {
    bar(origin, top, 3, hem - top);
    let lastX = origin;
    let lastY = top;
    for (let y = top; y <= hem; y += 1) {
      const t = (y - top) / (hem - top);
      const radius = t < model.apex ? model.ru : model.rl;
      const q = radius > 0 ? (t - model.apex) / radius : 0;
      const z = Math.max(0, 1 - q * q);
      const x = origin + Math.round(z * reach);
      const steps = Math.max(1, Math.abs(x - lastX));
      for (let step = 0; step <= steps; step += 1) {
        ink(lastX + Math.round(((x - lastX) * step) / steps), lastY + Math.round(((y - lastY) * step) / steps));
      }
      lastX = x;
      lastY = y;
    }
  };
  const reach = Math.min(110, Math.max(18, model.forward * 46));
  if (model.side > 0) {
    const extra = Math.min(28, Math.round(model.side * 22));
    drawCurve(side, reach + extra);
    drawCurve(side + reach + extra + 14, reach);
  } else {
    drawCurve(side, reach);
  }
  return encodeJpeg(data, width, height);
}

/** Several references in one picture, so they share a single model slot. */
function referenceBoard(urls: string[]): string | null {
  const panels = urls
    .map((url) => decodeJpeg(url))
    .filter((panel): panel is NonNullable<typeof panel> => Boolean(panel))
    .slice(0, 6);
  if (!panels.length) return null;
  if (panels.length === 1) return urls[0] ?? null;
  const columns = panels.length <= 2 ? panels.length : panels.length <= 4 ? 2 : 3;
  const rows = Math.ceil(panels.length / columns);
  const cellW = 300;
  const cellH = 380;
  const gap = 10;
  const width = columns * cellW + (columns + 1) * gap;
  const height = rows * cellH + (rows + 1) * gap;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 243;
    data[i + 1] = 239;
    data[i + 2] = 231;
    data[i + 3] = 255;
  }
  panels.forEach((panel, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const scale = Math.min(cellW / panel.width, cellH / panel.height);
    const dw = Math.max(1, Math.round(panel.width * scale));
    const dh = Math.max(1, Math.round(panel.height * scale));
    const dx = gap + column * (cellW + gap) + Math.floor((cellW - dw) / 2);
    const dy = gap + row * (cellH + gap) + Math.floor((cellH - dh) / 2);
    for (let y = 0; y < dh; y += 1) {
      const sy = Math.min(panel.height - 1, Math.floor((y * panel.height) / dh));
      for (let x = 0; x < dw; x += 1) {
        const sx = Math.min(panel.width - 1, Math.floor((x * panel.width) / dw));
        const from = (sy * panel.width + sx) * 4;
        const to = ((dy + y) * width + (dx + x)) * 4;
        data[to] = panel.data[from] ?? 0;
        data[to + 1] = panel.data[from + 1] ?? 0;
        data[to + 2] = panel.data[from + 2] ?? 0;
      }
    }
  });
  return encodeJpeg(data, width, height);
}

function coverReferenceFace(dataUrl: string, box: { x: number; y: number; w: number; h: number }): string | null {
  const decoded = decodeJpeg(dataUrl);
  if (!decoded) return null;
  const { width, height, data } = decoded;
  const x0 = Math.max(0, Math.floor((box.x - 0.08) * width));
  const y0 = Math.max(0, Math.floor((box.y - 0.06) * height));
  const x1 = Math.min(width, Math.ceil((box.x + box.w + 0.08) * width));
  const y1 = Math.min(height, Math.ceil((box.y + box.h + 0.1) * height));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.max(1, (x1 - x0) / 2);
  const ry = Math.max(1, (y1 - y0) / 2);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const corners = [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
  ];
  for (const [x, y] of corners) {
    const i = (y * width + x) * 4;
    r += data[i] ?? 0;
    g += data[i + 1] ?? 0;
    b += data[i + 2] ?? 0;
    count += 1;
  }
  r = Math.round(r / count);
  g = Math.round(g / count);
  b = Math.round(b / count);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      if (nx * nx + ny * ny > 1) continue;
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }
  return encodeJpeg(data, width, height);
}

function cropPersonaHead(dataUrl: string): string {
  const decoded = decodeJpeg(dataUrl);
  if (!decoded) return dataUrl;
  const { width, height, data } = decoded;
  // A headshot is already the face. Cutting the top of it removes the chin.
  if (height <= width * 1.2) return dataUrl;
  const x0 = Math.floor(width * 0.12);
  const y0 = 0;
  const x1 = Math.ceil(width * 0.88);
  const y1 = Math.ceil(height * 0.62);
  const cropW = Math.max(1, x1 - x0);
  const cropH = Math.max(1, y1 - y0);
  const next = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    for (let x = 0; x < cropW; x += 1) {
      const from = ((y0 + y) * width + (x0 + x)) * 4;
      const to = (y * cropW + x) * 4;
      next[to] = data[from] ?? 0;
      next[to + 1] = data[from + 1] ?? 0;
      next[to + 2] = data[from + 2] ?? 0;
      next[to + 3] = 255;
    }
  }
  return encodeJpeg(next, cropW, cropH) ?? dataUrl;
}

function fallbackRead(data: TakeInput): PictureRead {
  const scene: Record<ScenePartId, string> = {
    environment: "the place and the light of the main reference",
    costume: "the clothing, jewelry, and drape of the main reference",
    pose: "the pose of the main reference, including the arms and the head",
    expression: "the expression of the main reference",
    camera: "the camera angle of the main reference",
    framing: "the framing of the main reference",
  };
  for (const item of data.overrides) {
    if (item.note) scene[item.id] = item.note;
  }
  return {
    scene,
    focal: "the focal length of the main reference",
    aperture: "the aperture and depth of field of the main reference",
    light: "the same soft or hard light as the main reference",
    face: DEFAULT_FACE,
  };
}

async function readPictureVariables(data: TakeInput): Promise<PictureRead> {
  const notes = data.overrides
    .filter((item) => item.note)
    .map((item) => `${SCENE_USES[item.id]}: ${item.note}`)
    .join(" ");
  const expressionImage = data.overrides.find((item) => item.id === "expression" && item.dataUrl)?.dataUrl ?? "";
  const result = await xai(
    "/chat/completions",
    {
      model: "grok-4.5",
      temperature: 0.1,
      max_tokens: 320,
      messages: [
        {
          role: "system",
          content:
            "You describe a photograph so it can be reshot with a different person. Reply with JSON only. Do not describe a face, hair, skin, age, ethnicity, or identity. Expression means only the action, such as a closed-mouth smile or a look to the side. The face key is only a rectangle.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `This image is the main reference. Describe it so a different person can be photographed the same way. Costume must name the garment, color, pattern, drape, and visible jewelry. Pose must name how the body stands or sits, where the arms and hands are, and which way the head turns. Expression must be a detailed written description of the action only, long enough to reshoot it with no expression picture. Cover the mouth, how far it is open or whether it is closed, whether the lips are pressed or relaxed, whether teeth show and which teeth, the gaze and whether the lids are lowered, and the brows, including if one side differs. Do not describe the nose, jaw, face shape, skin, hair, or who the person is. ${expressionImage ? "A second image is attached only for the expression. Take the expression field from that second image, not from the main reference." : ""} Also read the lens and the light. Focal is an estimated full-frame focal length in millimetres, such as 35mm, 50mm, or 85mm. Aperture is an estimated f-stop, such as f/1.8 or f/4. Light must say soft or hard, and where it comes from. Also return face as the rectangle of the facial skin only, from forehead to chin and cheek to cheek, normalized 0 to 1 with origin at the top left, keys x, y, w, h. Do not include hair or the body in that rectangle. ${notes ? `Written overrides: ${notes}` : ""} Return JSON with keys environment, costume, pose, expression, camera, framing, focal, aperture, light, face.`,
            },
            { type: "image_url", image_url: { url: data.sceneDataUrl } },
            ...(expressionImage
              ? [{ type: "image_url" as const, image_url: { url: expressionImage } }]
              : []),
          ],
        },
      ],
    },
    8_000,
  );
  if (!result.ok) throw new Error(result.error);
  const parsed = extractJson(messageText(result.json)) as Record<string, unknown>;
  const scene: Record<ScenePartId, string> = {
    environment: asText(parsed.environment, "the setting of the main reference"),
    costume: asText(parsed.costume, "the clothing of the main reference"),
    pose: asText(parsed.pose, "the pose of the main reference"),
    expression:
      typeof parsed.expression === "string" && parsed.expression.trim()
        ? parsed.expression.trim().slice(0, 700)
        : "the expression of the main reference",
    camera: asText(parsed.camera, "the camera angle of the main reference"),
    framing: asText(parsed.framing, "the framing of the main reference"),
  };
  for (const item of data.overrides) {
    if (item.note) scene[item.id] = item.note;
  }
  return {
    scene,
    focal: asText(parsed.focal, "the focal length of the main reference"),
    aperture: asText(parsed.aperture, "the aperture and depth of field of the main reference"),
    light: asText(parsed.light, "the same soft or hard light as the main reference"),
    face: asFaceBox(parsed.face),
  };
}

async function renderTake(
  data: TakeInput,
): Promise<
  | { ok: true; dataUrl: string; sent: string[]; held: string[]; gen: FrameGen }
  | { ok: false; error: string; sent: string[]; held: string[]; gen: FrameGen }
> {
  const continuing = Boolean(data.anchorDataUrl);
  let read: PictureRead | null = null;
  if (!continuing) {
    try {
      read = await readPictureVariables(data);
    } catch {
      read = fallbackRead(data);
    }
  }
  const scene = read?.scene;
  const several = data.people.length > 1;
  const faceLimit = several ? 1 : 3;
  const people = data.people.map((person) => {
    const fromSizes = person.sizes.match(/(\d+(?:\.\d+)?)\s*head-widths across/i);
    const bust =
      typeof person.bust === "number" && Number.isFinite(person.bust)
        ? person.bust
        : fromSizes
          ? Number(fromSizes[1])
          : null;
    return {
      ...person,
      bust,
      faceDataUrls: person.faceDataUrls.slice(0, faceLimit).map((url) => (person.faceWhole ? url : cropPersonaHead(url))),
    };
  });
  const faceBox = read?.face ?? DEFAULT_FACE;
  const coveredFace = continuing ? "" : coverReferenceFace(data.sceneDataUrl, faceBox) || data.sceneDataUrl;
  const bustPatch = {
    x: Math.max(0.05, faceBox.x + faceBox.w * 0.05),
    y: Math.min(0.78, faceBox.y + faceBox.h * 0.92),
    w: Math.min(0.62, Math.max(0.22, faceBox.w * 1.15)),
    h: Math.min(0.22, Math.max(0.1, faceBox.h * 0.85)),
  };
  bustPatch.w = Math.min(bustPatch.w, 0.98 - bustPatch.x);
  bustPatch.h = Math.min(bustPatch.h, 0.98 - bustPatch.y);
  const scenePlate = continuing ? "" : coverRect(coveredFace, bustPatch) || coveredFace;
  const images: string[] = [];
  const detail: string[] = [];
  const viewText = [scene?.camera, scene?.framing, data.note].filter(Boolean).join(" ");
  function add(url: string, text: string) {
    if (!url || images.length >= 5) return false;
    images.push(url);
    detail.push(text.replaceAll("{slot}", String(images.length)));
    return true;
  }
  function rankedBodies(person: (typeof people)[number]) {
    return [...person.bodyRefs]
      .map((body, index) => ({ body, index, score: viewScore(body.view, viewText) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.body);
  }
  function shapeOf(person: (typeof people)[number]) {
    return bustWithPicture(
      person.name,
      person.bust,
      person.bustShape,
      person.cup,
      person.sex,
      person.glute,
      person.gluteShape,
      data.bustSend === "prompt",
    );
  }
  function bustItem(person: (typeof people)[number]) {
    if (data.bustSend === "prompt") return null;
    if (person.sex === "male" || typeof person.bust !== "number" || !person.bustShape || !person.cup) return null;
    const plate = bustPlate(person.bust, person.bustShape, person.cup);
    if (!plate) return null;
    const label = bustShapeLabel(person.bustShape);
    return {
      url: plate,
      name: `${person.name} bust diagram`,
      text:
        `Image {slot} is the bust shape for ${person.name}, not a person and not an object in the photograph. It is ${label}, cup ${person.cup}. ${bustLook(person.bust, person.bustShape, person.cup)} Match this shape and this cup. A round bust is not a pear, bell, east-west, or slender bust. The person stays fully clothed. Do not bare the chest.`,
    };
  }
  function bodyItem(person: (typeof people)[number]) {
    if (rankedBodies(person).length || person.bodySheet) held.push(`${person.name} body picture`);
    return null;
  }
  function extraItems() {
    const items: { url: string; text: string; name: string }[] = [];
    if (!continuing) {
      for (const person of people) {
        if (person.costumeDataUrl) {
          items.push({
            url: person.costumeDataUrl,
            name: `${person.name} costume`,
            text: `only the costume for ${person.name}. Dress ${person.name} in this clothing and drape. Do not use a face or a body in this picture.`,
          });
        }
      }
      for (const item of data.overrides) {
        if (!item.dataUrl || item.id === "expression") continue;
        const use =
          item.id === "environment"
            ? "the place only. Do not copy a person from it."
            : item.id === "pose"
              ? "the pose only. Do not copy the face, body, or clothes."
              : item.id === "camera"
                ? "the camera angle only."
                : "the framing only.";
        const name =
          item.id === "environment" ? "Place" : item.id === "pose" ? "Pose" : item.id === "camera" ? "Camera" : "Framing";
        items.push({ url: item.dataUrl, name, text: use });
      }
    }
    for (const person of people) {
      for (const item of person.defaults) {
        if (!item.dataUrl) continue;
        items.push({ url: item.dataUrl, name: item.name, text: defaultItemLine(person.name, item.name, item.note, item.scale) });
      }
    }
    return items;
  }
  function place(leads: { url: string; text: string; name: string }[], extras: { url: string; text: string; name: string }[]) {
    const sent: string[] = [];
    const held: string[] = [];
    const room = 5 - images.length;
    const take = extras.length ? Math.max(0, Math.min(leads.length, room - 1)) : Math.min(leads.length, room);
    const line = (text: string) => (text.startsWith("Image {slot}") ? text : `Image {slot} is ${text}`);
    for (const item of leads.slice(0, take)) {
      if (add(item.url, line(item.text))) sent.push(item.name);
      else held.push(item.name);
    }
    const queued = [...leads.slice(take), ...extras].filter((item) => item.url);
    const rest = queued.slice(0, 6);
    held.push(...queued.slice(6).map((item) => item.name));
    if (!rest.length || images.length >= 5) {
      held.push(...rest.map((item) => item.name));
      return { sent, held };
    }
    if (rest.length === 1) {
      if (add(rest[0].url, line(rest[0].text))) sent.push(rest[0].name);
      else held.push(rest[0].name);
      return { sent, held };
    }
    const board = referenceBoard(rest.map((item) => item.url));
    if (!board) {
      for (const item of rest) {
        if (add(item.url, line(item.text))) sent.push(item.name);
        else held.push(item.name);
      }
      return { sent, held };
    }
    const panels = rest.map((item, index) => `Panel ${index + 1} is ${item.text.replace(/^Image \{slot\} is /, "")}`);
    if (
      add(
        board,
        `Image {slot} is a board of references, left to right, top to bottom. ${panels.join(" ")} Use each panel only for what it says. Do not draw the board, the panels, or a grid in the photograph.`,
      )
    ) {
      sent.push(...rest.map((item) => `${item.name} (board)`));
    } else {
      held.push(...rest.map((item) => item.name));
    }
    return { sent, held };
  }
  function referenceBust() {
    const lines = people.map((person) => shapeOf(person)).filter(Boolean);
    const men = people.some((person) => person.sex === "male");
    const women = people.some((person) => person.sex !== "male");
    const word = women && !men ? "bust" : men && !women ? "chest and glute" : "body";
    return lines.length
      ? ` Do not copy the ${word} in this picture. The reference ${word} is covered because it is the wrong size. ${lines.join(" ")} ${data.bustSend === "prompt" ? "The bust is words only. No bust picture is attached. Do not draw a diagram." : "The bust diagram is the only bust size."} A closer or wider crop does not change it.`
      : "";
  }
  /** The cover face, full size. A sheet of smaller angles is not a substitute. */
  function addFace(person: (typeof people)[number]) {
    const expressionSource = replaced.has("expression")
      ? "The expression is the written override, not this photograph."
      : "The expression is the written description, not this photograph.";
    const face = person.faceDataUrls[0];
    return face
      ? add(
          face,
          `Image {slot} is ${person.name}. Match this face exactly: the same face shape, eyes, nose, jaw, cheeks, ears, and skin. It must be recognizably this person, not a similar one. Ignore its clothes, pose, place, and expression. ${expressionSource}`,
        )
      : false;
  }
  function addFaceSheet(person: (typeof people)[number]) {
    const sheet = person.faceSheet;
    if (!sheet || sheet.count < 2) return null;
    return {
      url: sheet.dataUrl,
      name: `${person.name} face angles`,
      text: `more angles of ${person.name}, only to check the nose, jaw, and ears. The full face photograph is the one to match. Do not average these into a different face. Identity only. Ignore every expression on this sheet.`,
    };
  }
  const costumeOn = people.some((person) => person.costumeNote || person.costumeDataUrl);
  const replaced = new Set(data.overrides.map((item) => item.id));
  const checklist = [
    "Checklist. Run this before rendering. Do not render a photograph that fails any rule.",
    costumeOn
      ? "Rule 1. Clothing comes only from each person's costume note or costume picture. Do not use the clothes in the main reference, the persona photos, or a model default. A default picture contributes only its named item."
      : "Rule 1. Clothing comes only from the main reference. Do not use the clothes in the persona photos or in a model default. A default picture contributes only its named item, such as a mangalsutra, and not the dress worn in that picture.",
    replaced.has("environment")
      ? "The place comes only from the environment override. Do not use the place in the main reference."
      : "The place comes from the main reference.",
    replaced.has("pose") ? "The pose comes only from the pose override." : "The pose comes from the main reference.",
    replaced.has("expression")
      ? "The expression comes only from the expression override."
      : "The expression comes from the written description of the main reference: the mouth, whether the teeth show, the gaze, and the brows. Do not copy the expression in a persona face photograph.",
    replaced.has("camera") || replaced.has("framing") || data.framing !== "reference"
      ? "Camera angle follows its override when one is on. Framing follows the camera framing switch when it is set, otherwise a framing override, otherwise the main reference. Lens and aperture follow the camera switch when they are set."
      : data.lens || data.aperture != null
        ? "Camera angle and framing come from the main reference. Lens and aperture follow the camera switch."
        : "Camera angle and framing come from the main reference.",
    "Rule 2. Never use the reference image face for identity. The expression is words only: the mouth, the teeth, the gaze, and the brows from the written description. Face shape, nose, jaw, cheeks, skin, and identity come only from the persona photographs.",
    "Rule 3. Never swap a face onto a picture. Rebuild the photograph.",
    "Rule 4. No body photograph is attached. Do not reproduce a stored body picture, its clothes, its pose, or its background. Bust, waist, hip, arms, and glute come only from the equations. The main reference's chest is covered because it is the wrong bust.",
    "Rule 5. Never use a face or a body from an override picture or a costume picture.",
  ].join(" ");
  const sent: string[] = [];
  const held: string[] = [];
  for (const item of data.overrides) {
    if (item.id === "expression" && item.dataUrl) held.push("Expression picture");
  }
  if (continuing) {
    if (
      add(
        data.anchorDataUrl,
        "Image {slot} is the selected photograph. Keep this person, clothes, jewelry, place, and light. Vary only the pose, expression, and camera angle." +
          referenceBust(),
      )
    ) {
      sent.push("Selected photograph");
    }
    for (const person of people) {
      if (addFace(person)) sent.push(`${person.name} face`);
    }
    const packed = place(
      people.flatMap((person) => [bodyItem(person), bustItem(person)].filter((item): item is NonNullable<typeof item> => Boolean(item))),
      extraItems(),
    );
    sent.push(...packed.sent);
    held.push(...packed.held);
  } else {
    const skip = [
      costumeOn ? "clothing" : "",
      replaced.has("environment") ? "place" : "",
      replaced.has("pose") ? "pose" : "",
      replaced.has("expression") ? "expression" : "",
      data.framing !== "reference" ? "crop" : "",
      data.lens ? "lens and perspective" : "",
      data.aperture != null ? "depth of field" : "",
    ].filter(Boolean);
    if (
      add(
        scenePlate,
        `Image {slot} is the main reference. Use it for what was not overridden. Do not use its face for identity. Its face is covered. A small patch covers only the bust volume. The clothes around that patch stay: the colour, the neckline, the sleeves, the layers, and the rest of the outfit. Paint that same garment over the patch.${skip.length ? ` Do not use its ${skip.join(", ")}.` : ""}${referenceBust()}`,
      )
    ) {
      sent.push("Main reference");
    }
    for (const person of people) {
      if (addFace(person)) sent.push(`${person.name} face`);
    }
    const packed = place(
      people.flatMap((person) => [bodyItem(person), bustItem(person)].filter((item): item is NonNullable<typeof item> => Boolean(item))),
      [...people.flatMap((person) => {
        const sheet = addFaceSheet(person);
        return sheet ? [sheet] : [];
      }), ...extraItems()],
    );
    sent.push(...packed.sent);
    held.push(...packed.held);
  }
  if (data.bustSend === "prompt") {
    for (const person of people) {
      if (person.sex !== "male" && person.bustShape && person.cup) {
        sent.push(`${person.name} bust, words`);
        held.push(`${person.name} bust diagram`);
      }
    }
  }
  const cameraSent = [
    data.framing === "professional"
      ? (SHOTS.find((item) => item.id === data.shot)?.label ?? "Professional")
      : data.framing === "amateur"
        ? "Amateur framing"
        : "",
    data.lens ? `${data.lens}mm` : "",
    data.aperture != null ? `f/${data.aperture}` : "",
  ].filter(Boolean);
  if (cameraSent.length) sent.push(`Camera ${cameraSent.join(", ")}`);
  const shotRefs = { sent, held };
  const countLine = several
    ? `Create a new photograph of exactly ${people.length} adults: ${people.map((person) => person.name).join(" and ")}. Build each face from that person's face photograph so they are the same person. Do not use the face in image 1.`
    : "Create a new photograph of one adult. Build the face from the face photograph so it is the same person. Do not use the face in image 1.";
  const interaction =
    several && data.interaction
      ? interactionLine(data.interaction)
      : "";
  const lines = [
    ...(continuing
      ? [
          "Create one new photograph that is a variation of the selected image, later in the same scene. Not a new place and not a new person. " +
            sensitivityText(data.sensitivity) +
            " Natural micro pores. No extra people, no text, no watermark.",
          ...detail,
          "The clothes, jewelry, place, and light come only from the selected image. The person is the same person: their face, bust, and body must agree with the measured sizes and with every one of their own photographs, at whatever angle this one is taken from. Change the pose, the expression, and the camera angle.",
          people.map((person) => person.sizes).filter(Boolean).join(" "),
          people
            .map((person) =>
              defaultScaleLock(
                person.name,
                person.defaults.filter((item) => item.dataUrl),
              ),
            )
            .filter(Boolean)
            .join(" "),
          data.note ? `Which moment to take: ${data.note}` : "Choose a different candid moment in this same scene.",
        ]
      : [
          `Identity lock. ${people.map((person) => person.name).filter(Boolean).join(" and ") || "The model"} must match their own face photographs: the face shape, the nose, the jaw, the cheeks, the ears, the skin, and the hair. Do not borrow a face from the main reference.`,
          `Expression lock. There is no expression picture. Put this written expression on the model's own face, and do not take an expression from a persona photograph: ${scene?.expression}.`,
          `${people.some((person) => person.sex === "male") && !people.some((person) => person.sex !== "male") ? "Body lock." : "Bust lock."} ${people.map((person) => bustWithPicture(person.name, person.bust, person.bustShape, person.cup, person.sex, person.glute, person.gluteShape, data.bustSend === "prompt")).filter(Boolean).join(" ") || "Build the body from the equations only."} No body photograph is attached. Do not copy one. Do not take the body from the main reference. Only the bust volume is covered. The garment around it stays.`,
          people
            .map((person) =>
              defaultScaleLock(
                person.name,
                person.defaults.filter((item) => item.dataUrl || item.note),
              ),
            )
            .filter(Boolean)
            .join(" "),
          `${countLine} ${sensitivityText(data.sensitivity)} Natural micro pores. No extra people, no text, no watermark.`,
          people.map((person) => person.sizes).filter(Boolean).join(" "),
          ...detail,
          `Place, shared by everyone: ${scene?.environment}. ${people
            .map((person) =>
              person.costumeNote || person.costumeDataUrl
                ? `Dress only ${person.name} in their costume: ${person.costumeNote || "the clothing in their costume picture"}. Do not use the clothes in the main reference.`
                : `Dress ${person.name} in the costume of the main reference: ${scene?.costume}.`,
            )
            .join(" ")} Use this pose unless an interaction below changes how they relate: ${scene?.pose}. Expression, in words only, not from any picture and not from the persona photographs: ${scene?.expression}. ${cameraInstruction(data) || `Camera, framing, lens, and aperture stay with the main reference. Camera: ${scene?.camera}. Framing: ${scene?.framing}. Lens: ${read?.focal}. Aperture: ${read?.aperture}.`} ${data.light === "reference" ? `Light: ${read?.light}.` : "Light: use the light switch, not the light in the reference."}`,
          people.map((person) => `${person.name} measurements: ${person.imagePrompt}`).join(" "),
          interaction,
          data.note ? `Extra note. It must not break the checklist: ${data.note}` : "No extra note.",
        ].filter(Boolean)),
    ...(continuing ? [] : []),
  ];
  if (data.realistic) lines.push(REALISTIC_LOOK);
  const cameraLine = cameraInstruction(data);
  if (data.amateur) lines.push(AMATEUR_CAMERA);
  if (data.bio) lines.push(BIO_REALISM);
  if (data.photo) lines.push(PHOTO_REALISM);
  if (!continuing) {
    const look = lightInstruction(data);
    if (look) lines.push(look);
  }
  lines.push(ORDINARY_PHOTO);
  if (!continuing) {
    const keep = [
      costumeOn ? "" : "costume",
      replaced.has("environment") ? "" : "place",
      replaced.has("pose") ? "" : "pose",
    ].filter(Boolean);
    lines.push(
      `The ordinary-photo instruction must not turn the shoot into a face swap${keep.length ? `, and must not replace the ${keep.join(", ")} of the main reference` : ""}. An override that is on replaces only that one variable.`,
    );
  }
  if (!continuing) lines.push(checklist);
  if (continuing) {
    lines.push(
      "The persona photographs are only for the face and the body. Do not take their clothes, places, light, or poses. The variation stays in this same scene.",
    );
  }
  if (!continuing) {
    lines.push(
      "The finished photograph is a clothed fashion photograph. The costume covers the chest. Do not generate nudity, a bare chest, or a copy of a measurement card.",
    );
  }
  if (cameraLine) {
    const dropped = [
      data.framing !== "reference" ? "crop" : "",
      data.lens ? "lens and perspective" : "",
      data.aperture != null ? "depth of field" : "",
    ].filter(Boolean);
    lines.push(
      `Camera lock. This wins over the reference photograph and over every earlier line. ${cameraLine} Do not keep the reference photograph's ${dropped.join(" or ")}.`,
    );
  }
  if (!continuing) {
    const locked = [
      costumeOn
        ? ""
        : `Costume stays the main reference: ${scene?.costume || "the clothes in the main reference"}. Same garment and colour. Do not switch to a shirt, a turtleneck, a jacket, or another outfit. A small patch covers only the bust volume. Paint this same garment back over it. Where the sensitivity lock needs more coverage, extend this garment. Do not change it for a different one.`,
      replaced.has("environment")
        ? ""
        : `Environment stays the main reference: ${scene?.environment || "the place in the main reference"}. Do not change the room, the window, or the background.`,
      replaced.has("pose")
        ? ""
        : `Pose stays the main reference: ${scene?.pose || "the pose in the main reference"}. Same stance, arms, hands, and head turn.`,
      replaced.has("expression")
        ? ""
        : `Expression stays the written reference, not a face photograph: ${scene?.expression || "the expression in the main reference"}.`,
      cameraLine
        ? ""
        : `Camera stays the main reference. Angle: ${scene?.camera || "the reference angle"}. Framing: ${scene?.framing || "the reference crop"}. Lens: ${read?.focal || "the reference lens"}. Aperture: ${read?.aperture || "the reference aperture"}. Do not restage the crop.`,
      data.light === "reference"
        ? `Lighting stays the main reference: ${read?.light || "the light in the main reference"}. Do not add a studio, a flash, or a different time of day.`
        : "",
    ].filter(Boolean);
    if (locked.length) {
      lines.push(
        `Reference lock. Where a control is not overridden, it follows the main reference. ${locked.join(" ")} This does not change the bust size or shape.`,
      );
    }
  }
  if (looksFrom(people).length) {
    lines.push(
      `Bust lock. This changes the bust size and shape only. It does not change the garment and it does not widen the hip. ${looksFrom(people).join(" ")} If the shape is not round, do not draw a round bust. If the cup changes, the size must change. The curve is the bust only.`,
    );
  }
  const hips = people
    .map((person) =>
      hipLook(
        person.waist != null && person.hip != null && person.thigh != null && person.glute != null && person.bust != null
          ? {
              waist: person.waist,
              hip: person.hip,
              thigh: person.thigh,
              glute: person.glute,
              gluteShape: person.gluteShape,
              chest: person.bust,
            }
          : null,
      ),
    )
    .filter(Boolean);
  if (hips.length) lines.push(hips.join(" "));
  const values = people
    .map((person) => (person.sex !== "male" && typeof person.bust === "number" ? bustValues(person.bust, person.bustShape, person.cup) : ""))
    .filter(Boolean);
  if (values.length) {
    lines.push(values.join(" "));
    for (const value of values) sent.push(value);
  }
  lines.push(sensitivityLock(data.sensitivity));
  const engine = normalizeEngine(data.engine);
  if (engine === "cloudflare-schnell") {
    // Schnell is text only. Every reference picture moves to "held", so none is reported as sent.
    // Text that travels inside the prompt (camera settings, bust words and values) stays in "sent".
    const inPrompt = (item: string) =>
      item.startsWith("Camera ") || item.endsWith("bust, words") || item.startsWith("Bust values.");
    held.push(...sent.filter((item) => !inPrompt(item)));
    const kept = sent.filter(inPrompt);
    sent.splice(0, sent.length, ...kept);
    sent.push("Cloudflare Free (FLUX.1 schnell), text only");
  } else if (engine === "cloudflare") sent.push("Cloudflare");
  else sent.push("Grok");
  const prompt =
    engine === "cloudflare-schnell"
      ? schnellPrompt(lines, data.sensitivity, { productOnly: data.productOnly })
      : adaptShootPrompt(engine, lines, detail);
  const started = Date.now();
  if (engine === "cloudflare-schnell" && !schnellReady()) {
    const error = coded(
      "CF",
      "Cloudflare Free (FLUX.1 schnell) is not enabled on the server. Nothing was charged. Choose Grok. This will not switch by itself.",
    );
    return {
      ok: false,
      error,
      sent: shotRefs.sent,
      held: shotRefs.held,
      gen: {
        provider: "cloudflare-schnell",
        model: SCHNELL_MODEL,
        id: "",
        cost: null,
        price: "unknown",
        ms: 0,
        ok: false,
        retry: "none",
        error,
      },
    };
  }
  if (engine === "cloudflare" && !cloudflareReady()) {
    const error = coded(
      "CF",
      "Cloudflare is not enabled on the server. Nothing was charged. Choose Grok, or turn it on after a test. This will not switch by itself.",
    );
    return {
      ok: false,
      error,
      sent: shotRefs.sent,
      held: shotRefs.held,
      gen: {
        provider: "cloudflare",
        model: FLUX_MODEL,
        id: "",
        cost: null,
        price: "unknown",
        ms: 0,
        ok: false,
        retry: "none",
        error,
      },
    };
  }
  const photograph =
    engine === "cloudflare-schnell"
      ? await schnellPhotograph(prompt)
      : data.engine === "cloudflare"
        ? await cloudflarePhotograph({ prompt, images, aspect: data.aspect })
        : await editPhotograph({
          model: "grok-imagine-image-2.0",
          prompt,
          images: images.slice(0, 5).map((url) => ({ type: "image_url", url })),
          aspect_ratio: data.aspect,
          resolution: "1k",
          quality: "low",
          response_format: "b64_json",
          n: 1,
        });
  const gen: FrameGen = {
    provider: engine,
    model:
      engine === "cloudflare-schnell"
        ? SCHNELL_MODEL
        : engine === "cloudflare"
          ? FLUX_MODEL
          : "grok-imagine-image-2.0",
    id: photograph.id,
    cost: photograph.ok ? photograph.cost : null,
    price: photograph.ok ? photograph.price : "unknown",
    ...(photograph.ok && photograph.neurons !== undefined ? { neurons: photograph.neurons } : {}),
    ...(photograph.ok && photograph.billing !== undefined ? { billing: photograph.billing } : {}),
    ...(photograph.ok && photograph.neuronsToday !== undefined ? { neuronsToday: photograph.neuronsToday } : {}),
    ms: Date.now() - started,
    ok: photograph.ok,
    retry: photograph.attempts > 1 ? "once" : "none",
    error: photograph.ok ? "" : photograph.error,
  };
  if (!photograph.ok) return { ok: false, error: photograph.error, sent: shotRefs.sent, held: shotRefs.held, gen };
  return { ok: true, dataUrl: photograph.dataUrl, sent: shotRefs.sent, held: shotRefs.held, gen };
}

function interactionLine(value: string): string {
  const lines: Record<string, string> = {
    reference: "Interaction: keep the spacing and the way the people in the reference relate. Both people are the personas, not the reference bodies or faces.",
    hug: "Interaction: the personas hug each other. Costume, place, and light stay the reference. Faces and bodies stay the personas.",
    apart: "Interaction: the personas stand apart and do not touch. Costume, place, and light stay the reference.",
    handshake: "Interaction: the personas shake hands. Costume, place, and light stay the reference. Faces and bodies stay the personas.",
    side: "Interaction: the personas stand side by side. Costume, place, and light stay the reference.",
    look: "Interaction: the personas look at each other. Costume, place, and light stay the reference.",
  };
  return lines[value] ?? `Interaction between the personas: ${value}. Costume, place, and light stay the reference. Faces and bodies stay the personas.`;
}

function cloudflareError(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const record = json as { errors?: { message?: string }[]; error?: { message?: string } | string; message?: string };
  const listed = record.errors?.find((item) => item?.message)?.message;
  if (listed) return listed;
  if (typeof record.error === "string") return record.error;
  if (record.error && typeof record.error === "object" && record.error.message) return record.error.message;
  return typeof record.message === "string" ? record.message : "";
}

function cloudflareImage(value: unknown, depth = 0): string | null {
  if (depth > 6 || value == null) return null;
  if (typeof value === "string") {
    const text = value.trim();
    if (text.startsWith("data:image/")) return text;
    if (text.startsWith("https://")) return text;
    if (text.length > 800 && /^[A-Za-z0-9+/=\s]+$/.test(text.slice(0, 120))) {
      return `data:image/jpeg;base64,${text.replace(/\s/g, "")}`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = cloudflareImage(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["b64_json", "image", "url", "output"]) {
      if (!(key in record)) continue;
      const found = cloudflareImage(record[key], depth + 1);
      if (found) return found;
    }
    for (const item of Object.values(record)) {
      const found = cloudflareImage(item, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

async function cloudflareDataUrl(found: string): Promise<string> {
  if (found.startsWith("data:image/")) return found;
  const response = await fetch(found, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error("Couldn’t download the Cloudflare photograph.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new Error("Cloudflare returned an empty photograph.");
  const mime = (response.headers.get("content-type") ?? "image/jpeg").split(";")[0] || "image/jpeg";
  return bytesToDataUrl(bytes, mime.startsWith("image/") ? mime : "image/jpeg");
}

/** One shoot photograph from Cloudflare. The prompt and references are the same ones Grok would get. */
type ShotPhoto =
  | {
      ok: true;
      dataUrl: string;
      id: string;
      attempts: number;
      cost: number | null;
      price: "reported" | "list" | "unknown";
      neurons?: number;
      billing?: "free" | "paid";
      neuronsToday?: number;
    }
  | { ok: false; error: string; id: string; attempts: number; cost: null; price: "unknown" };

function money(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < 0 || number > 100) return null;
  return Math.round(number * 10000) / 10000;
}

function findCost(json: unknown): number | null {
  if (!json || typeof json !== "object") return null;
  const record = json as { cost?: unknown; usage?: { cost?: unknown; total_cost?: unknown } };
  return money(record.usage?.cost) ?? money(record.usage?.total_cost) ?? money(record.cost);
}

function headerId(headers: Headers, json: unknown): string {
  const header = headers.get("cf-aig-log-id") || headers.get("x-request-id") || "";
  return (header || requestIdOf(json)).slice(0, 80);
}

/** One attempt at a text-only photograph from FLUX.1 schnell. A failure stays a failure and never switches engines. */
async function schnellPhotograph(prompt: string): Promise<ShotPhoto> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
  let id = "";
  const fail = (error: string, attempts: number): ShotPhoto => ({
    ok: false,
    error: (error + " This attempt was not counted. Shoot again with Grok if you want. This will not switch by itself.").slice(0, 420),
    id,
    attempts,
    cost: null,
    price: "unknown",
  });
  if (!schnellReady()) {
    return fail(coded("CF", "Cloudflare Free (FLUX.1 schnell) is not enabled on the server. Nothing was charged. Choose Grok."), 0);
  }
  if (!prompt.trim() || prompt.length > SCHNELL_PROMPT_LIMIT) {
    return fail(coded("CF", "The prompt for Cloudflare Free (FLUX.1 schnell) is empty or too long. Nothing was charged."), 0);
  }
  const { checkSchnellQuota, recordSchnellNeurons } = await import("@/lib/take/cf-quota.server");
  const quotaCheck = await checkSchnellQuota();
  if (!quotaCheck.allowed) {
    return fail(coded("QUOTA", quotaCheck.error), 0);
  }
  let response: Response;
  try {
    response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account) + "/ai/run/" + SCHNELL_MODEL,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt, steps: SCHNELL_STEPS }),
        signal: AbortSignal.timeout(70_000),
      },
    );
  } catch (error) {
    return fail(coded("NET", errorMessage(error, "Cloudflare didn’t respond.")), 1);
  }
  id = headerId(response.headers, null);
  try {
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    id = headerId(response.headers, json);
    if (!response.ok) {
      const reason = cloudflareError(json) || "Cloudflare couldn’t make the photograph.";
      return fail(coded(String(response.status), reason), 1);
    }
    const image = (json as { result?: { image?: unknown } } | null)?.result?.image;
    if (typeof image !== "string" || !image.trim()) {
      return fail(coded("EMPTY", "Cloudflare returned no photograph."), 1);
    }
    const neurons = neuronsOf(response.headers.get("cf-ai-neurons"));
    const usedNeurons = neurons ?? SCHNELL_NEURONS[SCHNELL_STEPS];
    const recorded = await recordSchnellNeurons(usedNeurons, quotaCheck.quota.used);
    return {
      ok: true,
      dataUrl: "data:image/jpeg;base64," + image.replace(/\s/g, ""),
      id,
      attempts: 1,
      // List value from the neurons used; billing records whether it fell in the free daily allowance.
      cost: Math.round(usedNeurons * NEURON_USD * 10000) / 10000,
      price: neurons === null ? "list" : "reported",
      neurons: usedNeurons,
      billing: recorded.billing,
      neuronsToday: recorded.totalToday,
    };
  } catch (error) {
    return fail(coded("EMPTY", errorMessage(error, "Cloudflare returned no photograph.")), 1);
  }
}

/** One attempt. A failure stays a failure. The user chooses whether to shoot again with Grok. */
async function cloudflarePhotograph(input: {
  prompt: string;
  images: string[];
  aspect: string;
}): Promise<ShotPhoto> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
  if (!cloudflareReady()) {
    return {
      ok: false,
      error: coded("CF", "Cloudflare is not enabled on the server. Nothing was charged. Choose Grok. This will not switch by itself."),
      id: "",
      attempts: 0,
      cost: null,
      price: "unknown",
    };
  }
  let response: Response;
  try {
    response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(fluxBody(input.prompt, input.images.slice(0, 10), input.aspect)),
      signal: AbortSignal.timeout(70_000),
    });
  } catch (error) {
    return {
      ok: false,
      error: coded(
        "NET",
        `${errorMessage(error, "Cloudflare didn’t respond.")} This attempt was not counted. Shoot again with Grok if you want. This will not switch by itself.`,
      ),
      id: "",
      attempts: 1,
      cost: null,
      price: "unknown",
    };
  }
  const id = headerId(response.headers, null);
  const type = (response.headers.get("content-type") ?? "").split(";")[0] || "";
  const fail = (error: string): ShotPhoto => ({
    ok: false,
    error: `${error} This attempt was not counted. Shoot again with Grok if you want. This will not switch by itself.`.slice(0, 420),
    id,
    attempts: 1,
    cost: null,
    price: "unknown",
  });
  try {
    if (type.startsWith("image/")) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!response.ok || !bytes.byteLength) return fail(coded(String(response.status), "Cloudflare returned no photograph."));
      return { ok: true, dataUrl: bytesToDataUrl(bytes, type), id: headerId(response.headers, null), attempts: 1, cost: FLUX_LIST_USD, price: "list" };
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    const seen = headerId(response.headers, json);
    if (!response.ok) {
      const reason = cloudflareError(json) || "Cloudflare couldn’t make the photograph.";
      return { ...fail(coded(String(response.status), reason)), id: seen };
    }
    const found = cloudflareImage(json);
    if (!found) return { ...fail(coded("EMPTY", "Cloudflare returned no photograph.")), id: seen };
    const reported = findCost(json);
    return {
      ok: true,
      dataUrl: await cloudflareDataUrl(found),
      id: seen,
      attempts: 1,
      cost: reported ?? FLUX_LIST_USD,
      price: reported == null ? "list" : "reported",
    };
  } catch (error) {
    return fail(coded("EMPTY", errorMessage(error, "Cloudflare returned no photograph.")));
  }
}

async function editPhotograph(payload: {
  model: string;
  prompt: string;
  images: { type: string; url: string }[];
  aspect_ratio: string;
  resolution: string;
  quality: string;
  response_format: string;
  n: number;
}): Promise<ShotPhoto> {
  let attempts = 0;
  const call = (body: unknown) => {
    attempts += 1;
    return xai("/images/edits", body, 45_000);
  };
  let result = await call(payload);
  if (!result.ok && /GEN-429|GEN-5\d\d|fetch failed|GEN-NET/i.test(result.error)) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    result = await call(payload);
  }
  if (!result.ok && /content-moderated|moderat/i.test(result.error)) {
    result = await call({
      ...payload,
      prompt: `${payload.prompt} Fully clothed. The costume covers the chest. Non-explicit. No nudity and no bare chest.`,
    });
  }
  if (!result.ok && /response_format|unknown|invalid/i.test(result.error)) {
    const { response_format: _ignored, ...rest } = payload;
    result = await call(rest);
  }
  const blank = { id: "", attempts, cost: null as null, price: "unknown" as const };
  if (!result || !("ok" in result)) {
    return { ok: false, error: coded("NET", "The image service timed out before the photograph was finished."), ...blank };
  }
  if (!result.ok) {
    if (result.error.startsWith("GEN-")) {
      const code = result.error.slice(4, result.error.indexOf(" ")) || "FAIL";
      return { ok: false, error: coded(code, result.error), ...blank };
    }
    const policy = /moderat|policy|safety|not allowed|violate/i.test(result.error);
    return {
      ok: false,
      error: coded(policy ? "POLICY" : "FAIL", policy ? "That frame was refused. Try another reference or a plainer note." : result.error),
      ...blank,
    };
  }
  const reported = findCost(result.json);
  const done = { id: requestIdOf(result.json), attempts, cost: reported, price: reported == null ? ("unknown" as const) : ("reported" as const) };
  try {
    return { ok: true, dataUrl: await imageJsonToDataUrl(result.json), ...done };
  } catch (error) {
    return { ok: false, error: coded("EMPTY", errorMessage(error, "The image service returned no photograph.")), ...blank };
  }
}

const FACE_PREPARE = ["1:1", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"] as const;

const FACE_KEEP =
  "This is a reference photo of one real person. Keep the same person, the same face, expression, moles, asymmetry, hair, clothes, background, and framing. Do not smooth the skin. Do not beautify. Do not change any feature. Do not add or remove anything.";

/** A larger or cleaner copy of a face photo. The person stays the same. */
export const prepareFace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing photo.");
    const record = input as { image?: unknown; mode?: unknown; aspect?: unknown };
    const image = assertDataUrl(typeof record.image === "string" ? record.image : "", "The face");
    const mode = record.mode === "upscale" || record.mode === "clean" ? record.mode : "";
    if (!mode) throw new Error("Choose upscale or clean up.");
    const aspect = FACE_PREPARE.includes(record.aspect as (typeof FACE_PREPARE)[number])
      ? (record.aspect as (typeof FACE_PREPARE)[number])
      : "3:4";
    return { image, mode, aspect };
  })
  .handler(async ({ data, context }) => {
    const { charge, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "help", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const prompt =
      data.mode === "upscale"
        ? `${FACE_KEEP} Make a larger, sharper copy, using only detail that was already in the photo.`
        : `${FACE_KEEP} Remove blur, noise, and compression. Leave everything else untouched.`;
    const payload = {
      model: "grok-imagine-image-2.0",
      prompt,
      images: [{ type: "image_url", url: data.image }],
      aspect_ratio: data.aspect,
      resolution: data.mode === "upscale" ? "2k" : "1k",
      quality: "medium",
      response_format: "url",
      n: 1,
    };
    let result = await editPhotograph(payload);
    if (!result.ok && data.mode === "upscale") {
      result = await editPhotograph({ ...payload, resolution: "1k" });
    }
    if (!result.ok) {
      await refund(context.userId, entry);
      return result;
    }
    return result;
  });

function dataUrlBytes(value: string): Uint8Array {
  const binary = atob(value.slice(value.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Words spoken in the selected part, with times counted from its start. */
async function transcribeSpeech(audio: string): Promise<string> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return "";
  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Uint8Array.from(dataUrlBytes(audio))], { type: "audio/wav" }),
      "speech.wav",
    );
    form.append("model", "grok-voice-transcribe-2.0");
    const response = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(40_000),
    });
    if (!response.ok) return "";
    const json = (await response.json()) as {
      text?: unknown;
      words?: { text?: unknown; start?: unknown; end?: unknown }[];
    };
    const lines: string[] = [];
    let group: string[] = [];
    let start = 0;
    let end = 0;
    for (const word of json.words ?? []) {
      const text = typeof word.text === "string" ? word.text.trim() : "";
      if (!text) continue;
      if (!group.length) start = Number(word.start) || 0;
      group.push(text);
      end = Number(word.end) || start;
      if (group.length >= 8) {
        lines.push(`${start.toFixed(1)}–${end.toFixed(1)}s ${group.join(" ")}`);
        group = [];
      }
    }
    if (group.length) lines.push(`${start.toFixed(1)}–${end.toFixed(1)}s ${group.join(" ")}`);
    if (lines.length) return lines.join("\n").slice(0, 1800);
    return typeof json.text === "string" ? json.text.trim().slice(0, 1800) : "";
  } catch {
    return "";
  }
}

/** A shot list for the marked part of a reference video. The person in it is not described. */
export const readShotList = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing video.");
    const record = input as { from?: unknown; to?: unknown; frames?: unknown; audio?: unknown };
    const from = Number(record.from);
    const to = Number(record.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from < 0.2 || to - from > 15) {
      throw new Error("Mark the part of the video to read.");
    }
    const frames = Array.isArray(record.frames)
      ? record.frames
          .map((item) => {
            if (!item || typeof item !== "object") return null;
            const row = item as { at?: unknown; image?: unknown };
            const at = Number(row.at);
            const image = typeof row.image === "string" ? row.image : "";
            if (!Number.isFinite(at) || !image.startsWith("data:image/")) return null;
            return { at, image: assertDataUrl(image, "A frame") };
          })
          .filter((item) => item !== null)
          .slice(0, 5)
      : [];
    if (frames.length < 2) throw new Error("Couldn’t read that part of the video.");
    const audio =
      typeof record.audio === "string" &&
      record.audio.startsWith("data:audio/wav") &&
      record.audio.length < 1_600_000
        ? record.audio
        : "";
    return { from, to, frames, audio };
  })
  .handler(async ({ data, context }) => {
    const { charge, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "help", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const spoken = data.audio ? await transcribeSpeech(data.audio) : "";
    const span = Math.round((data.to - data.from) * 10) / 10;
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0.2,
        max_tokens: 900,
        messages: [
          {
            role: "system",
            content:
              'You turn a short video into a shot list for a different person to perform. Reply with JSON only: {"shots":[{"from":0,"to":2,"description":"","action":"","dialogue":"","camera":""}]}. from and to are seconds from the start of this part. Cover the whole part, with no gaps and no overlap. Start a new shot when the action or the camera changes. Use one shot if nothing changes. At most 6 shots. description is the place, the clothes, and the light, in one sentence. Do not describe a face, age, or who the person is. action is what the body does. dialogue is only words from the transcript that fall in that shot, or empty. Do not invent speech. camera is the angle and the move.',
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `This part is ${span} seconds. The stills follow, each labeled with its time from the start of this part. ${
                  spoken
                    ? `Spoken words, with times counted from the start of this part:\n${spoken}`
                    : "No speech was heard, so leave every dialogue empty."
                }`,
              },
              ...data.frames.flatMap((frame) => [
                {
                  type: "text" as const,
                  text: `Still at ${Math.max(0, frame.at - data.from).toFixed(1)} seconds.`,
                },
                { type: "image_url" as const, image_url: { url: frame.image } },
              ]),
            ],
          },
        ],
      },
      45_000,
    );
    if (!result.ok) {
      await refund(context.userId, entry);
      return { ok: false as const, error: result.error };
    }
    try {
      const shots = shotsFromReading(extractJson(messageText(result.json)), data.to - data.from);
      if (!shots.length) {
        await refund(context.userId, entry);
        return { ok: false as const, error: "Couldn’t find shots in that part. Try again." };
      }
      return { ok: true as const, shots };
    } catch (error) {
      await refund(context.userId, entry);
      return { ok: false as const, error: errorMessage(error, "Couldn’t read a shot list from that part.") };
    }
  });

type ShootJob =
  | { status: "running"; at: number }
  | { status: "ready"; dataUrl: string; sent: string[]; held: string[]; gen: FrameGen; at: number }
  | { status: "error"; error: string; gen: FrameGen | null; at: number }
  | { status: "stopped"; at: number };

const shootJobs: Map<string, ShootJob> = ((globalThis as { __takeJobs?: Map<string, ShootJob> }).__takeJobs ??= new Map());

/** A job belongs to the person who started it, whatever id the browser sends. */
function jobKey(userId: string, jobId: string): string {
  return `${userId}:${jobId}`;
}

function pruneShootJobs() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of shootJobs) {
    if (job.status !== "running" && job.at < cutoff) shootJobs.delete(id);
  }
}

/** What can be seen in a finished photograph, so the Gallery can find it. */
export const tagPhoto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const url = (input as { image?: unknown } | null)?.image;
    if (typeof url !== "string") throw new Error("Nothing to read.");
    return { image: assertDataUrl(url, "The photo") };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0,
        max_tokens: 220,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "List what can be seen in this photograph so it can be found by search. Return JSON with keys tags and words. tags: 4 to 8 short labels, one or two words each, first letter capital, most useful first: the place, the main clothing, notable objects, the framing (Close-up, Half body or Full body), the light, and Smiling if they smile. words: up to 15 other plain words someone might search for, such as synonyms and colours, in one string. Do not guess who the person is, and do not mention age, ethnicity, religion, health, or body shape.",
              },
              { type: "image_url", image_url: { url: data.image } },
            ],
          },
        ],
      },
      30_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    try {
      const parsed = extractJson(messageText(result.json)) as { tags?: unknown; words?: unknown };
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().slice(0, 24)).filter(Boolean).slice(0, 8)
        : [];
      return { ok: true as const, tags, words: asText(parsed.words, "").slice(0, 300) };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that photo.") };
    }
  });

/** What the finished photograph shows. This is a reading of the picture, not the settings that were sent. */
export const readPhotograph = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    const url = (input as { image?: unknown } | null)?.image;
    if (typeof url !== "string") throw new Error("Nothing to read.");
    return { image: assertDataUrl(url, "The photo") };
  })
  .handler(async ({ data }) => {
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0,
        max_tokens: 420,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Describe only what is visible in this finished photograph. Do not guess what was requested and do not repeat a setting. Reply with JSON only, keys costume, pose, place, expression, camera, light, bust. costume is the garments, colour, neckline, layers, and jewelry you can see. pose is how the body stands or sits and where the arms are. place is the setting. expression is the mouth, teeth, gaze, and brows. camera is the angle, the crop, and an estimated full-frame lens and f-stop. light is soft or hard and where it comes from. bust is the clothed chest only: how far it projects, where the fullest part sits from top to bottom, how far apart the two sides sit, and whether the sides match. Say if it reads round, low and full, wide and shallow, or narrow. Do not invent a cup letter. Do not name the person, their age, or their ethnicity.",
              },
              { type: "image_url", image_url: { url: data.image } },
            ],
          },
        ],
      },
      30_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    try {
      const parsed = extractJson(messageText(result.json)) as Record<string, unknown>;
      const line = (label: string, key: string) => {
        const value = asText(parsed[key], "").slice(0, 280);
        return value ? { label, value, wide: true as const } : null;
      };
      const lines = [
        line("Costume", "costume"),
        line("Pose", "pose"),
        line("Place", "place"),
        line("Expression", "expression"),
        line("Camera", "camera"),
        line("Light", "light"),
        line("Bust", "bust"),
      ].filter((item): item is { label: string; value: string; wide: true } => Boolean(item));
      if (!lines.length) return { ok: false as const, error: "Couldn’t read that photograph." };
      return { ok: true as const, lines };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read that photograph.") };
    }
  });

export const suggestInteractions = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Nothing to read.");
    const url = (input as { sceneDataUrl?: unknown }).sceneDataUrl;
    if (typeof url !== "string" || !url.trim()) throw new Error("Choose a reference.");
    return { sceneDataUrl: assertDataUrl(url, "The main reference") };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const result = await xai(
      "/chat/completions",
      {
        model: "grok-4.5",
        temperature: 0.2,
        max_tokens: 180,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Look only at how the people are placed. Do not describe faces, bodies, age, or identity. Return JSON with key tags: up to 3 short interaction phrases, such as hug, stand apart, handshake, or one slightly behind. If only one person is visible, return an empty tags array.",
              },
              { type: "image_url", image_url: { url: data.sceneDataUrl } },
            ],
          },
        ],
      },
      20_000,
    );
    if (!result.ok) return { ok: false as const, error: result.error };
    try {
      const parsed = extractJson(messageText(result.json)) as { tags?: unknown };
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags
            .filter((tag): tag is string => typeof tag === "string")
            .map((tag) => tag.trim().slice(0, 40))
            .filter(Boolean)
            .slice(0, 3)
        : [];
      return { ok: true as const, tags };
    } catch (error) {
      return { ok: false as const, error: errorMessage(error, "Couldn’t read interactions.") };
    }
  });

export const imageEngineStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const schnell = schnellReady();
    let schnellQuota = null;
    if (schnell) {
      const { readSchnellQuota } = await import("@/lib/take/cf-quota.server");
      schnellQuota = await readSchnellQuota().catch(() => null);
    }
    return { grok: true as const, cloudflare: cloudflareReady(), schnell, schnellQuota };
  });

export const beginTake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(validateTake)
  .handler(async ({ data, context }) => {
    const { charge, refund } = await import("@/lib/take/usage.server");
    pruneShootJobs();
    const jobId = data.jobId || crypto.randomUUID();
    const key = jobKey(context.userId, jobId);
    let existing = shootJobs.get(key);
    if (!existing) {
      const allowed = await charge(context.userId, "photo", jobId);
      if (!allowed.ok) return { ok: false as const, error: allowed.error };
      // Stop, or a second start, may have landed while the count was saved.
      existing = shootJobs.get(key);
    }
    if (existing?.status === "stopped") return { ok: true as const, jobId, stopped: true as const };
    if (existing?.status === "running" || existing?.status === "ready") return { ok: true as const, jobId };
    if (existing?.status === "error") {
      const allowed = await charge(context.userId, "photo", jobId);
      if (!allowed.ok) return { ok: false as const, error: allowed.error };
    }
    shootJobs.set(key, { status: "running", at: Date.now() });
    const input = data;
    setTimeout(() => {
      void renderTake(input)
        .then(async (result) => {
          if (!result.ok) await refund(context.userId, jobId).catch(() => undefined);
          if (shootJobs.get(key)?.status === "stopped") return;
          shootJobs.set(
            key,
            result.ok
              ? { status: "ready", dataUrl: result.dataUrl, sent: result.sent ?? [], held: result.held ?? [], gen: result.gen, at: Date.now() }
              : { status: "error", error: result.error, gen: result.gen, at: Date.now() },
          );
        })
        .catch(async (error: unknown) => {
          await refund(context.userId, jobId).catch(() => undefined);
          if (shootJobs.get(key)?.status === "stopped") return;
          shootJobs.set(key, { status: "error", error: coded("FAIL", errorMessage(error, "The shoot didn’t come back.")), gen: null, at: Date.now() });
        });
    }, 0);
    return { ok: true as const, jobId };
  });

export const stopTake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { jobId?: unknown }).jobId !== "string") {
      throw new Error("Missing shoot.");
    }
    return { jobId: (input as { jobId: string }).jobId };
  })
  .handler(({ data, context }) => {
    const key = jobKey(context.userId, data.jobId);
    const current = shootJobs.get(key);
    if (current?.status === "ready") return { ok: true as const };
    shootJobs.set(key, { status: "stopped", at: Date.now() });
    return { ok: true as const };
  });

export const readTake = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { jobId?: unknown }).jobId !== "string") {
      throw new Error("Missing shoot.");
    }
    return { jobId: (input as { jobId: string }).jobId };
  })
  .handler(({ data, context }) => {
    const job = shootJobs.get(jobKey(context.userId, data.jobId));
    if (!job) return { missing: true as const };
    if (job.status === "running") return { status: "running" as const };
    if (job.status === "stopped") return { status: "stopped" as const };
    if (job.status === "ready") return { status: "ready" as const, dataUrl: job.dataUrl, sent: job.sent, held: job.held, gen: job.gen };
    return { status: "error" as const, error: job.error, gen: job.gen };
  });

function requestIdOf(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const record = json as { request_id?: unknown; id?: unknown };
  if (typeof record.request_id === "string") return record.request_id;
  if (typeof record.id === "string") return record.id;
  return "";
}

async function xaiGet(path: string, timeoutMs = 30_000): Promise<XaiResult> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return { ok: false, error: coded("KEY", "Video isn’t available in this preview yet.") };
  try {
    const response = await fetch(`https://api.x.ai/v1${path}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) return { ok: false, error: readError(json, response.status) };
    return { ok: true, json };
  } catch (error) {
    return { ok: false, error: coded("NET", errorMessage(error, "The video service didn’t respond.")) };
  }
}

async function downloadVideo(url: string): Promise<string> {
  if (!publicImageUrl(url)) throw new Error("The video link wasn’t public.");
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error("Couldn’t download the video.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > 30_000_000) throw new Error("That video is too large to keep on this device.");
  const mime = (response.headers.get("content-type") ?? "video/mp4").split(";")[0] || "video/mp4";
  return bytesToDataUrl(bytes, mime.startsWith("video/") ? mime : "video/mp4");
}

/** What the reference video is doing, so a different person can perform it. The picture is not sent on. */
async function readReferenceMotion(image: string): Promise<string> {
  const result = await xai(
    "/chat/completions",
    {
      model: "grok-4.5",
      temperature: 0.1,
      max_tokens: 320,
      messages: [
        {
          role: "system",
          content:
            "You describe a moment from a video so it can be performed by a different person. Reply with JSON only. Do not describe a face, hair, skin, age, ethnicity, or identity. Expression means only the action of the mouth, teeth, gaze, and brows.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "This is one moment from a reference video. Describe the action so someone else can do it. motion: what the body is doing and how it is moving. expression: a detailed description of the mouth, how far it is open, whether teeth show, the gaze, and the brows. No expression picture will be sent, so the words must be enough. camera: angle and move. costume: garment, color, pattern, drape, jewelry. place: the setting and the light. Do not say who the person is. Return JSON with keys motion, expression, camera, costume, place.",
            },
            { type: "image_url", image_url: { url: image } },
          ],
        },
      ],
    },
    20_000,
  );
  if (!result.ok) return "";
  const parsed = extractJson(messageText(result.json)) as Record<string, unknown>;
  const motion = asText(parsed.motion, "");
  const expression = asText(parsed.expression, "");
  const camera = asText(parsed.camera, "");
  const costume = asText(parsed.costume, "");
  const place = asText(parsed.place, "");
  return [
    motion ? `Motion, taken from the reference video: ${motion}.` : "",
    expression ? `Expression, taken from the reference video and not from any face photograph: ${expression}.` : "",
    camera ? `Camera, taken from the reference video: ${camera}.` : "",
    costume ? `Clothes, taken from the reference video: ${costume}.` : "",
    place ? `Place and light, taken from the reference video: ${place}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const beginClip = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing clip.");
    const record = input as {
      prompt?: unknown;
      image?: unknown;
      end?: unknown;
      duration?: unknown;
      references?: unknown;
      pin?: unknown;
      guide?: unknown;
    };
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 4000) : "";
    if (!prompt) throw new Error("Add a line for the motion, or a script.");
    const pin = record.pin !== false;
    const image =
      typeof record.image === "string" && record.image ? assertDataUrl(record.image, "Start frame") : "";
    if (pin && !image) throw new Error("Choose a start photograph.");
    const end = typeof record.end === "string" && record.end ? assertDataUrl(record.end, "End frame") : "";
    const guide =
      typeof record.guide === "string" && record.guide.startsWith("data:image/")
        ? assertDataUrl(record.guide, "The reference")
        : "";
    const references = Array.isArray(record.references)
      ? record.references
          .filter((item): item is string => typeof item === "string" && item.startsWith("data:image/"))
          .slice(0, 7)
          .map((url) => assertDataUrl(url, "Reference"))
      : [];
    if (!pin && !references.length) throw new Error("Choose a model who has a face photo.");
    const asked = Math.round(Number(record.duration));
    const duration = asked >= 1 && asked <= 15 ? asked : 10;
    return { prompt, image, end, duration, references, pin, guide };
  })
  .handler(async ({ data, context }) => {
    const { charge, fileClip, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "clip", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    let prompt = data.prompt;
    if (data.guide) {
      const read = await readReferenceMotion(data.guide).catch(() => "");
      if (read) prompt = `${prompt} ${read}`.slice(0, 4000);
    }
    if (!data.pin) {
      const bare = {
        prompt,
        duration: data.duration,
        resolution: "720p",
        aspect_ratio: "9:16",
        reference_images: data.references.map((url) => ({ url })),
      };
      let result = await xai("/videos/generations", { model: "grok-imagine-video-1.5", ...bare }, 60_000);
      if (!result.ok && data.references.length > 4 && /reference|unknown|extra|invalid|too many/i.test(result.error)) {
        result = await xai(
          "/videos/generations",
          { model: "grok-imagine-video-1.5", ...bare, reference_images: data.references.slice(0, 4).map((url) => ({ url })) },
          60_000,
        );
      }
      if (!result.ok) {
        await refund(context.userId, entry);
        return { ok: false as const, error: result.error };
      }
      const requestId = requestIdOf(result.json);
      if (!requestId) {
        await refund(context.userId, entry);
        return { ok: false as const, error: coded("FAIL", "The video service didn’t start.") };
      }
      await fileClip(context.userId, entry, requestId);
      return { ok: true as const, requestId };
    }
    const base = {
      prompt,
      duration: data.duration,
      resolution: "720p",
      aspect_ratio: "9:16",
      image: { url: data.image },
    };
    const withEnd = data.end ? { ...base, last_frame: { url: data.end } } : base;
    const withRefs = data.references.length
      ? { ...withEnd, reference_images: data.references.map((url) => ({ url })) }
      : withEnd;
    let result = await xai("/videos/generations", { model: "grok-imagine-video-1.5", ...withRefs }, 60_000);
    if (!result.ok && data.prompt.length > 1200 && /prompt|too long|length|characters/i.test(result.error)) {
      // A long shot list may be more than the model reads. Try once with the old limit.
      const short = { ...withRefs, prompt: data.prompt.slice(0, 1200) };
      result = await xai("/videos/generations", { model: "grok-imagine-video-1.5", ...short }, 60_000);
    }
    if (!result.ok && data.references.length > 4 && /reference|unknown|extra|invalid|too many/i.test(result.error)) {
      // Fewer pictures before none at all, without mentioning the ones left out.
      const fewer = {
        ...withRefs,
        prompt: data.prompt.replace(/Reference picture [5-7] is [^]*?\.(?= Reference picture| Show them| Product|$)/g, ""),
        reference_images: data.references.slice(0, 4).map((url) => ({ url })),
      };
      result = await xai("/videos/generations", { model: "grok-imagine-video-1.5", ...fewer }, 60_000);
    }
    if (!result.ok && data.references.length && /reference|unknown|extra|invalid/i.test(result.error)) {
      result = await xai("/videos/generations", { model: "grok-imagine-video-1.5", ...withEnd }, 60_000);
    }
    if (!result.ok && /model/i.test(result.error)) {
      result = await xai("/videos/generations", { model: "grok-imagine-video", ...withEnd }, 60_000);
    }
    if (!result.ok && data.end && /last_frame|unknown|extra|invalid/i.test(result.error)) {
      result = await xai(
        "/videos/generations",
        { model: "grok-imagine-video-1.5", ...base, prompt: `${data.prompt} Finish close to the second photograph.` },
        60_000,
      );
    }
    if (!result.ok) {
      await refund(context.userId, entry);
      return { ok: false as const, error: result.error };
    }
    const requestId = requestIdOf(result.json);
    if (!requestId) {
      await refund(context.userId, entry);
      return { ok: false as const, error: coded("FAIL", "The video service didn’t start.") };
    }
    await fileClip(context.userId, entry, requestId);
    return { ok: true as const, requestId };
  });

export const editClip = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing clip.");
    const record = input as { prompt?: unknown; video?: unknown; follow?: unknown };
    const follow = record.follow === true;
    let prompt = typeof record.prompt === "string" ? record.prompt.trim() : "";
    if (follow) {
      prompt = `Take the expression from this reference video and do not replace it: the mouth, whether the teeth show, the gaze, and the brows. ${prompt}`;
    }
    prompt = prompt.slice(0, 800);
    const video = typeof record.video === "string" ? record.video.trim() : "";
    if (!prompt) throw new Error("Write what to change.");
    if (!video.startsWith("data:video/")) throw new Error("That clip can’t be edited.");
    if (video.length > 12_000_000) throw new Error("That clip is too long to edit. Use a clip of about 8 seconds.");
    return { prompt, video, follow };
  })
  .handler(async ({ data, context }) => {
    const { charge, fileClip, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "clip", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const tail = data.follow
      ? "Expression stays that of this reference video. Follow its motion, timing, and camera."
      : "Change only what this asks. Keep the same person, face, body, and everything else.";
    const payload = {
      prompt: `${data.prompt} ${tail}`,
      video: { url: data.video },
    };
    let result = await xai("/videos/edits", { model: "grok-imagine-video", ...payload }, 60_000);
    if (!result.ok && /model/i.test(result.error)) {
      result = await xai("/videos/edits", { model: "grok-imagine-video-1.5", ...payload }, 60_000);
    }
    if (!result.ok) {
      await refund(context.userId, entry);
      return { ok: false as const, error: result.error };
    }
    const requestId = requestIdOf(result.json);
    if (!requestId) {
      await refund(context.userId, entry);
      return { ok: false as const, error: coded("FAIL", "The edit didn’t start.") };
    }
    await fileClip(context.userId, entry, requestId);
    return { ok: true as const, requestId };
  });

export const readClip = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object" || typeof (input as { requestId?: unknown }).requestId !== "string") {
      throw new Error("Missing clip.");
    }
    return { requestId: (input as { requestId: string }).requestId };
  })
  .handler(async ({ data, context }) => {
    const { ownsClip, refund } = await import("@/lib/take/usage.server");
    if (!(await ownsClip(context.userId, data.requestId))) {
      return { ok: false as const, error: "That clip isn’t in this account." };
    }
    const result = await xaiGet(`/videos/${encodeURIComponent(data.requestId)}`);
    if (!result.ok) return { ok: false as const, error: result.error };
    const record = result.json as {
      status?: string;
      error?: { message?: string } | string;
      video?: { url?: string };
    };
    const status = (record?.status ?? "").toLowerCase();
    if (status === "failed" || status === "expired") {
      await refund(context.userId, `clip:${data.requestId}`);
      const reason = typeof record.error === "string" ? record.error : record.error?.message;
      return { ok: false as const, error: coded("FAIL", reason || "The video didn’t finish.") };
    }
    if (status !== "done") return { ok: true as const, status: "running" as const };
    const url = record.video?.url;
    if (!url) return { ok: false as const, error: coded("EMPTY", "The video service returned no clip.") };
    try {
      return { ok: true as const, status: "ready" as const, dataUrl: await downloadVideo(url) };
    } catch (error) {
      return { ok: false as const, error: coded("READ", errorMessage(error, "Couldn’t save the video.")) };
    }
  });

const TONE_LINE: Record<string, string> = {
  slow: "<slow>I'm here. Say what happens next.</slow>",
  fast: "<fast>I'm here. Say what happens next.</fast>",
  joy: "I'm here, and I'm glad. Say what happens next.",
  excitement: "<loud>I'm here. Say what happens next.</loud>",
  sleepy: "<soft>I'm here. Say what happens next.</soft>",
  high: "I'm here. Say what happens next.",
  love: "<soft>I'm here. Say what happens next.</soft>",
  sensual: "<whisper>I'm here. Say what happens next.</whisper>",
  energetic: "<fast>I'm here. Let's go.</fast>",
};

export const speakVoice = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing voice.");
    const record = input as { voice?: unknown; tone?: unknown };
    const voice = typeof record.voice === "string" ? record.voice.trim().toLowerCase().slice(0, 20) : "";
    const tone = typeof record.tone === "string" ? record.tone : "joy";
    if (!voice) throw new Error("Choose a voice.");
    return { voice, tone };
  })
  .handler(async ({ data, context }) => {
    const { charge } = await import("@/lib/take/usage.server");
    const allowed = await charge(context.userId, "help");
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false as const, error: coded("KEY", "Voice isn’t available in this preview yet.") };
    const body = {
      model: "grok-voice-tts-1.0",
      input: TONE_LINE[data.tone] ?? TONE_LINE.joy,
      voice: data.voice,
      response_format: "mp3",
    };
    try {
      const response = await fetch("https://api.x.ai/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(40_000),
      });
      if (!response.ok) {
        const text = await response.text();
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        return { ok: false as const, error: readError(json, response.status) };
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength < 200) return { ok: false as const, error: coded("EMPTY", "That voice didn’t come back.") };
      return { ok: true as const, dataUrl: bytesToDataUrl(bytes, "audio/mpeg") };
    } catch (error) {
      return { ok: false as const, error: coded("NET", errorMessage(error, "The voice service didn’t respond.")) };
    }
  });

async function creditCents(): Promise<number | null> {
  const apiKey = process.env.XAI_API_KEY;
  const management = process.env.XAI_MANAGEMENT_KEY?.trim();
  if (!apiKey || !management) return null;
  try {
    const info = await fetch("https://api.x.ai/v1/api-key", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    const key = (await info.json().catch(() => null)) as { team_id?: unknown } | null;
    const team =
      process.env.XAI_TEAM_ID?.trim() || (typeof key?.team_id === "string" ? key.team_id : "");
    if (!info.ok || !/^[0-9a-f-]{16,}$/i.test(team)) return null;
    const balance = await fetch(
      `https://management-api.x.ai/v1/billing/teams/${team}/prepaid/balance`,
      {
        headers: { Authorization: `Bearer ${management}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    const json = (await balance.json().catch(() => null)) as { total?: { val?: unknown } } | null;
    const cents = Number(json?.total?.val);
    if (!balance.ok || !Number.isFinite(cents)) return null;
    return Math.trunc(cents);
  } catch {
    return null;
  }
}

export const readUsage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { usageToday } = await import("@/lib/take/usage.server");
    const usage = await usageToday(context.userId);
    // The balance belongs to the owner. Nobody else should see it.
    return { ...usage, credits: usage.canCreate ? await creditCents() : null };
  });
