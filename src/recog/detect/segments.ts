import type { Point } from '../geometry';
import { isConvex, orderCorners, quadArea, type Quad } from './quad';

/**
 * Recover a card's quadrilateral from straight line segments: either the sides of a
 * traced outline (when fingers, glare notches or a hand break it) or line segments
 * found anywhere in the frame (when the card's edges merge with a holder, shelf or
 * sleeve box around it).
 *
 * Near-collinear segments merge into lines; every 4-line combination forming two
 * roughly-parallel pairs is intersected; a candidate quad must be supported by actual
 * segments along each of its sides; the best-ranked candidate wins.
 */
export interface SegmentOptions {
  /** Segments within this angle (deg) and offset can merge into one line. */
  mergeAngleDeg?: number;
  /** Max perpendicular offset for merging, as a fraction of the segments' bbox diagonal. */
  mergeOffset?: number;
  /** Opposite sides may differ by this much in angle (perspective). */
  parallelDeg?: number;
  /** Minimum fraction of the quad perimeter covered by segments lying on its sides. */
  minCoverage?: number;
  /** Minimum fraction of each individual side that must be covered. */
  minSideCoverage?: number;
  /** How many of the longest lines to combine. */
  maxLines?: number;
  /** Only quads passing this check are considered (e.g. card proportions). */
  accept?: (q: Quad) => boolean;
  /** Ranks acceptable quads (default: area). */
  score?: (q: Quad) => number;
}

interface Seg {
  a: Point;
  b: Point;
  len: number;
  ang: number;
}

interface Line {
  /** Sum of length-weighted doubled-angle unit vectors (for averaging undirected angles). */
  sx: number;
  sy: number;
  /** Length-weighted sums of segment midpoints. */
  mx: number;
  my: number;
  len: number;
  segs: Seg[];
}

const angleOf = (l: Line) => Math.atan2(l.sy, l.sx) / 2; // in (-π/2, π/2]
const midOf = (l: Line) => ({ x: l.mx / l.len, y: l.my / l.len });

function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d;
}

function intersect(a: Line, b: Line): Point | null {
  const ta = angleOf(a);
  const tb = angleOf(b);
  const pa = midOf(a);
  const pb = midOf(b);
  const dax = Math.cos(ta);
  const day = Math.sin(ta);
  const dbx = Math.cos(tb);
  const dby = Math.sin(tb);
  const den = dax * dby - day * dbx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((pb.x - pa.x) * dby - (pb.y - pa.y) * dbx) / den;
  return { x: pa.x + t * dax, y: pa.y + t * day };
}

/** Length of `line`'s segments lying along the side p→q (projected, clipped to the side, near it). */
function sideSupport(line: Line, p: Point, q: Point, maxOffset: number): number {
  const L = Math.hypot(q.x - p.x, q.y - p.y);
  if (L === 0) return 0;
  const ux = (q.x - p.x) / L;
  const uy = (q.y - p.y) / L;
  // Collect covered intervals along the side, then merge overlaps (segments may repeat,
  // e.g. both edges of a thick edge band).
  const spans: [number, number][] = [];
  for (const s of line.segs) {
    const da = -(s.a.x - p.x) * uy + (s.a.y - p.y) * ux;
    const db = -(s.b.x - p.x) * uy + (s.b.y - p.y) * ux;
    if (Math.abs(da) > maxOffset || Math.abs(db) > maxOffset) continue;
    const ta = (s.a.x - p.x) * ux + (s.a.y - p.y) * uy;
    const tb = (s.b.x - p.x) * ux + (s.b.y - p.y) * uy;
    const lo = Math.max(0, Math.min(ta, tb));
    const hi = Math.min(L, Math.max(ta, tb));
    if (hi > lo) spans.push([lo, hi]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let covered = 0;
  let end = -Infinity;
  for (const [lo, hi] of spans) {
    if (hi <= end) continue;
    covered += hi - Math.max(lo, end);
    end = hi;
  }
  return covered / L;
}

export function quadFromSegmentList(segments: [Point, Point][], opts: SegmentOptions = {}): Quad | null {
  return quadCandidatesFromSegments(segments, opts)[0]?.q ?? null;
}

/** Every supported, acceptable quad, best-ranked first. */
export function quadCandidatesFromSegments(segments: [Point, Point][], opts: SegmentOptions = {}): { q: Quad; score: number }[] {
  const {
    mergeAngleDeg = 7,
    mergeOffset = 0.025,
    parallelDeg = 22,
    minCoverage = 0.6,
    minSideCoverage = 0.3,
    maxLines = 10,
    accept,
    score: rank = quadArea,
  } = opts;
  if (segments.length < 4) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [a, b] of segments)
    for (const p of [a, b]) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (diag === 0) return [];
  const maxOffset = mergeOffset * diag;
  const maxAngle = (mergeAngleDeg * Math.PI) / 180;

  // Segments, longest first; ignore tiny ones (rounded corners, noise).
  const segs: Seg[] = segments
    .map(([a, b]) => ({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x) }))
    .filter((s) => s.len > 0.04 * diag)
    .sort((s, t) => t.len - s.len);

  // Greedily merge near-collinear segments into lines.
  const lines: Line[] = [];
  for (const s of segs) {
    const mx = (s.a.x + s.b.x) / 2;
    const my = (s.a.y + s.b.y) / 2;
    const target = lines.find((l) => {
      const t = angleOf(l);
      if (angleDiff(t, s.ang) > maxAngle) return false;
      const m = midOf(l);
      return Math.abs(-(mx - m.x) * Math.sin(t) + (my - m.y) * Math.cos(t)) <= maxOffset;
    });
    const l = target ?? (lines.push({ sx: 0, sy: 0, mx: 0, my: 0, len: 0, segs: [] }), lines[lines.length - 1]);
    l.sx += Math.cos(2 * s.ang) * s.len;
    l.sy += Math.sin(2 * s.ang) * s.len;
    l.mx += mx * s.len;
    l.my += my * s.len;
    l.len += s.len;
    l.segs.push(s);
  }
  const top = lines.sort((a, b) => b.len - a.len).slice(0, maxLines);
  if (top.length < 4) return [];

  const par = (parallelDeg * Math.PI) / 180;
  const slack = 0.12 * diag;
  const found: { q: Quad; score: number }[] = [];
  const n = top.length;
  // Two lines per pair; pairs must be near-parallel within, and cross each other.
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const A1 = top[i];
      const A2 = top[j];
      if (angleDiff(angleOf(A1), angleOf(A2)) > par) continue;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j) continue;
        for (let m = k + 1; m < n; m++) {
          if (m === i || m === j) continue;
          const B1 = top[k];
          const B2 = top[m];
          // Each pair is counted twice (as A and as B); keep one ordering.
          if (Math.min(i, j) > Math.min(k, m)) continue;
          if (angleDiff(angleOf(B1), angleOf(B2)) > par) continue;
          if (angleDiff(angleOf(A1), angleOf(B1)) < Math.PI / 4) continue;
          const c = [intersect(A1, B1), intersect(A1, B2), intersect(A2, B2), intersect(A2, B1)];
          if (c.some((p) => !p)) continue;
          const pts = c as Point[];
          if (pts.some((p) => p.x < minX - slack || p.x > maxX + slack || p.y < minY - slack || p.y > maxY + slack)) continue;
          const q = orderCorners(pts);
          if (!isConvex(q)) continue;
          if (accept && !accept(q)) continue;
          // Each side must actually be drawn by one of the four lines' segments.
          let covered = 0;
          let perim = 0;
          let weakSide = false;
          for (let e = 0; e < 4; e++) {
            const p = q[e];
            const r = q[(e + 1) % 4];
            const len = Math.hypot(r.x - p.x, r.y - p.y);
            const sup = Math.max(sideSupport(A1, p, r, maxOffset), sideSupport(A2, p, r, maxOffset), sideSupport(B1, p, r, maxOffset), sideSupport(B2, p, r, maxOffset));
            if (sup < minSideCoverage) weakSide = true;
            covered += sup * len;
            perim += len;
          }
          if (weakSide || covered / perim < minCoverage) continue;
          found.push({ q, score: rank(q) });
        }
      }
    }
  return found.sort((a, b) => b.score - a.score);
}

/** The same, for the sides of a traced polygon (an occluded or merged outline). */
export function quadFromSegments(poly: Point[], opts: SegmentOptions = {}): Quad | null {
  if (poly.length < 4) return null;
  return quadFromSegmentList(
    poly.map((a, i) => [a, poly[(i + 1) % poly.length]] as [Point, Point]),
    opts,
  );
}
