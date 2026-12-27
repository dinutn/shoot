export async function fileToJpegBlob(file: Blob, maxEdge = 1600, quality = 0.86): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn’t read that photo. Use a JPEG or PNG.");
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn’t prepare that photo.");
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Couldn’t prepare that photo."))),
        "image/jpeg",
        quality,
      );
    });
    return blob;
  } finally {
    bitmap.close();
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Couldn’t read that photo."));
    };
    reader.onerror = () => reject(new Error("Couldn’t read that photo."));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("The generated image was empty.");
  const meta = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mime = /data:(.*?);/.exec(meta)?.[1] || "image/jpeg";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function coverSceneFace(blob: Blob): Promise<Blob> {
  const jpeg = await fileToJpegBlob(blob, 640, 0.68);
  const bitmap = await createImageBitmap(jpeg);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return jpeg;
    context.drawImage(bitmap, 0, 0);
    const cx = canvas.width * 0.5;
    const cy = canvas.height * 0.28;
    const rx = canvas.width * 0.34;
    const ry = canvas.height * 0.24;
    const corners = [
      context.getImageData(2, 2, 1, 1).data,
      context.getImageData(Math.max(0, canvas.width - 3), 2, 1, 1).data,
      context.getImageData(2, Math.max(0, canvas.height - 3), 1, 1).data,
    ];
    const tone = corners[0] ?? [80, 80, 80, 255];
    context.fillStyle = `rgb(${tone[0]}, ${tone[1]}, ${tone[2]})`;
    context.beginPath();
    context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    context.fill();
    const covered = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Couldn’t prepare that photo."))),
        "image/jpeg",
        0.72,
      );
    });
    return covered;
  } finally {
    bitmap.close();
  }
}

export async function cropHead(blob: Blob): Promise<Blob> {
  const jpeg = await fileToJpegBlob(blob, 640, 0.8);
  const bitmap = await createImageBitmap(jpeg);
  try {
    const canvas = document.createElement("canvas");
    const x0 = Math.floor(bitmap.width * 0.12);
    const width = Math.max(1, Math.ceil(bitmap.width * 0.76));
    const height = Math.max(1, Math.ceil(bitmap.height * 0.62));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return jpeg;
    context.drawImage(bitmap, x0, 0, width, height, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("Couldn’t prepare that photo."))), "image/jpeg", 0.82);
    });
  } finally {
    bitmap.close();
  }
}

export async function coverOverridePerson(blob: Blob): Promise<Blob> {
  const jpeg = await fileToJpegBlob(blob, 640, 0.68);
  const bitmap = await createImageBitmap(jpeg);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return jpeg;
    context.drawImage(bitmap, 0, 0);
    const sample = context.getImageData(2, Math.max(0, canvas.height - 3), 1, 1).data;
    context.fillStyle = `rgb(${sample[0]}, ${sample[1]}, ${sample[2]})`;
    context.beginPath();
    context.ellipse(canvas.width * 0.5, canvas.height * 0.2, canvas.width * 0.46, canvas.height * 0.3, 0, 0, Math.PI * 2);
    context.fill();
    const covered = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("Couldn’t prepare that photo."))),
        "image/jpeg",
        0.72,
      );
    });
    return covered;
  } finally {
    bitmap.close();
  }
}

export async function blobToApiDataUrl(blob: Blob): Promise<string> {
  const jpeg = await fileToJpegBlob(blob, 640, 0.68);
  const dataUrl = await blobToDataUrl(jpeg);
  if (dataUrl.length > 900_000) {
    const smaller = await fileToJpegBlob(blob, 480, 0.6);
    return blobToDataUrl(smaller);
  }
  return dataUrl;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}
