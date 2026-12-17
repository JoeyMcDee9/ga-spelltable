/** Physical card size: 63 x 88 mm (portrait). */
export const CARD_ASPECT = 63 / 88;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Largest portrait card-shaped rect centered in the view, leaving `margin`
 * (a fraction of each dimension) free on every side. `bottomInset` px at the
 * bottom are reserved for controls; the guide centers in the space above.
 */
export function fitCardGuide(viewW: number, viewH: number, margin = 0.08, bottomInset = 0): Rect & { radius: number } {
  viewH -= bottomInset;
  if (viewW <= 0 || viewH <= 0) return { x: 0, y: 0, width: 0, height: 0, radius: 0 };
  const availW = viewW * (1 - 2 * margin);
  const availH = viewH * (1 - 2 * margin);
  let width = availW;
  let height = width / CARD_ASPECT;
  if (height > availH) {
    height = availH;
    width = height * CARD_ASPECT;
  }
  return {
    x: (viewW - width) / 2,
    y: (viewH - height) / 2,
    width,
    height,
    // GA cards have ~3 mm corner radius on a 63 mm width.
    radius: width * (3 / 63),
  };
}

/**
 * Transform for a video rendered with `object-fit: cover` into a view box,
 * optionally mirrored horizontally (CSS `scaleX(-1)` on the video element).
 * Video coordinates are always the unmirrored camera frame, which is what
 * detection and matching work on.
 */
export interface CoverTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  viewW: number;
  mirrored: boolean;
}

export function coverTransform(
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  mirrored = false,
): CoverTransform {
  if (videoW <= 0 || videoH <= 0) return { scale: 1, offsetX: 0, offsetY: 0, viewW, mirrored };
  const scale = Math.max(viewW / videoW, viewH / videoH);
  return {
    scale,
    offsetX: (viewW - videoW * scale) / 2,
    offsetY: (viewH - videoH * scale) / 2,
    viewW,
    mirrored,
  };
}

export function videoToScreen(p: Point, t: CoverTransform): Point {
  const x = p.x * t.scale + t.offsetX;
  return { x: t.mirrored ? t.viewW - x : x, y: p.y * t.scale + t.offsetY };
}

export function screenToVideo(p: Point, t: CoverTransform): Point {
  const x = t.mirrored ? t.viewW - p.x : p.x;
  return { x: (x - t.offsetX) / t.scale, y: (p.y - t.offsetY) / t.scale };
}

/** Map a screen-space rect (e.g. the guide) into video pixel space. */
export function screenRectToVideo(r: Rect, t: CoverTransform): Rect {
  const a = screenToVideo({ x: r.x, y: r.y }, t);
  const b = screenToVideo({ x: r.x + r.width, y: r.y + r.height }, t);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/**
 * Same as coverTransform for a video rendered with `object-fit: contain` (the whole frame
 * visible, letterboxed): a table view shouldn't crop cards at the edges.
 */
export function containTransform(videoW: number, videoH: number, viewW: number, viewH: number, mirrored = false): CoverTransform {
  if (videoW <= 0 || videoH <= 0) return { scale: 1, offsetX: 0, offsetY: 0, viewW, mirrored };
  const scale = Math.min(viewW / videoW, viewH / videoH);
  return { scale, offsetX: (viewW - videoW * scale) / 2, offsetY: (viewH - videoH * scale) / 2, viewW, mirrored };
}
