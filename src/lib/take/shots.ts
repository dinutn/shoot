import { VOICE_TONES, type VoiceTone } from "@/lib/take/types";

/** One row of a clip's shot list. */
export type Shot = {
  id: string;
  character: string;
  /** What the picture shows: place, clothes, and light. */
  description: string;
  action: string;
  dialogue: string;
  camera: string;
  /** Empty means the character's own default tone. */
  tone: VoiceTone | "";
  secs: number;
  product: boolean;
  /** A still from a reference video, kept on this device. */
  frameId: string | null;
};

/** The clip lengths Grok Imagine allows, in seconds. */
export const CLIP_LENGTHS = Array.from({ length: 15 }, (_, index) => index + 1);
export const LONGEST_CLIP = CLIP_LENGTHS[CLIP_LENGTHS.length - 1];
export const MAX_SHOTS = 15;
/** Used until there are shots to add up. */
const NO_SHOTS_LENGTH = 10;

type Row = Omit<Shot, "id">;
const BLANK: Row = {
  character: "",
  description: "",
  action: "",
  dialogue: "",
  camera: "",
  tone: "",
  secs: 3,
  product: false,
  frameId: null,
};

export function newShot(row: Partial<Row> = {}): Shot {
  return { ...BLANK, ...row, id: crypto.randomUUID() };
}

export function isFilled(shot: Shot): boolean {
  return Boolean(
    shot.character.trim() ||
    shot.description.trim() ||
    shot.action.trim() ||
    shot.dialogue.trim() ||
    shot.camera.trim(),
  );
}

export function totalSecs(shots: Shot[]): number {
  return shots.reduce((sum, shot) => sum + shot.secs, 0);
}

export function secondsText(count: number): string {
  return `${count} ${count === 1 ? "second" : "seconds"}`;
}

/** Where a shot sits in the clip, counted from second 1: "4–6 sec". */
export function rangeOf(shots: Shot[], index: number): string {
  const from = totalSecs(shots.slice(0, index)) + 1;
  const to = from + shots[index].secs - 1;
  return from === to ? `${from} sec` : `${from}–${to} sec`;
}

/** Seconds a line takes to say, at a natural pace. */
export function secsToSay(dialogue: string): number {
  return Math.ceil(dialogue.trim().split(/\s+/).filter(Boolean).length / 2.5);
}

/** The clip follows its shots unless a length is chosen. `chosen` 0 means follow. */
export function clipLength(shots: Shot[], chosen: number): number {
  return chosen || Math.min(LONGEST_CLIP, totalSecs(shots) || NO_SHOTS_LENGTH);
}

export function toneLabel(tone: string): string {
  return VOICE_TONES.find((item) => item.id === tone)?.label ?? "";
}

/** What the video model is told, one line per shot. Shots past the end are left out. */
export function shotScript(
  shots: Shot[],
  length: number,
  toneOf: (character: string) => string,
): string {
  const anyProduct = shots.some((shot) => shot.product);
  let from = 0;
  const lines: string[] = [];
  for (const shot of shots) {
    if (from >= length) break;
    const to = Math.min(length, from + shot.secs);
    const who = shot.character.trim();
    const say = shot.dialogue.trim().replace(/^["“]|["”]$/g, "");
    const tone = toneLabel(shot.tone || toneOf(who)).toLowerCase();
    lines.push(
      [
        `Shot ${lines.length + 1}, ${from}s to ${to}s:`,
        shot.description.trim() ? `${shot.description.trim()}.` : "",
        [who, shot.action.trim()].filter(Boolean).join(": ") + (who || shot.action ? "." : ""),
        say
          ? `${who ? `${who} says` : "They say"}${tone ? ` (tone: ${tone})` : ""}: "${say}"`
          : "No speech.",
        shot.camera.trim() ? `Camera: ${shot.camera.trim()}.` : "",
        anyProduct ? (shot.product ? "The product is in this shot." : "No product.") : "",
      ]
        .filter((part) => part && part !== ".")
        .join(" ")
        .replace(/\.\./g, "."),
    );
    from = to;
  }
  return lines.join(" ");
}

/* Reading a table */

const COLUMNS = ["character", "secs", "description", "action", "dialogue", "tone", "camera", "product"] as const;
type Column = (typeof COLUMNS)[number];

const HEADINGS: Record<Column, RegExp> = {
  character: /charac|person|model|name|who/i,
  secs: /sec|dur|time|length/i,
  description: /desc|scene|screen|still/i,
  action: /action/i,
  dialogue: /dialog|line|speech/i,
  tone: /tone|voice|mood/i,
  camera: /camera|motion|view/i,
  product: /product|prop/i,
};

const TONES: [VoiceTone, RegExp][] = [
  ["slow", /slow|calm/i],
  ["fast", /fast|quick/i],
  ["joy", /joy|happ/i],
  ["excitement", /excit/i],
  ["sleepy", /sleep|tired/i],
  ["energetic", /energ/i],
  ["love", /love|tender/i],
  ["sensual", /sensual/i],
  ["high", /high/i],
];

/** Cells of text copied from Excel (tabs) or a CSV file, with quotes round cells that hold commas or line breaks. */
function cells(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  const first = source.split("\n")[0] ?? "";
  const count = (mark: string) => first.split(mark).length;
  const mark = source.includes("\t")
    ? "\t"
    : count("|") > 2
      ? "|"
      : count(";") > count(",")
        ? ";"
        : ",";
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  const end = () => {
    rows[rows.length - 1].push(cell.trim());
    cell = "";
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === mark) end();
    else if (char === "\n") {
      end();
      rows.push([]);
    } else if (char !== "\r") cell += char;
  }
  end();
  return rows
    .map((row) => (mark === "|" && !row[0] ? row.slice(1) : row))
    .filter((row) => row.some(Boolean) && !row.every((item) => /^[-:\s]*$/.test(item)));
}

/** "5", "5 sec" and "6-9" all work. A range counts both ends, so 6-9 is four seconds. */
function readSecs(text: string): number {
  const found = text.match(/\d+(\.\d+)?/g)?.map(Number);
  if (!found) return BLANK.secs;
  const value = found.length > 1 ? found[1] - found[0] + 1 : found[0];
  return Math.max(1, Math.min(LONGEST_CLIP, Math.round(value)));
}

export function shotsFromRows(rows: string[][]): Shot[] {
  if (!rows.length) return [];
  const heads = COLUMNS.map((column) =>
    rows[0].findIndex((cell) => cell.length < 30 && HEADINGS[column].test(cell)),
  );
  const hasHeads = heads.filter((index) => index >= 0).length >= 2;
  const body = rows.slice(hasHeads ? 1 : 0);
  // Without headings, a number in the second column means the seconds are there.
  const timed = /^\d/.test(body[0]?.[1] ?? "");
  const places = hasHeads
    ? heads
    : timed
      ? (body[0]?.length ?? 0) > 6
        ? [0, 1, -1, 2, 3, 4, 5, 6]
        : [0, 1, -1, 2, 3, -1, 4, -1]
      : [0, -1, -1, 1, 2, -1, 3, -1];
  return body
    .map((row) => {
      const read = (column: Column) => row[places[COLUMNS.indexOf(column)]] ?? "";
      return newShot({
        character: read("character").slice(0, 40),
        description: read("description").slice(0, 220),
        action: read("action").slice(0, 300),
        dialogue: read("dialogue").slice(0, 300),
        camera: read("camera").slice(0, 160),
        secs: readSecs(read("secs")),
        tone: TONES.find(([, words]) => words.test(read("tone")))?.[0] ?? "",
        product: /^(y|true|1$|on|show)/i.test(read("product")),
      });
    })
    .filter(isFilled)
    .slice(0, MAX_SHOTS);
}

export function shotsFromText(text: string): Shot[] {
  return shotsFromRows(cells(text));
}

export async function shotsFromFile(file: File): Promise<Shot[]> {
  if (/\.xlsx$/i.test(file.name)) return shotsFromRows(await sheetRows(await file.arrayBuffer()));
  const text = await file.text();
  // A picture or an old .xls file is not text. Reading it would fill the list with noise.
  if (text.includes("\0") || text.includes("\uFFFD")) throw new Error("That file isn’t a table.");
  return shotsFromText(text);
}

/** The first sheet of an Excel workbook. A workbook is a zip of XML files. */
async function sheetRows(buffer: ArrayBuffer): Promise<string[][]> {
  const view = new DataView(buffer);
  let tail = buffer.byteLength - 22;
  while (tail >= 0 && view.getUint32(tail, true) !== 0x06054b50) tail -= 1;
  if (tail < 0) throw new Error("That file isn’t an Excel workbook.");
  const files = new Map<string, { at: number; size: number; packed: boolean }>();
  let at = view.getUint32(tail + 16, true);
  for (let left = view.getUint16(tail + 10, true); left > 0; left -= 1) {
    const nameSize = view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameSize)), {
      at: view.getUint32(at + 42, true),
      size: view.getUint32(at + 20, true),
      packed: view.getUint16(at + 10, true) === 8,
    });
    at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const open = async (name: string): Promise<Document | null> => {
    const entry = files.get(name);
    if (!entry) return null;
    const start =
      entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
    const raw = new Blob([new Uint8Array(buffer, start, entry.size)]);
    const plain = entry.packed
      ? new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw")))
      : new Response(raw);
    return new DOMParser().parseFromString(await plain.text(), "application/xml");
  };
  const sheetName = [...files.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0];
  const sheet = sheetName ? await open(sheetName) : null;
  if (!sheet) throw new Error("That workbook has no sheet to read.");
  const words = (node: Element) =>
    [...node.getElementsByTagNameNS("*", "t")].map((item) => item.textContent ?? "").join("");
  const strings = await open("xl/sharedStrings.xml");
  const shared = strings ? [...strings.getElementsByTagNameNS("*", "si")].map(words) : [];
  return [...sheet.getElementsByTagNameNS("*", "row")]
    .map((row) => {
      const out: string[] = [];
      for (const cell of row.getElementsByTagNameNS("*", "c")) {
        const letters = (cell.getAttribute("r") ?? "").replace(/\d/g, "");
        const column = letters
          ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
          : out.length;
        const value = cell.getElementsByTagNameNS("*", "v")[0]?.textContent ?? "";
        const kind = cell.getAttribute("t");
        out[column] = (
          kind === "s" ? (shared[Number(value)] ?? "") : kind === "inlineStr" ? words(cell) : value
        ).trim();
      }
      return Array.from(out, (item) => item ?? "");
    })
    .filter((row) => row.some(Boolean));
}

export const SHOT_TEMPLATE =
  "\uFEFFCharacter,Seconds,Description,Action,Dialogue,Tone,Camera,Product\r\n" +
  'Ananya,5,A quiet garden in early light,Walks into the garden,,,"Wide, slow push in",No\r\n' +
  "Deepthi,4,A bench under a tree,Waves from the bench,Over here!,Excitement,Half body,Yes\r\n";

/** One row read from a reference video, before a still is attached. */
export type ListedShot = {
  secs: number;
  description: string;
  action: string;
  dialogue: string;
  camera: string;
  /** Seconds from the start of the selected part. */
  at: number;
};

function clipText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Turn a reading of one video part into shots whose seconds add up to that part. */
export function shotsFromReading(value: unknown, span: number): ListedShot[] {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { shots?: unknown }).shots)
      ? (value as { shots: unknown[] }).shots
      : [];
  const window = Math.min(LONGEST_CLIP, Math.max(0.4, span));
  const rough = list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const start = Number(row.from);
      const end = Number(row.to);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      const from = Math.min(Math.max(0, start), window);
      const to = Math.min(window, Math.max(from + 0.2, end));
      const shot = {
        from,
        to,
        description: clipText(row.description, 220),
        action: clipText(row.action, 300),
        dialogue: clipText(row.dialogue, 300),
        camera: clipText(row.camera, 160),
      };
      if (!shot.description && !shot.action && !shot.dialogue && !shot.camera) return null;
      return shot;
    })
    .filter((shot) => shot !== null)
    .sort((a, b) => a.from - b.from);
  const total = Math.max(1, Math.min(LONGEST_CLIP, Math.round(window)));
  const pieces = rough.slice(0, Math.min(6, total));
  if (!pieces.length) return [];
  const weights = pieces.map((shot) => Math.max(0.2, shot.to - shot.from));
  const weight = weights.reduce((sum, item) => sum + item, 0);
  const secs = weights.map((item) => Math.floor((item / weight) * total));
  let left = total - secs.reduce((sum, item) => sum + item, 0);
  const order = weights
    .map((item, index) => ({ index, rest: (item / weight) * total - secs[index] }))
    .sort((a, b) => b.rest - a.rest);
  for (const item of order) {
    if (left <= 0) break;
    secs[item.index] += 1;
    left -= 1;
  }
  for (let index = 0; index < secs.length; index += 1) {
    if (secs[index] >= 1) continue;
    const donor = secs.findIndex((item, at) => at !== index && item > 1);
    if (donor < 0) break;
    secs[donor] -= 1;
    secs[index] = 1;
  }
  return pieces.flatMap((shot, index) =>
    secs[index] >= 1
      ? [
          {
            secs: secs[index],
            description: shot.description,
            action: shot.action,
            dialogue: shot.dialogue,
            camera: shot.camera,
            at: Math.min(window - 0.05, Math.max(0, (shot.from + shot.to) / 2)),
          },
        ]
      : [],
  );
}
