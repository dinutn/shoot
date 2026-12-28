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
import { SCENE_PARTS, bodyViewLabel, normalizeLight, normalizeRatio, readBodyForm, viewScore, type Analysis, type AspectId, type BodyForm, type LightMode, type LightRatio, type ScenePartId } from "@/lib/take/types";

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
  const record = json as { data?: { b64_json?: string; url?: string }[]; url?: string };
  const first = record?.data?.[0];
  if (first?.b64_json) return `data:image/jpeg;base64,${first.b64_json}`;
  const remote = first?.url || record?.url;
  if (remote && remote.startsWith("https://")) {
    const response = await fetch(remote, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error("Couldn’t download the generated image.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mime = (response.headers.get("content-type") ?? "image/jpeg").split(";")[0] || "image/jpeg";
    return bytesToDataUrl(bytes, mime);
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

const REFERENCE_VIDEO_BYTES = 8_000_000;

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
    throw new Error("That video is too long to use as a reference. Keep it under about 8 seconds.");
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
      prompt: `${named} ${data.sizes} Draw one diagram on a plain off-white background. Two solid ink silhouettes of that exact body, standing straight: front view on the left, side view on the right. Match the photographs exactly for upper-arm width, chest size, waist size, hip size, glute size, and thigh size. Do not slim, lengthen, or idealize. No face, no hair, no clothes, no fingers, no skin, no interior lines, no text, and no scene. A flat filled silhouette only.`,
      images: data.images.map((url) => ({ type: "image_url", url })),
      aspect_ratio: "1:1",
      resolution: "1k",
      quality: "low",
      response_format: "url",
      n: 1,
    });
  });

export const analyzePersona = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Add a photo first.");
    const record = input as { images?: unknown; faceCount?: unknown; note?: unknown; views?: unknown };
    if (!Array.isArray(record.images) || !record.images.length) throw new Error("Add a photo first.");
    const images = record.images.filter((item): item is string => typeof item === "string").slice(0, 12).map((item) => assertDataUrl(item, "A persona photo"));
    const faceCount = typeof record.faceCount === "number" ? Math.max(0, Math.min(images.length, Math.round(record.faceCount))) : 0;
    const note = typeof record.note === "string" ? record.note.trim().slice(0, 700) : "";
    const views = Array.isArray(record.views)
      ? record.views.filter((item): item is string => typeof item === "string").slice(0, images.length)
      : [];
    return { images, faceCount, note, views };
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
                text: `${data.views.length ? data.views.map((view, index) => `Image ${index + 1} is ${view === "face" ? "a face photo" : view === "body" ? "a clothed body photo with no view marked" : `the ${view} view of the clothed body`}.`).join(" ") : `The first ${data.faceCount} image${data.faceCount === 1 ? " is a face photo" : "s are face photos"}. The rest are clothed body photos.`} ${data.note ? `Extra identity note: ${data.note}` : ""} The body photos may be casual ones: seated, turned, cropped, or in loose clothes. Judge the real body from whatever they show together, allowing for the pose, the camera angle, the lens and the clothes. Always give body type, build and all six sizes, even when no straight view exists. In form.estimated list the names of the sizes that no photograph shows clearly. In photos add one entry for each body image: image (its number) and view (front, back, side, upper or lower; upper or lower only when just that half of the body shows). Measure the body that is actually in the photographs. Do not use a standard fashion figure and do not beautify. Every size is divided by the head width. Front view sets chest, waist, hip, and thigh width. Upper view sets upper-arm width and chest. Lower view sets hip and thigh width. Side or back view sets glute depth. Measure inside loose clothes, not the garment's flare. Set sideMeasured true only if a side or back view was provided. Return JSON with keys refused, reason, face (shape, eyes, brows, nose, lips, skin, marks), hair (type, length, color, texture, style), body (type, build, proportions), stature (heightCm, weightKg, note), presentation, brief, imagePrompt, confidence (face, body, faceTips, bodyTips), form (upperArm, chest, waist, hip, glute, thigh, sideMeasured, estimated), photos. imagePrompt must include these six sizes and must not include clothes, pose, or place.`,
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
  if (!faceDataUrls.length) throw new Error("Add a face photo.");
  const bodyDataUrl = typeof record.bodyDataUrl === "string" && record.bodyDataUrl.trim() ? assertDataUrl(record.bodyDataUrl, "The body photo") : "";
  const sceneDataUrl = typeof record.sceneDataUrl === "string" && record.sceneDataUrl.trim() ? assertDataUrl(record.sceneDataUrl, "The main reference") : "";
  const anchorDataUrl = typeof record.anchorDataUrl === "string" && record.anchorDataUrl.trim() ? assertDataUrl(record.anchorDataUrl, "The earlier photograph") : "";
  if (!anchorDataUrl && !bodyDataUrl) throw new Error("Add a clothed body photo.");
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
  const people = readPeople(record, faceDataUrls, bodyDataUrl, imagePrompt);
  if (!people.length) throw new Error("Choose a person.");
  for (const person of people) {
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
    interaction,
    people,
  };
}

function readDefaults(value: unknown): { name: string; note: string; dataUrl: string }[] {
  if (!Array.isArray(value)) return [];
  const items: { name: string; note: string; dataUrl: string }[] = [];
  for (const item of value.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { name?: unknown; note?: unknown; dataUrl?: unknown };
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    if (!name) continue;
    const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 160) : "";
    const dataUrl = typeof raw.dataUrl === "string" && raw.dataUrl.trim() ? assertDataUrl(raw.dataUrl, name) : "";
    items.push({ name, note, dataUrl });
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
): { name: string; imagePrompt: string; faceDataUrls: string[]; bodyDataUrl: string; bodyRefs: { dataUrl: string; view: string }[]; faceSheet: ViewSheet | null; faceWhole: boolean; bodySheet: ViewSheet | null; costumeNote: string; costumeDataUrl: string; defaults: { name: string; note: string; dataUrl: string }[] }[] {
  if (!Array.isArray(record.people)) {
    return [
      {
        name: "the persona",
        imagePrompt: fallbackPrompt,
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
  const people: { name: string; imagePrompt: string; faceDataUrls: string[]; bodyDataUrl: string; bodyRefs: { dataUrl: string; view: string }[]; faceSheet: ViewSheet | null; faceWhole: boolean; bodySheet: ViewSheet | null; costumeNote: string; costumeDataUrl: string; defaults: { name: string; note: string; dataUrl: string }[] }[] = [];
  for (const item of record.people.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : "the persona";
    const imagePrompt = typeof raw.imagePrompt === "string" ? raw.imagePrompt.trim().slice(0, 900) : "";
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
    people.push({ name, imagePrompt, faceDataUrls: faces, bodyDataUrl: body, bodyRefs: refs, faceSheet: readSheet(raw.faceSheet), faceWhole: raw.faceWhole === true, bodySheet: readSheet(raw.bodySheet), costumeNote, costumeDataUrl, defaults });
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

const LIGHT_LOOK: Record<Exclude<LightMode, "reference">, string> = {
  studio:
    "Light switch: predefined studio lighting. A soft key from about 45 degrees, a weaker fill, and a gentle rim so the person separates from the background. Controlled and even. No on-camera flash and no hard noon sun. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.",
  ambient:
    "Light switch: only ambient light. No studio heads, no flash, no added key, and no rim. The person is lit only by light already in the place, bounced from walls, sky, or nearby surfaces. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.",
  "natural-soft":
    "Light switch: natural directional light, soft. Daylight from one clear direction, diffused by cloud, open shade, or a large window. Soft shadows and gradual falloff. Not a studio setup and not flat ambient light. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.",
  "natural-hard":
    "Light switch: natural directional light, hard. Direct sun or a small undiffused source from one direction. Crisp shadow edges and brighter highlights. Not a studio setup and not flat ambient light. This replaces the light of the reference. Face, body, costume, pose, and place stay as already instructed.",
};

const RATIO_LOOK: Record<LightRatio, string> = {
  "1:1": "Lighting ratio 1:1. The key and the fill are equal, so shadows stay open and the face reads almost flat.",
  "2:1": "Lighting ratio 2:1. The fill is one stop under the key. Shadows are gentle.",
  "4:1": "Lighting ratio 4:1. The fill is two stops under the key. This is classic portrait contrast.",
  "8:1": "Lighting ratio 8:1. The fill is three stops under the key. The lit side is bright and the shadows are deep.",
};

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
  const result = await xai(
    "/chat/completions",
    {
      model: "grok-4.5",
      temperature: 0.1,
      max_tokens: 560,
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
              text: `This image is the main reference. Describe it so a different person can be photographed the same way. Costume must name the garment, color, pattern, drape, and visible jewelry. Pose must name how the body stands or sits, where the arms and hands are, and which way the head turns. Expression must be taken from this face, not invented: mouth open or closed, whether teeth show, gaze direction, and what the brows are doing. Do not describe who the person is. Also read the lens and the light. Focal is an estimated full-frame focal length in millimetres, such as 35mm, 50mm, or 85mm. Aperture is an estimated f-stop, such as f/1.8 or f/4. Light must say soft or hard, and where it comes from. Also return face as the rectangle of the facial skin only, from forehead to chin and cheek to cheek, normalized 0 to 1 with origin at the top left, keys x, y, w, h. Do not include hair or the body in that rectangle. ${notes ? `Written overrides: ${notes}` : ""} Return JSON with keys environment, costume, pose, expression, camera, framing, focal, aperture, light, face.`,
            },
            { type: "image_url", image_url: { url: data.sceneDataUrl } },
          ],
        },
      ],
    },
    20_000,
  );
  if (!result.ok) throw new Error(result.error);
  const parsed = extractJson(messageText(result.json)) as Record<string, unknown>;
  const scene: Record<ScenePartId, string> = {
    environment: asText(parsed.environment, "the setting of the main reference"),
    costume: asText(parsed.costume, "the clothing of the main reference"),
    pose: asText(parsed.pose, "the pose of the main reference"),
    expression: asText(parsed.expression, "the expression of the main reference"),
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

async function renderTake(data: TakeInput): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  const continuing = Boolean(data.anchorDataUrl);
  const read = continuing ? null : fallbackRead(data);
  const scene = read?.scene;
  const several = data.people.length > 1;
  const faceLimit = several ? 1 : 3;
  const people = data.people.map((person) => ({
    ...person,
    faceDataUrls: person.faceDataUrls.slice(0, faceLimit).map((url) => (person.faceWhole ? url : cropPersonaHead(url))),
  }));
  const scenePlate = continuing ? "" : coverReferenceFace(data.sceneDataUrl, read?.face ?? DEFAULT_FACE) || data.sceneDataUrl;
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
  function bodyLine(name: string, view: string) {
    const label = bodyViewLabel(view) || "unmarked";
    return `Image {slot} is the ${label} view of ${name}'s body. Match this photograph for upper-arm width, chest, waist, hip, glute, and thighs. Do not slim or enlarge those sizes. Do not copy the clothes or the pose. Do not use a body from the main reference or a costume picture.`;
  }
  /** One slot that carries every face photo of this person. */
  function addFace(person: (typeof people)[number]) {
    const sheet = person.faceSheet;
    if (sheet && sheet.count > 1) {
      return add(
        sheet.dataUrl,
        `Image {slot} is a sheet of ${sheet.count} photographs of the same person, ${person.name}, from different angles. Study all ${sheet.count} together and count them equally. Build ${person.name}'s face so it agrees with every one of them. For the head angle in this photograph, follow the photographs on the sheet that are closest to that angle, and use the others to check the nose, jaw, cheekbones, ears, and hairline. Identity only. Ignore the clothes, light, backgrounds, and expressions on the sheet. Never show the sheet, a grid, or the same person twice.`,
      );
    }
    const face = person.faceDataUrls[0];
    return face
      ? add(face, `Image {slot} is the only face photograph of ${person.name}. Use it for identity only. Ignore its clothes, pose, place, and expression.`)
      : false;
  }
  /** One slot that carries every body photo of this person. */
  function addBody(person: (typeof people)[number]) {
    const sheet = person.bodySheet;
    if (sheet && sheet.count > 1) {
      const views = sheet.views.map((view) => (bodyViewLabel(view) || "unmarked").toLowerCase());
      return add(
        sheet.dataUrl,
        `Image {slot} is a sheet of ${sheet.count} photographs of ${person.name}'s body${views.length ? `, in reading order: ${views.join(", ")}` : ""}. Study all of them together. Match upper-arm width, chest, waist, hip, glute, and thighs to every view, and follow the view closest to the camera angle in this photograph. Do not slim or enlarge those sizes. Do not copy the clothes or the poses. Never show the sheet or a grid. Do not use a body from the main reference or a costume picture.`,
      );
    }
    const body = rankedBodies(person)[0];
    return body ? add(body.dataUrl, bodyLine(person.name, body.view)) : false;
  }
  const costumeOn = people.some((person) => person.costumeNote || person.costumeDataUrl);
  const replaced = new Set(data.overrides.map((item) => item.id));
  const checklist = [
    "Checklist. Run this before rendering. Do not render a photograph that fails any rule.",
    costumeOn
      ? "Rule 1. Clothing comes only from each person's costume note or costume picture. Do not use the clothes in the main reference or in the persona photos."
      : "Rule 1. Clothing comes only from the main reference. Do not use the clothes in the persona photos.",
    replaced.has("environment")
      ? "The place comes only from the environment override. Do not use the place in the main reference."
      : "The place comes from the main reference.",
    replaced.has("pose") ? "The pose comes only from the pose override." : "The pose comes from the main reference.",
    replaced.has("expression")
      ? "The expression comes only from the expression override."
      : "The expression comes from the main reference image: the mouth, whether the teeth show, the gaze, and the brows. Do not copy the expression in a persona face photograph.",
    replaced.has("camera") || replaced.has("framing")
      ? "Camera angle and framing follow their overrides. Otherwise they follow the main reference."
      : "Camera angle and framing come from the main reference.",
    "Rule 2. Never use the reference image face. The face comes only from the persona, and agrees with every face photograph given of them, not just one.",
    "Rule 3. Never swap a face onto a picture. Rebuild the photograph.",
    "Rule 4. Never use the reference image body. Build and proportions come only from the persona body photographs, all views together.",
    "Rule 5. Never use a face or a body from an override picture or a costume picture.",
  ].join(" ");
  if (continuing) {
    add(
      data.anchorDataUrl,
      "Image {slot} is the selected photograph. Keep this person, clothes, jewelry, place, and light. Vary only the pose, expression, and camera angle.",
    );
    // A new camera angle shows sides of the face and body the selected photograph can't.
    for (const person of people) addFace(person);
    for (const person of people) addBody(person);
  } else {
    const skip = [
      costumeOn ? "clothing" : "",
      replaced.has("environment") ? "place" : "",
      replaced.has("pose") ? "pose" : "",
      replaced.has("expression") ? "expression" : "",
    ].filter(Boolean);
    add(
      scenePlate,
      `Image {slot} is the main reference. Use it only for what was not overridden. Do not use its face or its body.${skip.length ? ` Do not use its ${skip.join(", ")}.` : ""} Its face is covered and must not be reconstructed.`,
    );
    for (const person of people) {
      addFace(person);
    }
    for (const person of people) {
      if (costumeOn && several) break;
      addBody(person);
    }
    for (const person of people) {
      if (!person.costumeDataUrl) continue;
      add(
        person.costumeDataUrl,
        `Image {slot} is only the costume for ${person.name}. Dress ${person.name} in this clothing, jewelry, and drape. Ignore the clothes in the main reference. Do not use any face or body in this picture.`,
      );
    }
    for (const item of data.overrides) {
      if (!item.dataUrl) continue;
      const use =
        item.id === "environment"
          ? "the place only. Use this setting instead of the main reference. Do not copy a person from it."
          : item.id === "pose"
            ? "the pose only. Match the stance and the arms. Do not copy the face, body, or clothes."
            : item.id === "expression"
              ? "the expression only. Match the action, not the identity."
              : item.id === "camera"
                ? "the camera angle only."
                : "the framing only.";
      add(item.dataUrl, `Image {slot} is ${use}`);
    }
    if (costumeOn && several) {
      for (const person of people) addBody(person);
    }
    for (const person of people) {
      for (const item of person.defaults) {
        if (!item.dataUrl) continue;
        add(
          item.dataUrl,
          `Image {slot} is only ${person.name}'s ${item.name}. Use that item exactly. Do not copy a face or a body from it.`,
        );
      }
    }
    // Room left over goes to a larger copy of a photo that is already on a sheet.
    for (const person of people) {
      if (person.faceSheet && person.faceSheet.count > 1 && person.faceDataUrls[0]) {
        add(
          person.faceDataUrls[0],
          `Image {slot} is a larger copy of one photograph from ${person.name}'s face sheet, for skin and fine detail. It does not outrank the other angles. Do not force its head angle onto this photograph.`,
        );
      }
    }
  }
  const countLine = several
    ? `Create a new photograph of exactly ${people.length} adults: ${people.map((person) => person.name).join(" and ")}. Never swap a face onto image 1. Rebuild both people.`
    : "Create a new photograph of one adult. Never swap a face onto image 1. Rebuild the person.";
  const interaction =
    several && data.interaction
      ? interactionLine(data.interaction)
      : "";
  const lines = [
    ...(continuing ? [] : [checklist]),
    ...(continuing
      ? [
          "Create one new photograph that is a variation of the selected image, later in the same scene. Not a new place and not a new person. Fully clothed. Tasteful. No nudity. Natural micro pores. No extra people, no text, no watermark.",
          ...detail,
          "The clothes, jewelry, place, and light come only from the selected image. The person is the same person: their face and body must agree with the selected image and with every one of their own photographs, at whatever angle this one is taken from. Change the pose, the expression, and the camera angle.",
          data.note ? `Which moment to take: ${data.note}` : "Choose a different candid moment in this same scene.",
        ]
      : [
          `${countLine} Fully clothed. Tasteful. No nudity. Natural micro pores. No extra people, no text, no watermark.`,
          ...detail,
          `Place, shared by everyone: ${scene?.environment}. ${people
            .map((person) =>
              person.costumeNote || person.costumeDataUrl
                ? `Dress only ${person.name} in their costume: ${person.costumeNote || "the clothing in their costume picture"}. Do not use the clothes in the main reference.`
                : `Dress ${person.name} in the costume of the main reference: ${scene?.costume}.`,
            )
            .join(" ")} Use this pose unless an interaction below changes how they relate: ${scene?.pose}. ${replaced.has("expression") ? `Expression override: ${scene?.expression}.` : `Expression, taken from the main reference image, not from the persona photographs: ${scene?.expression}.`} Camera: ${scene?.camera}. Framing: ${scene?.framing}. Lens: ${read?.focal}, at ${read?.aperture}. ${data.light === "reference" ? `Light: ${read?.light}.` : "Light: use the light switch, not the light in the reference."}`,
          people.map((person) => `${person.name} measurements: ${person.imagePrompt}`).join(" "),
          "Body size lock. Upper arm, chest, waist, hip, glute, and thighs come only from the persona body photographs and the measured sizes. Do not borrow them from the main reference or a costume picture.",
          interaction,
          data.note ? `Extra note. It must not break the checklist: ${data.note}` : "No extra note.",
        ].filter(Boolean)),
    ...(continuing ? [] : [checklist]),
  ];
  if (data.realistic) lines.push(REALISTIC_LOOK);
  if (data.amateur) lines.push(AMATEUR_CAMERA);
  if (data.bio) lines.push(BIO_REALISM);
  if (data.photo) lines.push(PHOTO_REALISM);
  if (!continuing && data.light !== "reference") lines.push(LIGHT_LOOK[data.light]);
  if (!continuing && data.light === "studio") lines.push(RATIO_LOOK[data.lightRatio]);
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
  const payload = {
    model: "grok-imagine-image-2.0",
    prompt: lines.join(" "),
    images: images.map((url) => ({ type: "image_url", url })),
    aspect_ratio: data.aspect,
    resolution: "1k",
    quality: "low",
    response_format: "url",
    n: 1,
  };
  const first = await editPhotograph(payload);
  return first;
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

async function editPhotograph(payload: {
  model: string;
  prompt: string;
  images: { type: string; url: string }[];
  aspect_ratio: string;
  resolution: string;
  quality: string;
  response_format: string;
  n: number;
}): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  let result = await xai("/images/edits", payload, 70_000);
  if (!result.ok && /GEN-429|GEN-5\d\d|fetch failed|GEN-NET/i.test(result.error) && !/timeout|abort/i.test(result.error)) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    result = await xai("/images/edits", payload, 70_000);
  }
  if (!result.ok && /response_format|unknown|invalid/i.test(result.error)) {
    const { response_format: _ignored, ...rest } = payload;
    result = await xai("/images/edits", rest, 150_000);
  }
  if (!result || !("ok" in result)) {
    return { ok: false, error: coded("NET", "The image service timed out before the photograph was finished.") };
  }
  if (!result.ok) {
    if (result.error.startsWith("GEN-")) {
      const code = result.error.slice(4, result.error.indexOf(" ")) || "FAIL";
      return { ok: false, error: coded(code, result.error) };
    }
    const policy = /moderat|policy|safety|not allowed|violate/i.test(result.error);
    return {
      ok: false,
      error: coded(policy ? "POLICY" : "FAIL", policy ? "That frame was refused. Try another reference or a plainer note." : result.error),
    };
  }
  try {
    return { ok: true, dataUrl: await imageJsonToDataUrl(result.json) };
  } catch (error) {
    return { ok: false, error: coded("EMPTY", errorMessage(error, "The image service returned no photograph.")) };
  }
}

type ShootJob =
  | { status: "running"; at: number }
  | { status: "ready"; dataUrl: string; at: number }
  | { status: "error"; error: string; at: number }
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
              ? { status: "ready", dataUrl: result.dataUrl, at: Date.now() }
              : { status: "error", error: result.error, at: Date.now() },
          );
        })
        .catch(async (error: unknown) => {
          await refund(context.userId, jobId).catch(() => undefined);
          if (shootJobs.get(key)?.status === "stopped") return;
          shootJobs.set(key, { status: "error", error: coded("FAIL", errorMessage(error, "The shoot didn’t come back.")), at: Date.now() });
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
    if (job.status === "ready") return { status: "ready" as const, dataUrl: job.dataUrl };
    return { status: "error" as const, error: job.error };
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

export const beginClip = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Missing clip.");
    const record = input as { prompt?: unknown; image?: unknown; end?: unknown; duration?: unknown; references?: unknown };
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 4000) : "";
    if (!prompt) throw new Error("Add a line for the motion, or a script.");
    const image = typeof record.image === "string" ? assertDataUrl(record.image, "Start frame") : "";
    if (!image) throw new Error("Choose a start photograph.");
    const end = typeof record.end === "string" && record.end ? assertDataUrl(record.end, "End frame") : "";
    const references = Array.isArray(record.references)
      ? record.references
          .filter((item): item is string => typeof item === "string" && item.startsWith("data:image/"))
          .slice(0, 7)
          .map((url) => assertDataUrl(url, "Reference"))
      : [];
    const asked = Math.round(Number(record.duration));
    const duration = asked >= 1 && asked <= 15 ? asked : 10;
    return { prompt, image, end, duration, references };
  })
  .handler(async ({ data, context }) => {
    const { charge, fileClip, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "clip", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const base = {
      prompt: data.prompt,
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
    const record = input as { prompt?: unknown; video?: unknown };
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 800) : "";
    const video = typeof record.video === "string" ? record.video.trim() : "";
    if (!prompt) throw new Error("Write what to change.");
    if (!video.startsWith("data:video/")) throw new Error("That clip can’t be edited.");
    if (video.length > 12_000_000) throw new Error("That clip is too long to edit. Use a clip of about 8 seconds.");
    return { prompt, video };
  })
  .handler(async ({ data, context }) => {
    const { charge, fileClip, refund } = await import("@/lib/take/usage.server");
    const entry = crypto.randomUUID();
    const allowed = await charge(context.userId, "clip", entry);
    if (!allowed.ok) return { ok: false as const, error: allowed.error };
    const payload = {
      prompt: `${data.prompt} Change only what this asks. Keep the same person, face, body, and everything else.`,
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
