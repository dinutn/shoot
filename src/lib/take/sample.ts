import { putBlob, putPersona, putPost } from "@/lib/take/db";
import { emptyOverrides, type Frame, type Persona, type Post } from "@/lib/take/types";

/** Plain drawn figures, so a visitor can look around before signing in. */
type Look = { sky: string; ground: string; coat: string; lean: number; close?: boolean };

const SKIN = "#8d8d8d";
const HAIR = "#2b2b2b";

async function draw(width: number, height: number, look: Look): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("Couldn’t draw the sample.");
  const sky = pen.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, look.sky);
  sky.addColorStop(1, look.ground);
  pen.fillStyle = sky;
  pen.fillRect(0, 0, width, height);
  const head = width * (look.close ? 0.2 : 0.095);
  const x = width * (0.5 + look.lean * 0.05);
  const y = height * (look.close ? 0.42 : 0.28);
  const oval = (cx: number, cy: number, rx: number, ry: number, fill: string) => {
    pen.fillStyle = fill;
    pen.beginPath();
    pen.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    pen.fill();
  };
  oval(x, y - head * 0.15, head * 1.15, head * 1.4, HAIR);
  pen.fillStyle = SKIN;
  pen.fillRect(x - head * 0.36, y + head * 0.7, head * 0.72, head * 1.1);
  pen.fillStyle = look.coat;
  pen.beginPath();
  pen.moveTo(x - head * 0.5, y + head * 1.6);
  pen.quadraticCurveTo(x - head * 2.3, y + head * 1.8, x - head * 2.2, y + head * 4.4);
  pen.lineTo(x - head * 1.7, height);
  pen.lineTo(x + head * 1.7, height);
  pen.lineTo(x + head * 2.2, y + head * 4.4);
  pen.quadraticCurveTo(x + head * 2.3, y + head * 1.8, x + head * 0.5, y + head * 1.6);
  pen.closePath();
  pen.fill();
  oval(x + look.lean * head * 0.1, y + head * 0.1, head * 0.86, head * 1.12, SKIN);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn’t draw the sample."))),
      "image/jpeg",
      0.9,
    ),
  );
}

const PERSON = "sample-model";
const SHOOT = "sample-shoot";

const PICTURES: Record<string, [number, number, Look]> = {
  "sample-face-1": [
    600,
    750,
    { sky: "#e9e9e9", ground: "#c4c4c4", coat: "#1f1f1f", lean: 0, close: true },
  ],
  "sample-face-2": [
    600,
    750,
    { sky: "#d6d6d6", ground: "#adadad", coat: "#1f1f1f", lean: 1, close: true },
  ],
  "sample-body-1": [600, 750, { sky: "#efefef", ground: "#cfcfcf", coat: "#3a3a3a", lean: 0 }],
  "sample-ref-1": [600, 800, { sky: "#bdbdbd", ground: "#5e5e5e", coat: "#f1f1f1", lean: -1 }],
  "sample-ref-2": [600, 800, { sky: "#f4f4f4", ground: "#9b9b9b", coat: "#4a4a4a", lean: 1 }],
  "sample-shot-1": [900, 1200, { sky: "#c9c9c9", ground: "#686868", coat: "#fafafa", lean: -1 }],
  "sample-shot-2": [900, 1200, { sky: "#fafafa", ground: "#a6a6a6", coat: "#2f2f2f", lean: 1 }],
};

/** Fill the visitor's own storage. The model goes in last, so a half-made sample is redone. */
export async function seedSample(): Promise<void> {
  for (const [id, [width, height, look]] of Object.entries(PICTURES)) {
    await putBlob(id, await draw(width, height, look));
  }
  const now = Date.now();
  const frame = (index: number): Frame => ({
    id: `sample-frame-${index}`,
    referenceId: `sample-reference-${index}`,
    note: "",
    aspect: "3:4",
    blobId: `sample-shot-${index}`,
    status: "ready",
    createdAt: now + index,
    version: index,
    tags: index === 1 ? ["Studio", "White shirt", "Half body"] : ["Studio", "Dark shirt", "Half body"],
  });
  const post: Post = {
    id: SHOOT,
    title: "Sample shoot",
    createdAt: now,
    updatedAt: now,
    instagramUrl: "",
    sourceCaption: "",
    personaId: PERSON,
    personaIds: [PERSON],
    interaction: "reference",
    interactionTags: [],
    aspect: "3:4",
    caption: "Soft light and a slow morning.",
    savedAt: null,
    realistic: true,
    amateur: false,
    bio: false,
    photo: false,
    light: "reference",
    lightRatio: "1:4",
    lightPattern: "loop",
    timeOfDay: "afternoon",
    naturalLight: "overcast",
    framing: "reference",
    shot: "ms",
    lens: null,
    aperture: null,
    sensitivity: null,
    overrides: emptyOverrides(),
    costumes: [],
    references: [1, 2].map((index) => ({
      id: `sample-reference-${index}`,
      blobId: `sample-ref-${index}`,
      source: "upload",
      selected: true,
    })),
    frames: [frame(1), frame(2)],
  };
  await putPost(post);
  const persona: Persona = {
    id: PERSON,
    name: "Sample model",
    createdAt: now,
    updatedAt: now,
    photos: [
      { id: "sample-photo-1", blobId: "sample-face-1", kind: "face" },
      { id: "sample-photo-2", blobId: "sample-face-2", kind: "face" },
      { id: "sample-photo-3", blobId: "sample-body-1", kind: "body", view: "front" },
    ],
    coverPhotoId: "sample-photo-1",
    analysis: null,
    bodyFigureId: null,
    grokSources: [],
    voices: [],
    defaults: [],
    sex: "female",
    origin: "",
    shapeMode: "detected",
    chosenShape: "",
  };
  await putPersona(persona);
}
