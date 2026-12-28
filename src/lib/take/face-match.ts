/**
 * Finds faces and measures how alike two of them are, in this browser. Nothing
 * is uploaded and no credits are used.
 *
 * YuNet finds each face and its eyes, nose and mouth. SFace turns the face into
 * 128 numbers; the closer two sets point the same way (their cosine, -1 to 1),
 * the more likely it is the same person.
 */
import type { InferenceSession, Tensor } from "onnxruntime-web/wasm";

export type FoundFace = {
  /** Width of the face in the picture's own pixels. */
  width: number;
  /** Which way it is turned: below 0 is left in the picture, above 0 is right. */
  turn: number;
  print: Float32Array;
};

type Engine = {
  find: InferenceSession;
  match: InferenceSession;
  tensor: (data: Float32Array, side: number) => Tensor;
};

type Box = { score: number; x: number; y: number; w: number; h: number; points: number[] };

const FIND_SIDE = 640;
const MATCH_SIDE = 112;
/** Where SFace expects the eyes, nose and mouth corners in its small picture. */
const PLACES = [
  38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041,
];

let engine: Promise<Engine> | null = null;

function open(): Promise<Engine> {
  engine ??= (async () => {
    const [ort, wasm] = await Promise.all([
      import("onnxruntime-web/wasm"),
      import("onnxruntime-web/ort-wasm-simd-threaded.wasm?url"),
    ]);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { wasm: wasm.default };
    ort.env.logLevel = "error";
    const quiet = { logSeverityLevel: 3 } as const;
    const find = await ort.InferenceSession.create("/face/find.onnx", quiet);
    const match = await ort.InferenceSession.create("/face/match.onnx", quiet);
    return {
      find,
      match,
      tensor: (data: Float32Array, side: number) =>
        new ort.Tensor("float32", data, [1, 3, side, side]),
    };
  })();
  // A dropped download must not break it for the rest of the visit.
  engine.catch(() => (engine = null));
  return engine;
}

function surface(side: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser can’t check faces.");
  context.imageSmoothingQuality = "high";
  return context;
}

function planes(context: CanvasRenderingContext2D, side: number, order: number[]): Float32Array {
  const pixels = context.getImageData(0, 0, side, side).data;
  const size = side * side;
  const out = new Float32Array(size * 3);
  for (let plane = 0; plane < 3; plane += 1) {
    const channel = order[plane] ?? 0;
    for (let i = 0; i < size; i += 1) out[plane * size + i] = pixels[i * 4 + channel] ?? 0;
  }
  return out;
}

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

async function boxes(on: Engine, bitmap: ImageBitmap): Promise<Box[]> {
  const scale = FIND_SIDE / Math.max(bitmap.width, bitmap.height);
  const context = surface(FIND_SIDE);
  context.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
  const result = await on.find.run({
    input: on.tensor(planes(context, FIND_SIDE, [2, 1, 0]), FIND_SIDE),
  });
  const found: Box[] = [];
  for (const stride of [8, 16, 32]) {
    const part = (name: string) => result[`${name}_${stride}`]?.data as Float32Array;
    const [cls, obj, bbox, kps] = [part("cls"), part("obj"), part("bbox"), part("kps")];
    const columns = FIND_SIDE / stride;
    for (let i = 0; i < cls.length; i += 1) {
      const score = Math.sqrt(Math.max(0, cls[i] ?? 0) * Math.max(0, obj[i] ?? 0));
      if (score < 0.6) continue;
      const column = i % columns;
      const row = Math.floor(i / columns);
      const at = (list: Float32Array, index: number) => list[index] ?? 0;
      const w = (Math.exp(at(bbox, i * 4 + 2)) * stride) / scale;
      const h = (Math.exp(at(bbox, i * 4 + 3)) * stride) / scale;
      const points: number[] = [];
      for (let p = 0; p < 5; p += 1) {
        points.push(((at(kps, i * 10 + p * 2) + column) * stride) / scale);
        points.push(((at(kps, i * 10 + p * 2 + 1) + row) * stride) / scale);
      }
      found.push({
        score,
        x: ((column + at(bbox, i * 4)) * stride) / scale - w / 2,
        y: ((row + at(bbox, i * 4 + 1)) * stride) / scale - h / 2,
        w,
        h,
        points,
      });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Box[] = [];
  for (const box of found) if (!kept.some((item) => overlap(item, box) > 0.3)) kept.push(box);
  return kept.sort((a, b) => b.w * b.h - a.w * a.h);
}

/** The turn, size and move that best puts these five points on SFace's places. */
function placing(points: number[]): [number, number, number, number] {
  let mx = 0;
  let my = 0;
  let nx = 0;
  let ny = 0;
  for (let i = 0; i < 10; i += 2) {
    mx += (points[i] ?? 0) / 5;
    my += (points[i + 1] ?? 0) / 5;
    nx += (PLACES[i] ?? 0) / 5;
    ny += (PLACES[i + 1] ?? 0) / 5;
  }
  let a = 0;
  let b = 0;
  let size = 0;
  for (let i = 0; i < 10; i += 2) {
    const x = (points[i] ?? 0) - mx;
    const y = (points[i + 1] ?? 0) - my;
    const u = (PLACES[i] ?? 0) - nx;
    const v = (PLACES[i + 1] ?? 0) - ny;
    a += x * u + y * v;
    b += x * v - y * u;
    size += x * x + y * y;
  }
  a /= size || 1;
  b /= size || 1;
  return [a, b, nx - (a * mx - b * my), ny - (b * mx + a * my)];
}

/** Every face in the picture, largest first. */
export async function findFaces(blob: Blob, limit = 6): Promise<FoundFace[]> {
  const on = await open();
  const bitmap = await createImageBitmap(blob);
  try {
    const found: FoundFace[] = [];
    for (const box of (await boxes(on, bitmap)).slice(0, limit)) {
      const [a, b, e, f] = placing(box.points);
      const context = surface(MATCH_SIDE);
      context.setTransform(a, b, -b, a, e, f);
      context.drawImage(bitmap, 0, 0);
      const result = await on.match.run({
        data: on.tensor(planes(context, MATCH_SIDE, [0, 1, 2]), MATCH_SIDE),
      });
      const raw = result["fc1"]?.data as Float32Array;
      const length = Math.hypot(...raw) || 1;
      const p = (index: number) => box.points[index] ?? 0;
      const eyes = Math.hypot(p(2) - p(0), p(3) - p(1)) || 1;
      found.push({
        width: box.w,
        turn: (p(4) - (p(0) + p(2)) / 2) / eyes,
        print: Float32Array.from(raw, (value) => value / length),
      });
    }
    return found;
  } finally {
    bitmap.close();
  }
}

export function likeness(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}
