import type { CV } from './cvTypes';
import { detectAllCards, detectCardCandidates, type RawImage } from './pipeline';
import { cardScore, insideQuad, maxCornerShift, type Quad } from './quad';
import type { Point } from '../geometry';
import { findCardByBorder } from './borderSearch';

/**
 * Click-to-scan: find the outlines of the card under a point in a camera frame.
 *
 * A table view holds several cards, each a small part of the frame, so instead of looking
 * for "the" card, we look in windows centred on the click (small first, where the clicked
 * card is a large share of the pixels, then larger, then the whole frame) and keep every
 * card-shaped outline that contains the point. Several outlines can contain it (the card,
 * its inner frame, a sleeve or playmat zone around it); the caller matches each and keeps
 * the best match, as ga-scanner does at capture.
 */

/** Read a rectangle of the frame (frame pixels), scaled by `s`. */
export type RegionReader = (x: number, y: number, w: number, h: number, s: number) => RawImage;

export interface LocateOptions {
  /** Window sides to try, as fractions of the frame's shorter side (then the whole frame). */
  windows?: number[];
  /** Longest side a window is scaled down to for detection. */
  maxSide?: number;
  /** Most outlines returned. */
  max?: number;
}

const DEFAULTS: Required<LocateOptions> = { windows: [0.45, 0.8], maxSide: 640, max: 6 };

/** Outlines (in frame pixels) containing `point`, likeliest card first. */
export function locateCardQuads(cv: CV, read: RegionReader, frameW: number, frameH: number, point: Point, opts: LocateOptions = {}): Quad[] {
  const { windows, maxSide, max } = { ...DEFAULTS, ...opts };
  const short = Math.min(frameW, frameH);
  const found: Quad[] = [];

  const search = (x: number, y: number, w: number, h: number, minAreaFrac: number) => {
    const s = Math.min(1, maxSide / Math.max(w, h));
    const img = read(x, y, w, h, s);
    const local = { x: (point.x - x) * s, y: (point.y - y) * s };
    const at: Quad = [local, local, local, local];
    const opts = { minAreaFrac };
    const quads = [...detectCardCandidates(cv, img, opts, 8), ...detectAllCards(cv, img, opts)];
    for (const q of quads) {
      if (!insideQuad(at, q)) continue;
      found.push(q.map((p) => ({ x: p.x / s + x, y: p.y / s + y })) as Quad);
    }
  };

  for (const frac of windows) {
    const side = Math.min(short, Math.round(short * frac));
    const x = clamp(Math.round(point.x - side / 2), 0, frameW - side);
    const y = clamp(Math.round(point.y - side / 2), 0, frameH - side);
    // A card filling under ~2% of the window is too small to be the card that was clicked
    // in that window (the next, larger window will see it relatively larger, not smaller).
    search(x, y, side, side, 0.02);
  }
  if (found.length === 0) search(0, 0, frameW, frameH, 0.004);

  // Likeliest card first (card-proportioned and big), without near-duplicates.
  found.sort((a, b) => cardScore(b) - cardScore(a));
  const minShift = 0.01 * Math.hypot(frameW, frameH);
  const out: Quad[] = [];
  for (const q of found) {
    if (out.every((o) => maxCornerShift(o, q) > minShift)) out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A RegionReader over an in-memory image (nearest-neighbour; tests and Node). */
export function rawRegionReader(img: RawImage): RegionReader {
  return (x, y, w, h, s) => {
    const dw = Math.max(1, Math.round(w * s));
    const dh = Math.max(1, Math.round(h * s));
    const out = new Uint8ClampedArray(dw * dh * 4);
    for (let j = 0; j < dh; j++) {
      const sy = Math.min(img.height - 1, Math.floor(y + (j + 0.5) / s));
      for (let i = 0; i < dw; i++) {
        const sx = Math.min(img.width - 1, Math.floor(x + (i + 0.5) / s));
        const si = (sy * img.width + sx) * 4;
        const di = (j * dw + i) * 4;
        out[di] = img.data[si];
        out[di + 1] = img.data[si + 1];
        out[di + 2] = img.data[si + 2];
        out[di + 3] = 255;
      }
    }
    return { data: out, width: dw, height: dh };
  };
}

/**
 * The experimental border search (borderSearch.ts) over a frame: a window around the click
 * first (cards look biggest there), then the whole frame (a card too big for the window).
 * Outlines in frame pixels, best first.
 */
export function locateCardQuadsByBorder(read: RegionReader, frameW: number, frameH: number, point: Point, max = 4): Quad[] {
  const short = Math.min(frameW, frameH);
  const tries: { side: number | null; maxSide: number }[] = [
    { side: Math.round(short * 0.8), maxSide: 720 },
    { side: null, maxSide: 960 },
  ];
  for (const t of tries) {
    const w = t.side ?? frameW;
    const h = t.side ?? frameH;
    const x = t.side ? clamp(Math.round(point.x - w / 2), 0, frameW - w) : 0;
    const y = t.side ? clamp(Math.round(point.y - h / 2), 0, frameH - h) : 0;
    const s = Math.min(1, t.maxSide / Math.max(w, h));
    const img = read(x, y, w, h, s);
    const quads = findCardByBorder(img, { x: (point.x - x) * s, y: (point.y - y) * s }, { max });
    if (quads.length) return quads.map((q) => q.map((p) => ({ x: p.x / s + x, y: p.y / s + y })) as Quad);
  }
  return [];
}
