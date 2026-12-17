import type { CV } from './cvTypes';
import { cardScore, isCardLike, maxCornerShift, quadArea, orderCorners, toPortrait, type CardLikeOptions, type Quad } from './quad';
import { quadCandidatesFromSegments } from './segments';
import type { Point } from '../geometry';

/** ImageData-shaped pixels (RGBA), usable in workers and Node. */
export interface RawImage {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export const WARP_W = 500;
export const WARP_H = 700;

/**
 * Find the most likely card outline in an RGBA image.
 * Pipeline: gray → blur → Canny (Otsu-derived thresholds) → dilate → contours → quad, by
 * (1) a clean 4-point polygon, (2) the min-area rectangle of a nearly rectangular outline,
 * or (3) the card's long straight sides when fingers/glare break the outline
 * (see quadFromSegments), plus (4) straight lines found anywhere in the frame, for when
 * the card's edges merge with a holder or shelf into one outline → card-shape filter.
 * The largest card-like outline is the likeliest card; the others (and the line quads,
 * closest to card proportions first) are alternatives the matcher checks at capture.
 * Returns the largest card-like quad, ordered TL, TR, BR, BL, or null.
 */
export function detectCardQuad(cv: CV, img: RawImage, opts: CardLikeOptions = {}): Quad | null {
  return detectCardCandidates(cv, img, opts, 1)[0] ?? null;
}

/**
 * The likeliest card outline first, then up to `max - 1` distinct alternatives. Outline
 * heuristics can't always tell a card from a card-shaped holder or opening around it, so
 * at capture time each alternative is matched and the best match wins.
 */
export function detectCardCandidates(cv: CV, img: RawImage, opts: CardLikeOptions = {}, max = 4): Quad[] {
  const src = cv.matFromImageData(img);
  try {
    // Standard luma first (best under normal light); if that finds nothing, each pixel's
    // brightest channel, which keeps a card visible under strongly coloured light.
    let found = findQuads(cv, src, 'luma', img.width, img.height, opts, max);
    if (found.length === 0) found = findQuads(cv, src, 'max', img.width, img.height, opts, max);
    return found;
  } finally {
    src.delete();
  }
}

/**
 * Every card-like outline in an image (a binder page: several cards, each a small part of
 * the photo), not just the likeliest one: closed outlines, outlines rebuilt from straight
 * pieces, and border rings, in both greyscales. Overlapping duplicates are left in (the
 * caller sorts cards from frames; see binder/grid.ts cleanCards). No whole-frame line
 * search: a page's pocket seams make many card-shaped line boxes.
 */
export function detectAllCards(cv: CV, img: RawImage, opts: CardLikeOptions = {}): Quad[] {
  const src = cv.matFromImageData(img);
  try {
    // The border-ring filter must be wider than a card's widest dark band (~11% of its
    // width) but, on a dark page, narrower than the page between cards: try a few sizes.
    const all = { all: true, ringKernels: [0.08, 0.04, 0.022] };
    return [
      ...findQuads(cv, src, 'luma', img.width, img.height, opts, Infinity, all),
      ...findQuads(cv, src, 'max', img.width, img.height, opts, Infinity, all),
    ];
  } finally {
    src.delete();
  }
}

interface FindMode {
  /** Return every candidate (no line search, no alternatives ranking). */
  all?: boolean;
  /** Border-ring filter sizes, as fractions of the image's shorter side. */
  ringKernels?: number[];
}

function findQuads(cv: CV, src: CV, grayMode: 'luma' | 'max', width: number, height: number, opts: CardLikeOptions, max: number, mode: FindMode = {}): Quad[] {
  const img = { width, height };
  const gray = new cv.Mat();
  const blur = new cv.Mat();
  const tmp = new cv.Mat();
  const edges = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const approx = new cv.Mat();
  const fine = new cv.Mat();
  const rawEdges = new cv.Mat();
  const houghLines = new cv.Mat();
  try {
    if (grayMode === 'luma') cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    else maxChannelGray(cv, src, gray);
    cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
    const otsu: number = cv.threshold(blur, tmp, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    const high = Math.max(40, otsu);
    // Low hysteresis threshold: weak edges (black border on a dark desk) can still join strong ones.
    cv.Canny(blur, edges, high * 0.35, high);
    edges.copyTo(rawEdges);
    cv.dilate(edges, edges, kernel);
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const minArea = (opts.minAreaFrac ?? 0.04) * img.width * img.height;
    // tier: 2 = traced from the card's black border ring, 1 = a clean closed edge outline,
    // 0 = rebuilt from straight pieces of a broken outline.
    const cands: { q: Quad; score: number; tier: number }[] = [];
    const alts: Quad[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      try {
        const area = cv.contourArea(c);
        if (area < minArea) continue;
        const peri = cv.arcLength(c, true);
        cv.approxPolyDP(c, approx, 0.02 * peri, true);
        let pts: { x: number; y: number }[] | null = null;
        const nApprox = (approx.data32S as Int32Array).length / 2; // point count, whatever the Mat's shape
        if (nApprox === 4 && cv.isContourConvex(approx)) {
          const d = approx.data32S;
          pts = [0, 1, 2, 3].map((k) => ({ x: d[2 * k], y: d[2 * k + 1] }));
        } else if (nApprox >= 4 && nApprox <= 8) {
          // Rounded corners or a nicked edge: fall back to the min-area rectangle,
          // but only if the contour fills it (otherwise it's not a rectangle at all).
          const rr = cv.minAreaRect(c);
          if (area / (rr.size.width * rr.size.height) > 0.9) pts = cv.RotatedRect.points(rr);
        }
        let q = pts && orderCorners(pts);
        let tier = 1;
        if (!q || !isCardLike(q, img.width, img.height, opts)) {
          tier = 0;
          // Occluded outline: rebuild the quad from the card's long straight sides.
          cv.approxPolyDP(c, fine, 0.006 * peri, true);
          const d = fine.data32S;
          const poly = Array.from({ length: d.length / 2 }, (_, k) => ({ x: d[2 * k], y: d[2 * k + 1] }));
          const rebuilt = quadCandidatesFromSegments(
            poly.map((a, k) => [a, poly[(k + 1) % poly.length]] as [Point, Point]),
            { accept: (cand) => isCardLike(cand, img.width, img.height, opts) },
          );
          if (rebuilt.length === 0) continue;
          q = rebuilt[0].q;
          // The smaller rebuilds are alternatives: when the card's outline merges with
          // something touching it (a holder's shelf), the largest rebuild is the wrong one.
          for (const r of rebuilt.slice(1, 6)) alts.push(r.q);
        }
        cands.push({ q, score: quadArea(q), tier });
      } finally {
        c.delete();
      }
    }

    // The likeliest card: the largest card-like outline (fingers and the card's inner
    // frame make smaller ones). Alternatives follow: other outlines, then line quads
    // closest to card proportions.
    for (const k of mode.ringKernels ?? [opts.within ? 0.11 : 0.08])
      for (const q of borderRingQuads(cv, blur, img.width, img.height, minArea, opts, k)) cands.push({ q, score: quadArea(q), tier: 2 });

    if (mode.all) return [...cands.map((c) => c.q), ...alts];
    if (cands.length === 0) return [];
    // The black border ring is the most specific evidence of a card; then a clean closed
    // outline; stitched outlines last (stitching can join edges of different objects,
    // such as a holder's walls, into a bigger fake card). Largest first within a tier.
    cands.sort((a, b) => b.tier - a.tier || b.score - a.score);
    if (max === 1) return [cands[0].q]; // live tracking: skip the costlier line search
    // (4) Straight lines across the whole frame: finds a card whose outline is merged
    // with its surroundings (a holder, a shelf, a sleeve box) into one contour.
    const minDim = Math.min(img.width, img.height);
    cv.HoughLinesP(rawEdges, houghLines, 1, Math.PI / 180, 30, 0.06 * minDim, 0.02 * minDim);
    // OpenCV.js 5 returns the lines as a single row, so count from the data, not .rows.
    const L = houghLines.data32S as Int32Array;
    const segs = Array.from({ length: L.length / 4 }, (_, k) => [
      { x: L[4 * k], y: L[4 * k + 1] },
      { x: L[4 * k + 2], y: L[4 * k + 3] },
    ] as [{ x: number; y: number }, { x: number; y: number }]);
    const lineCands = quadCandidatesFromSegments(segs, {
      mergeOffset: 0.01,
      maxLines: 24,
      accept: (cand) => isCardLike(cand, img.width, img.height, opts),
      score: cardScore,
    });
    // Order the alternatives by how much each looks like a black-bordered card: darker
    // just inside every edge than just outside, and close to card proportions.
    const lum = blur.data as Uint8Array;
    const looks = (q: Quad) => cardScore(q) * (0.05 + borderDarkness(lum, img.width, img.height, q));
    const others = [...cands.slice(1), ...alts.map((q) => ({ q })), ...lineCands]
      .map((c) => ({ q: c.q, s: looks(c.q) }))
      .sort((a, b) => b.s - a.s);
    const out: Quad[] = [];
    const minShift = 0.02 * Math.hypot(img.width, img.height);
    for (const c of [cands[0], ...others]) {
      if (out.length >= max) break;
      if (out.every((q) => maxCornerShift(q, c.q) > minShift)) out.push(c.q);
    }
    return out;
  } finally {
    for (const m of [gray, blur, tmp, edges, kernel, contours, hierarchy, approx, fine, rawEdges, houghLines]) m.delete();
  }
}

/**
 * Card outlines traced from the printed black border. A black-hat filter (closing minus
 * the image) keeps only dark structures narrower than its kernel: the ~4%-wide border
 * band stands out, while light hardware and wide dark areas (a shadowed pocket, a dark
 * desk) drop out. The outer boundary of the border ring is the card's edge.
 */
function borderRingQuads(cv: CV, gray: CV, w: number, h: number, minArea: number, opts: CardLikeOptions, kernelFrac: number): Quad[] {
  // Full resolution on purpose: at half size a small card's ~3 px border vanishes.
  // The filter only keeps dark bands narrower than its kernel, and the widest band is the
  // card's bottom strip (the set line), ~11% of the card's width. With a detection area the
  // image is cropped to the area, so the card can fill most of it: size the kernel for that.
  const k = Math.max(7, Math.round(kernelFrac * Math.min(w, h)) | 1);
  const mask = grayHatMask(cv, gray, k);
  try {
    return ringsFromMask(cv, mask, w, h, minArea, opts);
  } finally {
    mask.delete();
  }
}

/** Thin dark structures in a greyscale image: black-hat, Otsu with a floor. */
function grayHatMask(cv: CV, gray: CV, k: number): CV {
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k));
  const hat = new cv.Mat();
  const mask = new cv.Mat();
  try {
    cv.morphologyEx(gray, hat, cv.MORPH_BLACKHAT, kernel);
    // Otsu splits "thin and dark" from the rest; the floor stops a flat scene's noise from
    // becoming a mask.
    const otsu: number = cv.threshold(hat, mask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    cv.threshold(hat, mask, Math.max(18, otsu), 255, cv.THRESH_BINARY);
    return mask;
  } catch (e) {
    mask.delete();
    throw e;
  } finally {
    kernel.delete();
    hat.delete();
  }
}

/** Card outlines traced from a border mask: each blob's convex hull, if card-shaped and ring-like. */
function ringsFromMask(cv: CV, mask: CV, w: number, h: number, minArea: number, opts: CardLikeOptions): Quad[] {
  const small = cv.Mat.ones(3, 3, cv.CV_8U);
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const approx = new cv.Mat();
  const hull = new cv.Mat();
  const fine = new cv.Mat();
  const out: Quad[] = [];
  try {
    // Cut hairline seams (gaps between hardware parts) that may touch the ring.
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, small);
    cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      try {
        // The ring may have small gaps (glare, a nick), so its outline can wander inside;
        // its convex hull is the card's outer edge regardless.
        cv.convexHull(c, hull, false, true);
        const area = cv.contourArea(hull);
        if (area < minArea) continue;
        cv.approxPolyDP(hull, approx, 0.02 * cv.arcLength(hull, true), true);
        const d = approx.data32S as Int32Array;
        let pts: { x: number; y: number }[] | null = null;
        if (d.length === 8) pts = [0, 1, 2, 3].map((j) => ({ x: d[2 * j], y: d[2 * j + 1] }));
        else if (d.length > 8 && d.length <= 16) {
          // Rounded corners: the min-area rectangle, if the hull fills it.
          const rr = cv.minAreaRect(hull);
          if (area / (rr.size.width * rr.size.height) > 0.93) pts = cv.RotatedRect.points(rr);
        }
        // The border must actually run along every side (a finger over the edge bulges
        // the hull outwards, off the ring).
        const isRing = (q: Quad) => isCardLike(q, w, h, opts) && ringSupport(mask.data as Uint8Array, w, h, q) >= 0.7;
        const q = pts && orderCorners(pts);
        if (q && isRing(q)) {
          out.push(q);
          continue;
        }
        // The ring merged with something dark and thin touching it (the shadowed gap
        // between the card and a holder's wall), so its hull isn't the card. The card's
        // edges are still the ring's long straight sides: rebuild the quad from those.
        cv.approxPolyDP(c, fine, 0.006 * cv.arcLength(c, true), true);
        const f = fine.data32S as Int32Array;
        const poly = Array.from({ length: f.length / 2 }, (_, j) => ({ x: f[2 * j], y: f[2 * j + 1] }));
        const rebuilt = quadCandidatesFromSegments(
          poly.map((p0, j) => [p0, poly[(j + 1) % poly.length]] as [Point, Point]),
          { accept: isRing, score: cardScore },
        );
        if (rebuilt.length > 0) out.push(rebuilt[0].q);
      } finally {
        c.delete();
      }
    }
  } finally {
    for (const m of [small, contours, hierarchy, approx, hull, fine]) m.delete();
  }
  return out;
}

/**
 * Weakest side's fraction of sample points with border-mask pixels just inside the edge
 * (within the border band, a few pixels of slack).
 */
function ringSupport(mask: Uint8Array, w: number, h: number, q: Quad): number {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const band = Math.max(2, 0.045 * Math.sqrt(quadArea(q))); // ~ border width
  const on = (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    return xi >= 0 && yi >= 0 && xi < w && yi < h && mask[yi * w + xi] > 0;
  };
  let worst = 1;
  for (let e = 0; e < 4; e++) {
    const a = q[e];
    const b = q[(e + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    if (nx * (cx - (a.x + b.x) / 2) + ny * (cy - (a.y + b.y) / 2) < 0) {
      nx = -nx;
      ny = -ny;
    }
    let hit = 0;
    let n = 0;
    for (let t = 0.1; t <= 0.9; t += 0.025) {
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      n++;
      for (let d = -1; d <= band; d += 1) {
        if (on(px + nx * d, py + ny * d)) {
          hit++;
          break;
        }
      }
    }
    worst = Math.min(worst, hit / n);
  }
  return worst;
}

/**
 * 0..1: how much darker it is just inside the quad's weakest edge than just outside, the
 * way a card's printed black border looks against a lighter surface. (On a dark surface
 * every candidate scores ~0 and the order falls back to proportions and size.)
 */
export function borderDarkness(lum: Uint8Array, w: number, h: number, q: Quad): number {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const off = Math.max(2, 0.022 * Math.sqrt(quadArea(q))); // the border is ~4% of the card width
  const at = (x: number, y: number) =>
    lum[Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))];
  let worst = Infinity;
  for (let e = 0; e < 4; e++) {
    const a = q[e];
    const b = q[(e + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    if (nx * (cx - (a.x + b.x) / 2) + ny * (cy - (a.y + b.y) / 2) < 0) {
      nx = -nx; // point the normal inwards
      ny = -ny;
    }
    let diff = 0;
    let n = 0;
    for (let t = 0.15; t <= 0.85; t += 0.05) {
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      diff += at(px - nx * off, py - ny * off) - at(px + nx * off, py + ny * off);
      n++;
    }
    worst = Math.min(worst, diff / n);
  }
  return Math.max(0, Math.min(1, worst / 40));
}

/**
 * Fallback greyscale that survives coloured lighting: each pixel's brightest channel, so a card
 * under blue or red light keeps its contrast (standard luma counts blue at only 11%,
 * turning a blue-lit card nearly black). Not contrast-stretched: that turns sensor
 * noise on an empty desk into false edges.
 */
function maxChannelGray(cv: CV, rgba: CV, out: CV) {
  const ch = new cv.MatVector();
  // Every MatVector.get() is a new handle that holds the channel's data until deleted:
  // take each once and delete exactly those (an inline get() leaks a full frame channel).
  const parts: CV[] = [];
  try {
    cv.split(rgba, ch);
    for (let i = 0; i < 3; i++) parts.push(ch.get(i));
    cv.max(parts[0], parts[1], out);
    cv.max(out, parts[2], out);
  } finally {
    for (const m of parts) m.delete();
    ch.delete();
  }
}

/** Perspective-warp the quad region to a flat, portrait card image. */
export function warpCard(cv: CV, img: RawImage, quad: Quad, outW = WARP_W, outH = WARP_H): RawImage {
  const q = toPortrait(quad);
  if (!q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) || quadArea(q) < MIN_WARP_AREA)
    throw new Error('the card outline is too small or out of shape to read');
  // Freed even if OpenCV throws: a leak here is a full camera frame each time.
  const mats: CV[] = [];
  const keep = <T extends CV>(m: T) => (mats.push(m), m);
  try {
    const src = keep(cv.matFromImageData(img));
    const dst = keep(new cv.Mat());
    const from = keep(cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y])));
    const to = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH]));
    const M = keep(cv.getPerspectiveTransform(from, to));
    cv.warpPerspective(src, dst, M, new cv.Size(outW, outH), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    return { data: new Uint8ClampedArray(dst.data), width: outW, height: outH };
  } finally {
    for (const m of mats) m.delete();
  }
}

/** Smallest card outline worth reading (px²): below this it's a sliver or collapsed corners. */
const MIN_WARP_AREA = 400;

/**
 * OpenCV.js throws C++ exceptions as bare numbers (a pointer); turn one into its message.
 */
export function cvErrorMessage(cv: CV | null, err: unknown): string {
  if (typeof err === 'number' && cv && typeof cv.exceptionFromPtr === 'function') {
    try {
      const e = cv.exceptionFromPtr(err);
      const msg = String(e?.msg ?? '').trim();
      // "OpenCV(4.x) /long/path/alloc.cpp:73: error: (-4:Insufficient memory) Failed to allocate…":
      // keep the readable part, not the build path.
      const m = msg.match(/error: \(-?\d+:([^)]*)\)\s*([\s\S]*)/);
      if (m) return `OpenCV: ${m[2].trim() || m[1]}${m[2].trim() ? ` (${m[1]})` : ''}`;
      if (msg) return `OpenCV: ${msg}`;
    } catch {
      /* not an OpenCV exception after all */
    }
  }
  return err instanceof Error ? err.message : typeof err === 'number' ? `OpenCV error ${err}` : String(err);
}
