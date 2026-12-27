import { extractUrl } from "@/lib/take/ig-parse";

export type GrokKind = "image" | "video";

export type ParsedGrok = {
  id: string;
  kind: GrokKind;
  seed: string;
  visualIdentity: string;
  voice: string;
  model: string;
  prompt: string;
  mediaUrl: string;
  posterUrl: string;
  references: { url: string; label: string }[];
};

const IMAGE_HOSTS = new Set([
  "images-public.x.ai",
  "imgen.x.ai",
  "assets.grok.com",
  "assets.grokusercontent.com",
  "grok.com",
]);

export function grokPostTarget(raw: string): { id: string; seed: string; page: string } | null {
  let url: URL;
  try {
    url = new URL(extractUrl(raw));
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const grokHost = host === "grok.com" || host === "grok.x.ai" || host.endsWith(".grok.com");
  if (!grokHost && !IMAGE_HOSTS.has(host)) return null;
  const match = url.href.match(/imagine\/post\/([0-9a-f-]{16,})/i);
  const fromQuery = url.searchParams.get("seed") ?? url.searchParams.get("s") ?? "";
  const seed = /^\d{1,20}$/.test(fromQuery) ? fromQuery : "";
  if (!match?.[1] && !grokHost && !isGrokImageUrl(url.toString())) return null;
  return { id: match?.[1] ?? "", seed, page: url.toString() };
}

export function isGrokImageUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (!IMAGE_HOSTS.has(host)) return false;
    if (host === "grok.com" && !url.pathname.includes("/imagine/post/")) return false;
    return !/\.(mp4|webm|mov)(\?|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function walk(value: unknown, visit: (key: string, item: unknown) => void, depth = 0) {
  if (depth > 6 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 40)) walk(item, visit, depth + 1);
    return;
  }
  const node = record(value);
  if (!node) return;
  for (const [key, item] of Object.entries(node)) {
    visit(key, item);
    if (item && typeof item === "object") walk(item, visit, depth + 1);
  }
}

function seedFromTree(value: unknown): string {
  let found = "";
  walk(value, (key, item) => {
    if (found || !/seed/i.test(key)) return;
    if (typeof item === "number" && Number.isFinite(item)) found = String(Math.trunc(item));
    if (typeof item === "string" && /^\d{1,20}$/.test(item.trim())) found = item.trim();
  });
  return found;
}

function voiceFromTree(value: unknown): string {
  const names: string[] = [];
  walk(value, (key, item) => {
    if (!/voice|audio/i.test(key)) return;
    if (typeof item === "string") {
      const name = item.trim();
      if (name && !/^https?:/i.test(name) && name.length < 40) names.push(name);
      return;
    }
    const node = record(item);
    if (!node) return;
    const name = text(node.voiceId) || text(node.voice_id) || text(node.name) || text(node.id);
    if (name && !/^https?:/i.test(name) && name.length < 40 && !/^[0-9a-f-]{16,}$/i.test(name)) {
      names.push(name);
    }
  });
  return [...new Set(names.map((name) => name.toLowerCase()))].slice(0, 3).join(", ");
}

function identityFromTree(value: unknown, prompt: string): string {
  let found = "";
  walk(value, (key, item) => {
    if (found || !/visual.?identity|^identity$/i.test(key)) return;
    if (typeof item === "string" && item.trim()) found = item.trim();
  });
  return (found || prompt).slice(0, 900);
}

function mediaUrl(node: Record<string, unknown>): string {
  return text(node.mediaUrl) || text(node.media_url) || text(node.url) || text(node.imageUrl);
}

export function parseGrokPost(raw: unknown, urlSeed = ""): ParsedGrok | null {
  const root = record(raw);
  const post = record(root?.post) ?? root;
  if (!post) return null;
  const id = text(post.id);
  if (!id) return null;
  const media = mediaUrl(post);
  const mime = text(post.mimeType).toLowerCase();
  const mediaType = text(post.mediaType).toLowerCase();
  const kind: GrokKind =
    mediaType.includes("video") || mime.startsWith("video/") || /\.mp4(\?|$)/i.test(media) ? "video" : "image";
  const prompts: string[] = [];
  walk(post, (key, item) => {
    if (/prompt/i.test(key) && typeof item === "string" && item.trim().length > 20) prompts.push(item.trim());
  });
  prompts.sort((a, b) => b.length - a.length);
  const prompt = (prompts[0] ?? text(post.prompt) ?? text(post.originalPrompt)).slice(0, 900);
  const models: string[] = [];
  walk(post, (key, item) => {
    if (/model/i.test(key) && typeof item === "string" && item.trim()) models.push(item.trim());
  });
  const references: { url: string; label: string }[] = [];
  const seen = new Set<string>();
  const push = (candidate: string, label: string) => {
    if (!isGrokImageUrl(candidate) || candidate === media || seen.has(candidate)) return;
    seen.add(candidate);
    references.push({ url: candidate, label });
  };
  walk(post, (key, item) => {
    if (!/input|refer|image/i.test(key)) return;
    if (typeof item === "string") push(item, "Reference");
    const node = record(item);
    if (node) push(mediaUrl(node), text(node.prompt).slice(0, 80) || "Reference");
  });
  const posterUrl = kind === "video" ? `https://grok.com/imagine/post/${id}/image?v=3` : media;
  return {
    id,
    kind,
    seed: urlSeed || seedFromTree(post),
    visualIdentity: identityFromTree(post, prompt),
    voice: voiceFromTree(post),
    model: models[0] ?? "",
    prompt,
    mediaUrl: media,
    posterUrl: isGrokImageUrl(posterUrl) ? posterUrl : "",
    references: references.slice(0, 8),
  };
}

export function scrapeGrokImages(html: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const candidate = value.replace(/&/g, "&").replace(/\\u0026/g, "&").replace(/\\\//g, "/").trim();
    if (!candidate.startsWith("https://") || seen.has(candidate) || !isGrokImageUrl(candidate)) return;
    seen.add(candidate);
    found.push(candidate);
  };
  for (const match of html.matchAll(/property=["']og:image["']\s+content=["']([^"']+)["']/gi)) {
    if (match[1]) push(match[1]);
  }
  for (const match of html.matchAll(
    /https:\/\/(?:images-public\.x\.ai|imgen\.x\.ai|assets\.grok\.com|assets\.grokusercontent\.com)[^"'\\\s<>]+/gi,
  )) {
    push(match[0]);
  }
  return found.slice(0, 8);
}
