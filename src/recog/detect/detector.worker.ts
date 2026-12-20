/// <reference lib="webworker" />
import { loadCv } from './loadCv';
import { cvErrorMessage, warpCard, type RawImage } from './pipeline';
import { locateCardQuads, locateCardQuadsByBorder } from './locate';
import type { Quad } from './quad';
import type { DetectMethod, FromWorker, ToWorker } from './protocol';

const post = (msg: FromWorker, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

const t0 = performance.now();
let cvLoaded: Awaited<ReturnType<typeof loadCv>> | null = null;
const cvReady = loadCv().then(
  (cv) => {
    cvLoaded = cv;
    post({ type: 'ready', ms: Math.round(performance.now() - t0) });
    return cv;
  },
  (err) => {
    post({ type: 'error', message: `OpenCV failed to load: ${err}` });
    throw err;
  },
);

let canvas: OffscreenCanvas | null = null;

/** A rectangle of the frame, scaled by `s`. */
function region(frame: ImageBitmap, x: number, y: number, w: number, h: number, s: number): RawImage {
  const dw = Math.max(1, Math.round(w * s));
  const dh = Math.max(1, Math.round(h * s));
  if (!canvas) canvas = new OffscreenCanvas(dw, dh);
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, x, y, w, h, 0, 0, dw, dh);
  return ctx.getImageData(0, 0, dw, dh);
}

/** Full-resolution pixels of just the part of the frame the quads cover, and the quads moved into it. */
function cropTo(frame: ImageBitmap, quads: Quad[]): { img: RawImage; quads: Quad[] } {
  const pts = quads.flat();
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.x))) - 2);
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y))) - 2);
  const x1 = Math.min(frame.width, Math.ceil(Math.max(...pts.map((p) => p.x))) + 2);
  const y1 = Math.min(frame.height, Math.ceil(Math.max(...pts.map((p) => p.y))) + 2);
  return {
    img: region(frame, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0), 1),
    quads: quads.map((q) => q.map((p) => ({ x: p.x - x0, y: p.y - y0 })) as Quad),
  };
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  try {
    const cv = await cvReady;
    if (msg.type === 'locate') {
      const start = performance.now();
      const { frame } = msg;
      const read = (x: number, y: number, w: number, h: number, s: number) => region(frame, x, y, w, h, s);
      let method: DetectMethod = msg.method;
      let quads = method === 'border' ? locateCardQuadsByBorder(read, frame.width, frame.height, msg.point) : [];
      if (!quads.length) {
        method = 'classic';
        quads = locateCardQuads(cv, read, frame.width, frame.height, msg.point);
      }
      let images: RawImage[] = [];
      if (quads.length) {
        const crop = cropTo(frame, quads);
        images = crop.quads.map((q) => warpCard(cv, crop.img, q));
      }
      frame.close();
      post({ type: 'locate', id: msg.id, quads, images, ms: performance.now() - start, method }, images.map((i) => i.data.buffer));
    }
  } catch (err) {
    msg.frame.close();
    post({ type: 'error', id: msg.id, message: cvErrorMessage(cvLoaded, err) });
  }
};
