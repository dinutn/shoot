export const ASPECTS = [
  { id: "1:1", label: "Square" },
  { id: "3:4", label: "Portrait" },
  { id: "9:16", label: "Story" },
] as const;

export type AspectId = (typeof ASPECTS)[number]["id"];

export type FaceReading = {
  shape: string;
  eyes: string;
  brows: string;
  nose: string;
  lips: string;
  skin: string;
  marks: string;
};

export type HairReading = {
  type: string;
  length: string;
  color: string;
  texture: string;
  style: string;
};

export type BodyForm = {
  upperArm: number;
  chest: number;
  waist: number;
  hip: number;
  glute: number;
  thigh: number;
  sideMeasured: boolean;
  /** Sizes no photo showed clearly, so they are a judgement and not a reading. */
  estimated: string[];
};

function ratio(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return Math.round(number * 100) / 100;
}

function firstRatio(raw: Record<string, unknown>, keys: string[], min: number, max: number): number | null {
  for (const key of keys) {
    const found = ratio(raw[key], min, max);
    if (found != null) return found;
  }
  return null;
}

export const BODY_SIZES = [
  { id: "upperArm", label: "Upper arm" },
  { id: "chest", label: "Chest" },
  { id: "waist", label: "Waist" },
  { id: "hip", label: "Hip" },
  { id: "glute", label: "Glute" },
  { id: "thigh", label: "Thighs" },
] as const;

export function readBodyForm(value: unknown): BodyForm | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const upperArm = firstRatio(raw, ["upperArm", "arm"], 0.15, 0.9);
  const chest = firstRatio(raw, ["chest", "bust"], 1.1, 3.6);
  const waist = firstRatio(raw, ["waist"], 0.9, 3.2);
  const hip = firstRatio(raw, ["hip"], 1.2, 3.6);
  const glute = firstRatio(raw, ["glute", "seatDepth"], 0.5, 2.8);
  const thigh = firstRatio(raw, ["thigh", "thighs"], 0.35, 1.8);
  if (upperArm == null || chest == null || waist == null || hip == null || glute == null || thigh == null) return null;
  return {
    upperArm,
    chest,
    waist,
    hip,
    glute,
    thigh,
    sideMeasured: raw.sideMeasured === true,
    estimated: Array.isArray(raw.estimated)
      ? BODY_SIZES.map((size) => size.id).filter((id) => (raw.estimated as unknown[]).includes(id))
      : [],
  };
}

export function bodySizeLine(form: BodyForm | null | undefined): string {
  if (!form) return "";
  return `Persona body sizes measured from the body photographs, in head widths. Use these exact sizes. Do not slim or enlarge them: upper arm ${form.upperArm}, chest ${form.chest}, waist ${form.waist}, hip ${form.hip}, glute ${form.glute}, thighs ${form.thigh}.${
    form.estimated.length
      ? ` These sizes are estimates, so follow the body photographs where they show more: ${BODY_SIZES.filter((size) => form.estimated.includes(size.id))
          .map((size) => size.label.toLowerCase())
          .join(", ")}.`
      : ""
  }`;
}

export type BodyReading = {
  type: string;
  build: string;
  proportions: string;
  form: BodyForm | null;
};

export type StatureReading = {
  heightCm: number | null;
  weightKg: number | null;
  note: string;
};

export type Confidence = {
  face: number;
  body: number;
  faceTips: string[];
  bodyTips: string[];
  photoKey: string;
};

export type Analysis = {
  refused: boolean;
  reason: string;
  face: FaceReading;
  hair: HairReading;
  body: BodyReading;
  stature: StatureReading;
  presentation: string;
  brief: string;
  imagePrompt: string;
  confidence: Confidence | null;
};

export const PHOTO_LIMIT = 6;

export type GrokReference = {
  id: string;
  blobId: string;
  label: string;
};

export type GrokSource = {
  id: string;
  url: string;
  kind: "image" | "video";
  seed: string;
  visualIdentity: string;
  voice: string;
  model: string;
  prompt: string;
  posterBlobId: string | null;
  references: GrokReference[];
  addedAt: number;
};

export type PhotoKind = "face" | "body";

export const VOICE_TONES = [
  { id: "slow", label: "Slow" },
  { id: "fast", label: "Fast" },
  { id: "joy", label: "Joy" },
  { id: "excitement", label: "Excitement" },
  { id: "sleepy", label: "Sleepy" },
  { id: "high", label: "High" },
  { id: "love", label: "Love" },
  { id: "sensual", label: "Sensual" },
  { id: "energetic", label: "Energetic" },
] as const;

export type VoiceTone = (typeof VOICE_TONES)[number]["id"];

export const GENERATED_VOICES = [
  { id: "eve", label: "Eve" },
  { id: "ara", label: "Ara" },
  { id: "rex", label: "Rex" },
  { id: "sal", label: "Sal" },
  { id: "leo", label: "Leo" },
  { id: "luna", label: "Luna" },
] as const;

export type PersonaVoice = {
  id: string;
  name: string;
  tone: VoiceTone;
  blobId: string;
  kind: "sample" | "generated";
  isDefault: boolean;
};

export function normalizeVoices(value: unknown): PersonaVoice[] {
  if (!Array.isArray(value)) return [];
  const tones = new Set(VOICE_TONES.map((tone) => tone.id));
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const voice = item as Partial<PersonaVoice>;
    if (!voice.id || !voice.blobId || !voice.tone || !tones.has(voice.tone)) return [];
    return [
      {
        id: voice.id,
        name: (voice.name || "Voice").slice(0, 40),
        tone: voice.tone,
        blobId: voice.blobId,
        kind: voice.kind === "generated" ? ("generated" as const) : ("sample" as const),
        isDefault: voice.isDefault === true,
      },
    ];
  }).slice(0, 6);
}

export type PersonaPhoto = {
  id: string;
  blobId: string;
  kind: PhotoKind;
  sourceUrl?: string;
  view?: string;
  /** Who set `view`. The app may correct its own guess, never the person’s choice. */
  viewBy?: "app" | "person";
  /** Cropped by hand, so it is sent whole. Other face photos lose their edges first. */
  cropped?: boolean;
};

export const BODY_VIEWS = [
  { id: "front", label: "Front", words: ["front", "facing", "face on", "toward the camera"] },
  { id: "back", label: "Back", words: ["back", "behind", "from behind", "rear"] },
  { id: "side", label: "Side", words: ["side", "profile", "three-quarter", "three quarter"] },
  { id: "upper", label: "Upper", words: ["upper", "torso", "chest", "waist up", "bust"] },
  { id: "lower", label: "Lower", words: ["lower", "hips", "legs", "waist down", "thigh"] },
] as const;

export const FACE_VIEWS = [
  { id: "front", label: "Front" },
  { id: "threequarter", label: "Three-quarter" },
  { id: "left", label: "Facing left" },
  { id: "right", label: "Facing right" },
] as const;

export function viewsFor(kind: PhotoKind): readonly { id: string; label: string }[] {
  return kind === "face" ? FACE_VIEWS : BODY_VIEWS;
}

/** The app may set this photo's view: nobody chose one. Views from before `viewBy` were chosen. */
export function viewIsOpen(photo: PersonaPhoto): boolean {
  return photo.viewBy === "app" || (!photo.view && photo.viewBy !== "person");
}

export function withViews(photos: PersonaPhoto[], views: Map<string, string>): PersonaPhoto[] {
  return photos.map((photo) => {
    const view = views.get(photo.id);
    if (!view || !viewIsOpen(photo) || photo.view === view) return photo;
    if (!viewsFor(photoKind(photo)).some((item) => item.id === view)) return photo;
    return { ...photo, view, viewBy: "app" as const };
  });
}

export function bodyViewLabel(id: string | undefined): string {
  if (!id) return "";
  return BODY_VIEWS.find((view) => view.id === id)?.label ?? "";
}

export function viewScore(viewId: string | undefined, text: string): number {
  const view = BODY_VIEWS.find((item) => item.id === viewId);
  if (!view || !text) return 0;
  const hay = text.toLowerCase();
  return view.words.reduce((score, word) => score + (hay.includes(word) ? 1 : 0), 0);
}

export function pickBodyPhotos<T extends { id: string; view?: string }>(photos: T[], cap: number): T[] {
  const rank = (view?: string) => {
    const index = BODY_VIEWS.findIndex((item) => item.id === view);
    return index < 0 ? 99 : index;
  };
  const ordered = [...photos].sort((a, b) => rank(a.view) - rank(b.view));
  const picked: T[] = [];
  const used = new Set<string>();
  for (const photo of ordered) {
    if (photo.view && used.has(photo.view)) continue;
    picked.push(photo);
    if (photo.view) used.add(photo.view);
    if (picked.length >= cap) return picked;
  }
  for (const photo of ordered) {
    if (picked.some((item) => item.id === photo.id)) continue;
    picked.push(photo);
    if (picked.length >= cap) break;
  }
  return picked;
}

export type PersonaDefault = {
  id: string;
  name: string;
  note: string;
  blobId: string | null;
  enabled: boolean;
};

export const DEFAULT_SUGGESTIONS = [
  "Hairstyle",
  "Watch",
  "Mangalsutra",
  "Chain",
  "Bangle",
  "Earrings",
  "Nose stud",
  "Birth marks and moles",
  "Makeup",
] as const;

export function normalizeDefaults(value: unknown): PersonaDefault[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: PersonaDefault[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<PersonaDefault>;
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "";
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID(),
      name,
      note: typeof raw.note === "string" ? raw.note.trim().slice(0, 160) : "",
      blobId: typeof raw.blobId === "string" && raw.blobId ? raw.blobId : null,
      enabled: raw.enabled !== false,
    });
    if (items.length === 8) break;
  }
  return items;
}

export type Persona = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  photos: PersonaPhoto[];
  coverPhotoId: string | null;
  analysis: Analysis | null;
  bodyFigureId: string | null;
  grokSources: GrokSource[];
  voices: PersonaVoice[];
  defaults: PersonaDefault[];
};

export type ReferenceImage = {
  id: string;
  blobId: string;
  source: "instagram" | "upload";
  remoteUrl?: string;
  selected: boolean;
};

export type FaceMatch = {
  personaId: string;
  /** The face photos it was measured against, from `faceKey`. */
  key: string;
  /** 0 to 100, or null when the face isn't clear enough in the picture to compare. */
  score: number | null;
};

export type FrameStatus = "taking" | "ready" | "error";

export type Frame = {
  id: string;
  referenceId: string;
  note: string;
  aspect: AspectId;
  blobId: string | null;
  status: FrameStatus;
  error?: string;
  createdAt: number;
  startedAt?: number;
  version: number;
  jobId?: string;
  fromFrameId?: string;
  /** False leaves this photograph out of the post. Missing means it goes in. */
  keep?: boolean;
  /** How closely each model's face matches their own photos. Missing until it is measured. */
  match?: FaceMatch[];
  /** What is in the picture, for Gallery search and filters. Missing until it is read. */
  tags?: string[];
  /** More words for the same things, for search only. */
  words?: string;
};

export const SCENE_PARTS = [
  { id: "environment", label: "Environment", uses: "environment and setting" },
  { id: "costume", label: "Costume", uses: "clothing and costume" },
  { id: "pose", label: "Pose", uses: "pose" },
  { id: "expression", label: "Expression", uses: "facial expression" },
  { id: "camera", label: "Camera angle", uses: "camera angle" },
  { id: "framing", label: "Framing", uses: "framing and crop" },
] as const;

export type ScenePartId = (typeof SCENE_PARTS)[number]["id"];

export type SceneOverride = {
  id: ScenePartId;
  enabled: boolean;
  note: string;
  blobId: string | null;
  sourceUrl: string;
};

export type PersonaCostume = {
  personaId: string;
  enabled: boolean;
  note: string;
  blobId: string | null;
  sourceUrl: string;
};

export function emptyCostume(personaId: string): PersonaCostume {
  return { personaId, enabled: false, note: "", blobId: null, sourceUrl: "" };
}

export function normalizeCostumes(value: unknown): PersonaCostume[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const costumes: PersonaCostume[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<PersonaCostume>;
    if (typeof raw.personaId !== "string" || !raw.personaId || seen.has(raw.personaId)) continue;
    seen.add(raw.personaId);
    costumes.push({
      personaId: raw.personaId,
      enabled: Boolean(raw.enabled),
      note: typeof raw.note === "string" ? raw.note.slice(0, 400) : "",
      blobId: typeof raw.blobId === "string" && raw.blobId ? raw.blobId : null,
      sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl.slice(0, 500) : "",
    });
  }
  return costumes.slice(0, 6);
}

/** Face, body, and the scene already use three of the five edit images. */
export const MAX_OVERRIDE_IMAGES = 2;

export function emptyOverrides(): SceneOverride[] {
  return SCENE_PARTS.map((part) => ({ id: part.id, enabled: false, note: "", blobId: null, sourceUrl: "" }));
}

const LEGACY_PART: Record<string, ScenePartId> = { place: "environment" };

export function normalizeOverrides(value: unknown): SceneOverride[] {
  const incoming = Array.isArray(value) ? value : [];
  return SCENE_PARTS.map((part) => {
    const found = incoming.find((item) => {
      if (!item || typeof item !== "object") return false;
      const id = (item as { id?: unknown }).id;
      if (id === part.id) return true;
      return typeof id === "string" && LEGACY_PART[id] === part.id;
    }) as Partial<SceneOverride> | undefined;
    return {
      id: part.id,
      enabled: Boolean(found?.enabled),
      note: typeof found?.note === "string" ? found.note.slice(0, 400) : "",
      blobId: typeof found?.blobId === "string" && found.blobId ? found.blobId : null,
      sourceUrl: typeof found?.sourceUrl === "string" ? found.sourceUrl.slice(0, 500) : "",
    };
  });
}

export function liveOverrides(overrides: SceneOverride[]): SceneOverride[] {
  return overrides.filter((item) => item.enabled && (item.note.trim() || item.blobId));
}

export function overrideImageCount(overrides: SceneOverride[]): number {
  return liveOverrides(overrides).filter((item) => item.blobId).length;
}

export function shotPictureCount(overrides: SceneOverride[], costumes: PersonaCostume[]): number {
  const costumePictures = costumes.filter((item) => item.enabled && item.blobId).length;
  return overrideImageCount(overrides) + costumePictures;
}

export type Post = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  instagramUrl: string;
  sourceCaption: string;
  personaId: string | null;
  personaIds: string[];
  interaction: string;
  interactionTags: string[];
  aspect: AspectId;
  caption: string;
  /** Instagram accounts added to the end of the caption, without the @. */
  mentions?: string[];
  savedAt: number | null;
  realistic: boolean;
  amateur: boolean;
  bio: boolean;
  photo: boolean;
  light: LightMode;
  lightRatio: LightRatio;
  overrides: SceneOverride[];
  costumes: PersonaCostume[];
  references: ReferenceImage[];
  frames: Frame[];
};

export type LightMode = "reference" | "studio" | "ambient" | "natural-soft" | "natural-hard";
export type LightRatio = "1:1" | "2:1" | "4:1" | "8:1";

export const LIGHT_RATIOS: { id: LightRatio; label: string; note: string }[] = [
  { id: "1:1", label: "1:1", note: "Flat" },
  { id: "2:1", label: "2:1", note: "Gentle" },
  { id: "4:1", label: "4:1", note: "Classic" },
  { id: "8:1", label: "8:1", note: "Deep" },
];

export function normalizeRatio(value: unknown): LightRatio {
  if (value === "1:1" || value === "2:1" || value === "4:1" || value === "8:1") return value;
  return "4:1";
}

export const LIGHTS = [
  { id: "studio", label: "Studio lighting" },
  { id: "ambient", label: "Only ambient light" },
  { id: "natural", label: "Natural directional light" },
] as const;

export function normalizeLight(value: unknown): LightMode {
  if (value === "studio" || value === "ambient" || value === "natural-soft" || value === "natural-hard") return value;
  return "reference";
}

export const MAX_PERSONAS = 2;

export const INTERACTIONS = [
  { id: "reference", label: "As in the reference" },
  { id: "hug", label: "Hug" },
  { id: "apart", label: "Stand apart" },
  { id: "handshake", label: "Handshake" },
  { id: "side", label: "Side by side" },
  { id: "look", label: "Look at each other" },
] as const;

export function chosenPersonaIds(post: { personaId: string | null; personaIds?: string[] }): string[] {
  const ids = (post.personaIds ?? []).filter((id) => typeof id === "string" && id);
  if (ids.length) return ids.slice(0, MAX_PERSONAS);
  return post.personaId ? [post.personaId] : [];
}

export function photoKind(photo: { kind?: string }): PhotoKind {
  return photo.kind === "body" ? "body" : "face";
}

export function photosOf(persona: Persona, kind: PhotoKind): PersonaPhoto[] {
  return persona.photos.filter((photo) => photoKind(photo) === kind);
}

export function coverBlobId(persona: Persona): string | null {
  const faces = photosOf(persona, "face");
  const photo =
    faces.find((item) => item.id === persona.coverPhotoId) ?? faces[0] ?? persona.photos[0];
  return photo?.blobId ?? null;
}

export function personaCanTake(persona: Persona | null | undefined): boolean {
  return Boolean(
    persona &&
      photosOf(persona, "face").length > 0 &&
      photosOf(persona, "body").length > 0 &&
      persona.analysis &&
      !persona.analysis.refused &&
      persona.analysis.imagePrompt.trim(),
  );
}

export function nextVersion(frames: { version?: number }[]): number {
  return frames.reduce((max, frame) => Math.max(max, frame.version && frame.version > 0 ? frame.version : 0), 0) + 1;
}

export function versionName(version: number): string {
  return `v${version}`;
}

export function slugName(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return slug || "person";
}

export type PhotoTips = {
  faceTips: string[];
  bodyTips: string[];
};

export function photoKey(persona: Persona): string {
  return persona.photos
    .map((photo) => photo.id)
    .slice()
    .sort()
    .join(".");
}

export function stampConfidence(analysis: Analysis, persona: Persona): Analysis {
  if (!analysis.confidence) return analysis;
  return {
    ...analysis,
    confidence: { ...analysis.confidence, photoKey: photoKey(persona) },
  };
}

function uniqueTips(tips: string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const tip of tips) {
    const text = tip.trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length === 3) break;
  }
  return kept;
}

/** What to add or retake. The face score itself is measured, in likeness.ts. */
export function photoTips(persona: Persona): PhotoTips {
  const faces = photosOf(persona, "face");
  const bodies = photosOf(persona, "body");
  const faceTips: string[] = [];
  const bodyTips: string[] = [];
  if (!faces.length) faceTips.push("Add a clear front-facing face photo in daylight.");
  if (!bodies.length) bodyTips.push("Add a clothed full-length photo, head to feet.");
  else if (bodies.length === 1)
    bodyTips.push("Add a second body photo from the side or three-quarter.");
  else if (bodies.length === 2)
    bodyTips.push("Add one photo standing straight, in even light, fully clothed.");

  const saved = persona.analysis?.confidence ?? null;
  if (saved && (!saved.photoKey || saved.photoKey === photoKey(persona))) {
    if (faces.length) faceTips.push(...saved.faceTips);
    if (bodies.length) bodyTips.push(...saved.bodyTips);
  } else if (persona.photos.length) {
    bodyTips.push("Press Check photos for tips on these exact photos.");
  }
  return { faceTips: uniqueTips(faceTips), bodyTips: uniqueTips(bodyTips) };
}
