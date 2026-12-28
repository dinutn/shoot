const AMP = String.fromCharCode(38);

const NAMED: Record<string, string> = {
  amp: AMP,
  quot: '"',
  lt: "<",
  gt: ">",
  apos: "'",
};

function decodeOnce(value: string): string {
  return value
    .replace(new RegExp(`${AMP}#x([0-9a-fA-F]+);`, "g"), (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(new RegExp(`${AMP}#(\\d+);`, "g"), (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(new RegExp(`${AMP}([a-z]+);`, "gi"), (match, name: string) => NAMED[name.toLowerCase()] ?? match);
}

export function decodeEntities(value: string): string {
  let text = value.split("\\u0026").join(AMP).split("\\/").join("/");
  for (let pass = 0; pass < 2; pass += 1) {
    const next = decodeOnce(text);
    if (next === text) break;
    text = next;
  }
  return text;
}

export function extractUrl(text: string): string {
  const match = text.match(/https?:\/\/[^\s]+/i);
  return (match?.[0] ?? text).trim().replace(/[),.;]+$/, "");
}

export type IgTarget =
  | {
      ok: true;
      type: "post";
      pageUrl: string;
      embedUrl: string;
      mediaUrl: string;
      shortcode: string;
    }
  | { ok: true; type: "cdn"; imageUrl: string }
  | { ok: false; error: string };

function hostname(raw: string): string | null {
  try {
    return new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export function isInstagramHost(raw: string): boolean {
  const host = hostname(raw);
  if (!host) return false;
  return host === "instagram.com" || host === "instagr.am" || host.endsWith(".instagram.com");
}

export function isAllowedImageHost(raw: string): boolean {
  const host = hostname(raw);
  if (!host) return false;
  return (
    host === "cdninstagram.com" ||
    host.endsWith(".cdninstagram.com") ||
    host === "fbcdn.net" ||
    host.endsWith(".fbcdn.net")
  );
}

export function instagramTarget(raw: string): IgTarget {
  const cleaned = extractUrl(raw);
  let url: URL;
  try {
    url = new URL(cleaned);
  } catch {
    return { ok: false, error: "Paste a full Instagram post or reel link." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "That link isn’t a web address." };
  }
  if (isAllowedImageHost(url.toString())) {
    return { ok: true, type: "cdn", imageUrl: url.toString() };
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host !== "instagram.com" && host !== "instagr.am" && !host.endsWith(".instagram.com")) {
    return {
      ok: false,
      error: "Use an Instagram post or reel link, or upload the frames yourself.",
    };
  }
  const match = url.pathname.match(
    /\/(?:share\/)?(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i,
  );
  if (!match?.[1] || !match[2]) {
    if (/^\/(stories|direct|explore|accounts)\b/i.test(url.pathname)) {
      return { ok: false, error: "Open a single post or reel. Stories and profiles don’t work here." };
    }
    return {
      ok: false,
      error: "That looks like a profile or a share wrapper. Open the post and copy its link.",
    };
  }
  const kind = match[1].toLowerCase();
  const resource = kind === "reels" || kind === "reel" ? "reel" : kind === "tv" ? "tv" : "p";
  const shortcode = match[2];
  const pageUrl = `https://www.instagram.com/${resource}/${shortcode}/`;
  return {
    ok: true,
    type: "post",
    shortcode,
    pageUrl,
    embedUrl: `${pageUrl}embed/captioned/`,
    mediaUrl: `${pageUrl}media/?size=l`,
  };
}

function unescapeInstagram(value: string): string {
  let text = value;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = text
      .replace(/\\\//g, "/")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\")
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)));
    if (next === text) break;
    text = next;
  }
  return text;
}

function carouselFromContext(html: string): string[] {
  const marker = 'contextJSON":"';
  const at = html.indexOf(marker);
  if (at < 0) return [];
  let index = at + marker.length;
  let raw = "";
  while (index < html.length) {
    if (html[index] === '"' && html[index - 1] !== "\\") break;
    raw += html[index];
    index += 1;
  }
  try {
    const decoded = JSON.parse(`"${raw}"`) as string;
    const data = JSON.parse(decoded) as {
      gql_data?: { shortcode_media?: Record<string, unknown> };
    };
    const media = data.gql_data?.shortcode_media;
    if (!media) return [];
    const sidecar = media.edge_sidecar_to_children as
      | { edges?: { node?: Record<string, unknown> }[] }
      | undefined;
    const nodes = sidecar?.edges?.length
      ? sidecar.edges.map((edge) => edge.node).filter((node): node is Record<string, unknown> => Boolean(node))
      : [media];
    const urls: string[] = [];
    for (const node of nodes) {
      const display = typeof node.display_url === "string" ? node.display_url : "";
      if (display.startsWith("https://")) urls.push(display);
    }
    return urls;
  } catch {
    return [];
  }
}

export function extractCarouselImages(html: string): string[] {
  const fromContext = carouselFromContext(html);
  if (fromContext.length) return fromContext;
  const at = html.indexOf("edge_sidecar_to_children");
  if (at < 0) return [];
  const text = unescapeInstagram(html.slice(at, at + 500_000));
  const urls: string[] = [];
  for (const match of text.matchAll(/display_url":"(https:\/\/[^"]+)"/g)) {
    if (match[1]) urls.push(decodeEntities(match[1]));
  }
  return urls;
}

export function extractImageUrls(html: string): string[] {
  const found: string[] = [];
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const source = tag[0];
    if (!/og:image|twitter:image/.test(source)) continue;
    const content = /content="([^"]+)"/i.exec(source);
    if (content?.[1]) found.push(decodeEntities(content[1]));
  }
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    const source = tag[0];
    if (!source.includes("EmbeddedMediaImage")) continue;
    const src = /src="([^"]+)"/i.exec(source);
    if (src?.[1]) found.push(decodeEntities(src[1]));
  }
  return found;
}

/** Video files on a public Instagram page or embed. Pictures are left out. */
export function extractVideoUrls(html: string): string[] {
  const text = unescapeInstagram(html);
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const candidate = decodeEntities(value).trim();
    if (!candidate.startsWith("https://") || seen.has(candidate)) return;
    if (!isAllowedImageHost(candidate)) return;
    const path = (() => {
      try {
        return new URL(candidate).pathname;
      } catch {
        return "";
      }
    })();
    if (!/\.mp4$/i.test(path) && !/\/o1\/v\/|\/v\/t50|\/v\/t16/i.test(path)) return;
    seen.add(candidate);
    found.push(candidate);
  };
  for (const tag of text.matchAll(/<meta\b[^>]*>/gi)) {
    const source = tag[0];
    if (!/og:video|twitter:player:stream/i.test(source)) continue;
    const content = /content="([^"]+)"/i.exec(source);
    if (content?.[1]) push(content[1]);
  }
  for (const match of text.matchAll(/"(?:video_url|contentUrl|playback_url)"\s*:\s*"([^"]+)"/g)) {
    if (match[1]) push(match[1]);
  }
  return found;
}

export function metaContent(html: string, property: string): string {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const source = tag[0];
    if (!source.includes(property)) continue;
    const content = /content="([^"]*)"/i.exec(source);
    if (content?.[1]) return decodeEntities(content[1]);
  }
  return "";
}

export function captionFromDescription(description: string): string {
  const quoted = description.match(/:\s*"([\s\S]*?)"\s*\.?\s*$/);
  const body = quoted?.[1] ?? description.match(/:\s*"([\s\S]+)/)?.[1]?.replace(/"\s*\.?\s*$/, "");
  if (!body) return "";
  return body.replace(/\\n/g, "\n").trim().slice(0, 2200);
}

export function handleFromMeta(title: string, description: string): string {
  const fromDescription = description.match(/-\s([A-Za-z0-9._]{2,30})\s+on\s/i);
  if (fromDescription?.[1]) return fromDescription[1];
  const fromTitle = title.match(/^(.{2,40}?)\s+on Instagram/i);
  return fromTitle?.[1]?.trim() ?? "";
}

function fileKey(url: string): string {
  const match = url.match(/\/(\d+_\d+_\d+_n)\./);
  return match?.[1] ?? url.split("?")[0] ?? url;
}

function imageScore(url: string): number {
  if (/stp=[^&"]*s(150|240|320|480)x/.test(url)) return 1;
  if (/s640x640/.test(url)) return 2;
  if (/p1080|dst-jpg_e35/.test(url)) return 5;
  return 3;
}

export function isPostImage(url: string): boolean {
  if (!isAllowedImageHost(url)) return false;
  try {
    const path = new URL(url).pathname;
    if (path.includes("/rsrc.php")) return false;
    if (/\/t51\.[^/]+-19\//.test(path)) return false;
    return true;
  } catch {
    return false;
  }
}

export function pickBestImages(urls: string[], limit = 8): string[] {
  const order: string[] = [];
  const best = new Map<string, { url: string; score: number }>();
  for (const url of urls) {
    if (!isPostImage(url)) continue;
    const key = fileKey(url);
    const score = imageScore(url);
    const prev = best.get(key);
    if (!prev) order.push(key);
    if (!prev || score > prev.score) best.set(key, { url, score });
  }
  return order
    .map((key) => best.get(key)?.url)
    .filter((url): url is string => Boolean(url))
    .slice(0, limit);
}
