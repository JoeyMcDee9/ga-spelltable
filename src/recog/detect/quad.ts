import { CARD_ASPECT, type Point } from '../geometry';

/** Corners in order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

/**
 * Order four points clockwise starting at the top-left. Sorting by angle around
 * the centroid works for any rotation (sum/diff tricks break near 45°).
 */
export function orderCorners(pts: Point[]): Quad {
  if (pts.length !== 4) throw new Error(`expected 4 points, got ${pts.length}`);
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  // Screen coords (y down): increasing atan2 goes clockwise.
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) {
    if (sorted[i].x + sorted[i].y < sorted[start].x + sorted[start].y) start = i;
  }
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]) as Quad;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** [top, right, bottom, left] edge lengths. */
export function edgeLengths(q: Quad): [number, number, number, number] {
  return [dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0])];
}

/** Mean width / mean height. */
export function quadAspect(q: Quad): number {
  const [t, r, b, l] = edgeLengths(q);
  return (t + b) / (l + r);
}

/** Shoelace area (absolute). */
export function quadArea(q: Quad): number {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i];
    const n = q[(i + 1) % 4];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

export function isConvex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * Re-order a landscape quad (card held sideways) so the warp comes out portrait.
 * Which way it was rotated (90° or 270°) can't be told from the outline;
 * matching tries both.
 */
export function toPortrait(q: Quad): Quad {
  return quadAspect(q) > 1 ? [q[3], q[0], q[1], q[2]] : q;
}

export interface CardLikeOptions {
  /** Minimum quad area as a fraction of the frame. */
  minAreaFrac?: number;
  /** Allowed relative deviation from the card aspect (perspective skews it). */
  aspectTolerance?: number;
  /**
   * Detection area: only quads with every corner inside this (convex) quad count. Corners
   * may stick out by `withinTolerance` × the area's longest side (a card resting on the
   * edge of a hand-drawn boundary).
   */
  within?: Quad;
  withinTolerance?: number;
}

/** Whether every corner of `q` lies inside the convex quad `area`, give or take `tol` pixels. */
export function insideQuad(q: Quad, area: Quad, tol = 0): boolean {
  // Signed area sign tells the winding; a point is inside if it's on the inner side of every edge.
  let twice = 0;
  for (let i = 0; i < 4; i++) {
    const a = area[i];
    const b = area[(i + 1) % 4];
    twice += a.x * b.y - b.x * a.y;
  }
  const wind = twice >= 0 ? 1 : -1;
  return q.every((p) => {
    for (let i = 0; i < 4; i++) {
      const a = area[i];
      const b = area[(i + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const dist = (wind * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))) / len;
      if (dist < -tol) return false;
    }
    return true;
  });
}

/** Longest side of a quad, in its own units. */
export function longestSide(q: Quad): number {
  return Math.max(...edgeLengths(q));
}

export function isCardLike(q: Quad, frameW: number, frameH: number, opts: CardLikeOptions = {}): boolean {
  const { minAreaFrac = 0.04, aspectTolerance = 0.22 } = opts;
  if (!isConvex(q)) return false;
  if (opts.within && !insideQuad(q, opts.within, (opts.withinTolerance ?? 0.04) * longestSide(opts.within))) return false;
  if (quadArea(q) < minAreaFrac * frameW * frameH) return false;
  const a = quadAspect(toPortrait(q));
  return Math.abs(a - CARD_ASPECT) / CARD_ASPECT <= aspectTolerance;
}

/**
 * How much a quad looks like *the* card: its area, discounted sharply as its proportions
 * drift from 63:88. A card holder, sleeve box or playmat zone is often card-ish and larger
 * than the card; the real card is the one with the right proportions. (Perspective tilts
 * real cards' proportions a little, hence a soft Gaussian rather than a hard cut.)
 */
export function cardScore(q: Quad): number {
  const err = (quadAspect(toPortrait(q)) - CARD_ASPECT) / CARD_ASPECT;
  return quadArea(q) * Math.exp(-((err / 0.07) ** 2));
}

export function maxCornerShift(a: Quad, b: Quad): number {
  return Math.max(...a.map((p, i) => dist(p, b[i])));
}

export function scaleQuad(q: Quad, s: number): Quad {
  return q.map((p) => ({ x: p.x * s, y: p.y * s })) as Quad;
}

export function rectToQuad(r: { x: number; y: number; width: number; height: number }): Quad {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}
