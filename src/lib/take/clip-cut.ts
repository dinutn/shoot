/** Grok will only edit a reference clip up to this long. */
export const MAX_CLIP_SECS = 8.7;

const round = (value: number) => Math.round(value * 10) / 10;

/** Keep a chosen in and out inside the video, and inside the 8.7 second limit. */
export function fitWindow(
  duration: number,
  from: number,
  to: number,
): { from: number; to: number } {
  const length = Number.isFinite(duration) && duration > 0 ? duration : MAX_CLIP_SECS;
  let start = Math.min(Math.max(0, from), length);
  let end = Math.min(Math.max(0, to), length);
  if (end < start) [start, end] = [end, start];
  if (end - start < 0.2) end = Math.min(length, start + 0.2);
  if (end - start < 0.2) start = Math.max(0, end - 0.2);
  if (end - start > MAX_CLIP_SECS) end = start + MAX_CLIP_SECS;
  if (end > length) {
    end = length;
    start = Math.max(0, end - MAX_CLIP_SECS);
  }
  start = round(start);
  end = round(Math.min(length, end));
  if (end <= start) end = round(Math.min(length, start + 0.2));
  return { from: start, to: end };
}

/** Drag the start. A short move trims. Dragging past the end slides the whole part. */
export function moveIn(duration: number, from: number, to: number, next: number) {
  const length = Number.isFinite(duration) && duration > 0 ? duration : MAX_CLIP_SECS;
  const span = Math.min(MAX_CLIP_SECS, Math.max(0.2, to - from));
  let start = Math.min(Math.max(0, next), Math.max(0, length - 0.2));
  let end = to;
  if (start > end - 0.2) end = Math.min(length, start + span);
  if (end - start > MAX_CLIP_SECS) end = start + MAX_CLIP_SECS;
  if (end > length) {
    end = length;
    start = Math.max(0, end - span);
  }
  return fitWindow(length, start, end);
}

/** Drag the end. A short move trims. Dragging on slides the start so the part stays under 8.7 seconds. */
export function moveOut(duration: number, from: number, to: number, next: number) {
  const length = Number.isFinite(duration) && duration > 0 ? duration : MAX_CLIP_SECS;
  const span = Math.min(MAX_CLIP_SECS, Math.max(0.2, to - from));
  let end = Math.min(Math.max(0.2, next), length);
  let start = from;
  if (end < start + 0.2) start = Math.max(0, end - 0.2);
  if (end - start > MAX_CLIP_SECS) start = Math.max(0, end - MAX_CLIP_SECS);
  if (start < 0) {
    start = 0;
    end = Math.min(length, span);
  }
  return fitWindow(length, start, end);
}

function wait(video: HTMLVideoElement, event: "loadedmetadata" | "loadeddata" | "seeked"): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      if (event === "seeked") resolve();
      else reject(new Error("Couldn’t open that video."));
    }, 8000);
    const ok = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error("Couldn’t open that video."));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener("error", fail);
    };
    video.addEventListener(event, ok, { once: true });
    video.addEventListener("error", fail, { once: true });
  });
}

export function measureVideo(blob: Blob): Promise<number> {
  const video = document.createElement("video");
  video.preload = "metadata";
  video.playsInline = true;
  const url = URL.createObjectURL(blob);
  video.src = url;
  const ready = video.readyState >= 1 ? Promise.resolve() : wait(video, "loadedmetadata");
  return ready
    .then(() => {
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error("Couldn’t read how long that video is.");
      }
      return duration;
    })
    .finally(() => {
      video.src = "";
      URL.revokeObjectURL(url);
    });
}

/** Still moments from a chosen part, in order, so a new clip can follow the action. */
export async function stillsFromVideo(
  blob: Blob,
  start: number,
  end: number,
  count = 3,
): Promise<Blob[]> {
  const length = await measureVideo(blob);
  const from = Math.min(Math.max(0, start), Math.max(0, length - 0.05));
  const to = Math.min(Math.max(from + 0.05, end), Math.max(from + 0.05, length - 0.02));
  const times =
    count <= 1
      ? [(from + to) / 2]
      : Array.from({ length: count }, (_, index) => from + ((to - from) * index) / (count - 1));
  return framesAt(blob, times);
}

/** One still at each time, in the same order. A frame is kept only after it has actually painted. */
export async function framesAt(blob: Blob, times: number[]): Promise<Blob[]> {
  if (!times.length) return [];
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.style.cssText = "position:fixed;left:0;top:0;width:8px;height:8px;opacity:0;pointer-events:none";
  const url = URL.createObjectURL(blob);
  video.src = url;
  document.body.appendChild(video);
  try {
    if (video.readyState < 1) await wait(video, "loadedmetadata");
    if (video.readyState < 2) {
      await Promise.race([
        wait(video, "loadeddata").catch(() => undefined),
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    }
    const length = Number.isFinite(video.duration) ? video.duration : times[times.length - 1];
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Couldn’t read that video.");
    const scale = Math.min(1, 960 / Math.max(video.videoWidth || 1, video.videoHeight || 1));
    canvas.width = Math.max(2, Math.round((video.videoWidth || 720) * scale));
    canvas.height = Math.max(2, Math.round((video.videoHeight || 1280) * scale));
    await paintFrame(video, Math.min(0.1, Math.max(0, length / 2)));
    const frames: Blob[] = [];
    for (const time of times) {
      const at = Math.min(Math.max(0, time), Math.max(0, length - 0.05));
      const shifts = [0, 0.12, 0.28, -0.12, 0.45];
      let blob: Blob | null = null;
      for (const shift of shifts) {
        const next = Math.min(Math.max(0, at + shift), Math.max(0, length - 0.04));
        await paintFrame(video, next);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (!hasPicture(ctx, canvas.width, canvas.height)) continue;
        blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (result) => (result ? resolve(result) : reject(new Error("Couldn’t read that video."))),
            "image/jpeg",
            0.82,
          );
        });
        break;
      }
      if (!blob) throw new Error("Couldn’t see a picture in that part of the video. Try another moment.");
      frames.push(blob);
    }
    return frames;
  } finally {
    video.pause();
    video.src = "";
    video.remove();
    URL.revokeObjectURL(url);
  }
}

/** Seek, then wait until a decoded frame is actually on the element. */
async function paintFrame(video: HTMLVideoElement, time: number) {
  video.pause();
  if (Math.abs(video.currentTime - time) > 0.03 || video.readyState < 2) {
    video.currentTime = time;
    await wait(video, "seeked");
  }
  await new Promise((resolve) => window.setTimeout(resolve, 200));
  try {
    await video.play();
    await new Promise<void>((resolve) => {
      const finish = () => resolve();
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => finish());
      else requestAnimationFrame(() => requestAnimationFrame(finish));
      window.setTimeout(finish, 500);
    });
  } catch {
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
  video.pause();
}

/** A blank or letterbox-only grab is not a picture of the scene. */
function hasPicture(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const data = ctx.getImageData(0, 0, width, height).data;
  const step = Math.max(16, Math.floor(data.length / 1600 / 4) * 4);
  let total = 0;
  let count = 0;
  let bright = 0;
  for (let index = 0; index < data.length; index += step) {
    const light = data[index] + data[index + 1] + data[index + 2];
    total += light;
    if (light > 40) bright += 1;
    count += 1;
  }
  return count > 0 && total / count > 18 && bright / count > 0.04;
}

/** The spoken part of a chosen stretch, as a small wav. Empty when the video has no readable audio. */
export async function speechWav(blob: Blob, from: number, to: number): Promise<Blob | null> {
  let context: AudioContext | null = null;
  try {
    context = new AudioContext();
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const start = Math.max(0, Math.floor(from * decoded.sampleRate));
    const end = Math.min(decoded.length, Math.ceil(to * decoded.sampleRate));
    const length = end - start;
    if (length < decoded.sampleRate * 0.2) return null;
    const mixed = new Float32Array(length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      const data = decoded.getChannelData(channel);
      for (let index = 0; index < length; index += 1) {
        mixed[index] += data[start + index] / decoded.numberOfChannels;
      }
    }
    const rate = 16000;
    const outLength = Math.max(1, Math.ceil((length * rate) / decoded.sampleRate));
    const samples = new Float32Array(outLength);
    for (let index = 0; index < outLength; index += 1) {
      const pos = (index * decoded.sampleRate) / rate;
      const left = Math.floor(pos);
      const right = Math.min(mixed.length - 1, left + 1);
      const slip = pos - left;
      samples[index] = mixed[left] * (1 - slip) + mixed[right] * slip;
    }
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(bytes);
    const mark = (offset: number, text: string) => {
      for (let index = 0; index < text.length; index += 1) {
        view.setUint8(offset + index, text.charCodeAt(index));
      }
    };
    mark(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    mark(8, "WAVE");
    mark(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    mark(36, "data");
    view.setUint32(40, samples.length * 2, true);
    let offset = 44;
    for (const sample of samples) {
      const held = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, held < 0 ? held * 0x8000 : held * 0x7fff, true);
      offset += 2;
    }
    return new Blob([bytes], { type: "audio/wav" });
  } catch {
    return null;
  } finally {
    void context?.close();
  }
}
