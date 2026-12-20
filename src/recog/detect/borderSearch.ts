import { CARD_ASPECT, type Point } from '../geometry';
import type { RawImage } from './pipeline';
import { isConvex, maxCornerShift, orderCorners, type Quad } from './quad';

/**
 * Click-to-scan by the card's black border (experimental; compare with locate.ts).
 *
 * Grand Archive cards have a thin black border (about 4% of the card's width). From the
 * clicked point we search outward in every direction (rays every 2°, the same as rings
 * growing out from the click) for the border's two edges: where the card's frame meets
 * the black (bright-to-dark going outward) and where the black meets the table
 * (dark-to-bright). The inner edge shows whatever the table looks like; the outer one is
 * the card's true outline. Card art has such steps too, so each ray keeps all of them.
 * Steps from the same straight edge, seen by neighbouring rays, line up: a Hough vote
 * finds those lines (an inner-edge line is moved out by the border's width). The card is then the set of four lines that make a parallelogram around the click
 * (opposite sides parallel, within what a tilted camera's perspective allows; neighbouring
 * sides roughly square; card proportions), along whose sides a black band really runs
 * (seen against the table, or against the card's frame). Its corners are where the lines cross.
 *
 * "Black" is judged by each pixel's brightest channel, so a coloured light (which lifts
 * one channel everywhere) doesn't hide the border, and by contrast with the outside, so it
 * works in dim and bright rooms alike. Cards printed without a black border (some full-art
 * ones) can't be found this way: there it finds nothing and the caller falls back.
 */

export interface BorderSearchOptions {
  /** Rays cast from the click (360 / rays degrees apart). */
  rays?: number;
  /** Most outlines returned, best first. */
  max?: number;
}

export interface BorderSearchDebug {
  /** Border steps found along the rays (image pixels). */
  steps: Point[];
  /** Straight edges found (as two end points each). */
  lines: [Point, Point][];
  /** Parallelograms considered, with their scores. */
  tried: number;
  /** Every shape that scored, with how many sides were seen. */
  candidates?: { q: Quad; score: number; sides: 3 | 4 }[];
}

const DEG = Math.PI / 180;
/** Opposite sides may differ in direction by this much (a tilted camera's perspective). */
const PARALLEL_TOL = 14 * DEG;
/** Widest reach (px) of the step test along a ray, for soft edges. */
const SPAN = 6;
/** Black border width as a share of the card's width. */
const BORDER = 0.041;
/** Neighbouring sides may be this far from square. */
const SQUARE_TOL = 25 * DEG;
/** Card short/long side ratio allowed (true card: 63/88 ≈ 0.716). */
const ASPECT_MIN = 0.55;
const ASPECT_MAX = 0.88;

/** Each pixel's brightest channel, lightly blurred (3x3 box). */
export function brightness(img: RawImage): Float32Array {
  const { width: w, height: h, data } = img;
  const v = new Float32Array(w * h);
  for (let i = 0, j = 0; i < v.length; i++, j += 4) v[i] = Math.max(data[j], data[j + 1], data[j + 2]);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) tmp[r + x] = (v[r + Math.max(0, x - 1)] + v[r + x] + v[r + Math.min(w - 1, x + 1)]) / 3;
  }
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w;
    const dn = Math.min(h - 1, y + 1) * w;
    const r = y * w;
    for (let x = 0; x < w; x++) out[r + x] = (tmp[up + x] + tmp[r + x] + tmp[dn + x]) / 3;
  }
  return out;
}

/** Bilinear sample (clamped to the image). */
function sample(v: Float32Array, w: number, h: number, x: number, y: number): number {
  x = Math.max(0, Math.min(w - 1.001, x));
  y = Math.max(0, Math.min(h - 1.001, y));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  return (v[i] * (1 - fx) + v[i + 1] * fx) * (1 - fy) + (v[i + w] * (1 - fx) + v[i + w + 1] * fx) * fy;
}

/** "Black inside, clearly brighter outside" between two brightness readings. */
const isBorderStep = (inside: number, outside: number, darkCap: number) => outside - inside > 22 && inside <= 0.62 * outside && inside <= darkCap;

/** 'outer': black inside, brighter outside (border meets table). 'inner': card frame meets the border. */
type Kind = 'outer' | 'inner';

interface Step {
  x: number;
  y: number;
  /** Outward direction of the edge (away from the card's middle), radians. */
  g: number;
  kind: Kind;
}

interface Line {
  /** Outward normal angle (pointing away from the click). */
  phi: number;
  /** Distance from the click along the normal. */
  rho: number;
  votes: number;
  kind: Kind;
}

/** Card outlines around `p` found by their black border, best first (image pixels). */
export function findCardByBorder(img: RawImage, p: Point, opts: BorderSearchOptions = {}, debug?: BorderSearchDebug): Quad[] {
  const { rays = 180, max = 3 } = opts;
  const { width: w, height: h } = img;
  if (p.x < 1 || p.y < 1 || p.x > w - 2 || p.y > h - 2) return [];
  const v = brightness(img);

  // What counts as black here: well below the bright end of this image.
  const darkCap = Math.max(45, Math.min(150, 0.55 * percentile(v, 0.9)));

  // 1. Search outward along each ray for border steps.
  const maxR = Math.hypot(w, h);
  const steps: Step[] = [];
  for (let k = 0; k < rays; k++) {
    const a = (k / rays) * 2 * Math.PI;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const vals: number[] = [];
    for (let t = 0; t < maxR; t++) {
      const x = p.x + dx * t;
      const y = p.y + dy * t;
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) break;
      vals.push(sample(v, w, h, x, y));
    }
    const last = { outer: -10, inner: -10 };
    const D = (t: number) => vals[t + 1] - vals[t - 1];
    for (let t = SPAN; t < vals.length - SPAN; t++) {
      const d = D(t);
      // Only the steepest point of each step (soft, blurred edges span several pixels).
      if (Math.abs(d) < 6 || Math.abs(d) < Math.abs(D(t - 1)) || Math.abs(d) <= Math.abs(D(t + 1)) || Math.abs(d) < Math.abs(D(t - 2)) || Math.abs(d) < Math.abs(D(t + 2))) continue;
      const kind: Kind = d > 0 ? 'outer' : 'inner';
      // Black on the darker side, clearly brighter on the other: checked close to the step
      // and a little wider, for soft edges.
      let ok = false;
      for (const k of [2, SPAN]) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let j = 1; j <= k; j++) {
          const dark = kind === 'outer' ? vals[t - j] : vals[t + j];
          const bright = kind === 'outer' ? vals[t + j] : vals[t - j];
          lo = Math.min(lo, dark);
          hi = Math.max(hi, bright);
        }
        if (isBorderStep(lo, hi, darkCap)) ok = true;
      }
      if (!ok) continue;
      if (t - last[kind] < 3) continue;
      last[kind] = t;
      const x = p.x + dx * t;
      const y = p.y + dy * t;
      const gx = sample(v, w, h, x + 1, y) - sample(v, w, h, x - 1, y);
      const gy = sample(v, w, h, x, y + 1) - sample(v, w, h, x, y - 1);
      // The gradient points dark → bright: outward at the outer edge, inward at the inner one.
      steps.push({ x, y, g: Math.atan2(gy, gx) + (kind === 'inner' ? Math.PI : 0), kind });
    }
  }
  if (debug) debug.steps = steps.map((s) => ({ x: s.x, y: s.y }));
  if (steps.length < 12) return [];

  // 2. Straight edges: Hough vote in (outward normal angle, distance from the click). A step
  // votes only for directions near its own gradient, so lines come out clean and oriented.
  const lines = [...houghLines(steps.filter((s) => s.kind === 'outer'), p, maxR, 'outer'), ...houghLines(steps.filter((s) => s.kind === 'inner'), p, maxR, 'inner')];
  if (debug) debug.lines = lines.map((l) => lineEnds(l, p, 200));
  if (lines.length < 4) return [];

  // 3. Parallelograms around the click: two pairs of opposite, parallel edges.
  const pairs: [Line, Line][] = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      // Opposite sides face opposite ways: normals ~180° apart.
      if (angleDiff(lines[i].phi, lines[j].phi + Math.PI) <= PARALLEL_TOL) pairs.push([lines[i], lines[j]]);
    }
  const scored: { q: Quad; score: number }[] = [];
  let tried = 0;
  for (let i = 0; i < pairs.length; i++)
    for (let j = i + 1; j < pairs.length; j++) {
      const [a1, a2] = pairs[i];
      const [b1, b2] = pairs[j];
      // Neighbouring sides roughly square to each other.
      if (Math.abs(angleDiff(a1.phi, b1.phi) - Math.PI / 2) > SQUARE_TOL) continue;
      // Inner-edge lines move out by the border's width, judged from the card's width
      // (the closer pair of sides).
      const da = a1.rho + a2.rho;
      const db = b1.rho + b2.rho;
      const sa = da < db ? [a1, a2] : [b1, b2];
      const innerShort = sa.filter((l) => l.kind === 'inner').length;
      const cardW = Math.min(da, db) / (1 - BORDER * innerShort);
      const border = BORDER * cardW;
      const out = (l: Line): Line => (l.kind === 'inner' ? { ...l, rho: l.rho + border } : l);
      const [A1, A2, B1, B2] = [out(a1), out(a2), out(b1), out(b2)];
      const corners = [cross(A1, B1, p), cross(B1, A2, p), cross(A2, B2, p), cross(B2, A1, p)];
      if (corners.some((c) => !c)) continue;
      const q = orderCorners(corners as Point[]);
      if (!isConvex(q)) continue;
      const shape = parallelogramShape(q);
      if (!shape) continue;
      tried++;
      const score = borderScore(v, w, h, q, darkCap, border) * shape;
      if (score > 0) scored.push({ q, score });
    }

  // 4. Three sides seen, one not (glare on a sleeve, a finger). Two parallel sides and one
  // square to them fix the card; its proportions place the fourth side. These come after
  // the four-sided cards, as extra candidates for recognition to confirm or reject.
  // Which way the card lies can't be told from three sides, and the scores can't settle it
  // (a guess too short covers only the clearest part of the border, so it scores well):
  // the best guess each way goes on to recognition.
  const threeSided: { q: Quad; score: number }[][] = [[], []];
  for (const [a1, a2] of pairs)
    for (const b of lines) {
      if (b === a1 || b === a2) continue;
      if (Math.abs(angleDiff(a1.phi, b.phi) - Math.PI / 2) > SQUARE_TOL) continue;
      const d = a1.rho + a2.rho;
      const innerA = Number(a1.kind === 'inner') + Number(a2.kind === 'inner');
      // The pair spans either the card's width or its length.
      for (const pairIsWidth of [true, false]) {
        const border = BORDER * (pairIsWidth ? d : (d * 63) / 88);
        const span = d + border * innerA;
        const length = pairIsWidth ? (span * 88) / 63 : (span * 63) / 88;
        const out = (l: Line): Line => (l.kind === 'inner' ? { ...l, rho: l.rho + border } : l);
        const B1 = out(b);
        const missing: Line = { phi: norm(B1.phi + Math.PI), rho: length - B1.rho, votes: 0, kind: 'outer' };
        if (missing.rho < 3) continue; // the click would be outside the card
        const [A1, A2] = [out(a1), out(a2)];
        const corners = [cross(A1, B1, p), cross(B1, A2, p), cross(A2, missing, p), cross(missing, A1, p)];
        if (corners.some((c) => !c)) continue;
        const q = orderCorners(corners as Point[]);
        if (!isConvex(q)) continue;
        const shape = parallelogramShape(q);
        if (!shape) continue;
        tried++;
        const score = borderScore(v, w, h, q, darkCap, border, true) * shape;
        if (score > 0) threeSided[pairIsWidth ? 0 : 1].push({ q, score });
      }
    }
  if (debug) debug.tried = tried;

  if (debug) debug.candidates = [...scored.map((c) => ({ ...c, sides: 4 as const })), ...threeSided.flat().map((c) => ({ ...c, sides: 3 as const }))];
  const out: Quad[] = [];
  const minShift = 0.03 * Math.min(w, h);
  const take = (list: { q: Quad; score: number }[], n: number) => {
    list.sort((a, b) => b.score - a.score);
    let added = 0;
    for (const s of list) {
      if (added >= n) break;
      if (out.every((o) => maxCornerShift(o, s.q) > minShift)) {
        out.push(s.q);
        added++;
      }
    }
  };
  take(scored, max);
  for (const way of threeSided) take(way, 1);
  return out;
}

function houghLines(steps: Step[], p: Point, maxR: number, kind: Kind): Line[] {
  const A = 360; // 1° bins over the full circle (outward normals)
  const RS = 2; // 2 px distance bins
  const R = Math.ceil(maxR / RS) + 1;
  const acc = new Uint16Array(A * R);
  for (const s of steps) {
    const g = Math.round(s.g / DEG);
    for (let d = -8; d <= 8; d++) {
      const ai = (((g + d) % A) + A) % A;
      const phi = ai * DEG;
      const rho = (s.x - p.x) * Math.cos(phi) + (s.y - p.y) * Math.sin(phi);
      if (rho <= 1) continue;
      acc[ai * R + Math.round(rho / RS)]++;
    }
  }
  // Peaks: local maxima over a neighbourhood (±3°, ±3 px), enough votes.
  const peaks: Line[] = [];
  for (let ai = 0; ai < A; ai++)
    for (let ri = 1; ri < R - 1; ri++) {
      const n = acc[ai * R + ri];
      if (n < 8) continue;
      let best = true;
      for (let da = -3; da <= 3 && best; da++)
        for (let dr = -2; dr <= 2; dr++) {
          if (!da && !dr) continue;
          const aj = (ai + da + A) % A;
          const rj = ri + dr;
          if (rj < 0 || rj >= R) continue;
          const m = acc[aj * R + rj];
          if (m > n || (m === n && (da < 0 || (da === 0 && dr < 0)))) {
            best = false;
            break;
          }
        }
      if (best) peaks.push({ phi: ai * DEG, rho: ri * RS, votes: n, kind });
    }
  peaks.sort((a, b) => b.votes - a.votes);
  const lines = peaks.slice(0, 20);
  // Refine each line by a least-squares fit of the steps on it.
  return lines.map((l) => refine(l, steps, p));
}

/** Total-least-squares line through the steps near `l` with a matching gradient direction. */
function refine(l: Line, steps: Step[], p: Point): Line {
  const nx = Math.cos(l.phi);
  const ny = Math.sin(l.phi);
  const on = steps.filter((s) => Math.abs((s.x - p.x) * nx + (s.y - p.y) * ny - l.rho) < 2.5 && angleDiff(s.g, l.phi) < 20 * DEG);
  if (on.length < 4) return l;
  let mx = 0;
  let my = 0;
  for (const s of on) {
    mx += s.x;
    my += s.y;
  }
  mx /= on.length;
  my /= on.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const s of on) {
    const dx = s.x - mx;
    const dy = s.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  // Normal = eigenvector of the smaller eigenvalue.
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI / 2;
  let phi = theta;
  // Keep it pointing outward (same side as before).
  if (Math.cos(phi - l.phi) < 0) phi += Math.PI;
  const rho = (mx - p.x) * Math.cos(phi) + (my - p.y) * Math.sin(phi);
  if (rho <= 1 || angleDiff(phi, l.phi) > 6 * DEG) return l;
  return { phi: norm(phi), rho, votes: l.votes, kind: l.kind };
}

/** Where two lines (normal form around p) cross. */
function cross(a: Line, b: Line, p: Point): Point | null {
  const a1 = Math.cos(a.phi);
  const b1 = Math.sin(a.phi);
  const a2 = Math.cos(b.phi);
  const b2 = Math.sin(b.phi);
  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 0.2) return null;
  return { x: p.x + (a.rho * b2 - b.rho * b1) / det, y: p.y + (a1 * b.rho - a2 * a.rho) / det };
}

/**
 * The parallelogram check, as a 0..1 factor (0 = not a card): opposite sides similar in
 * length, card proportions. Direction checks were done on the lines already.
 */
function parallelogramShape(q: Quad): number {
  const len = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const top = len(q[0], q[1]);
  const right = len(q[1], q[2]);
  const bottom = len(q[2], q[3]);
  const left = len(q[3], q[0]);
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.72) return 0;
  if (Math.min(left, right) / Math.max(left, right) < 0.72) return 0;
  const a = (top + bottom) / 2;
  const b = (left + right) / 2;
  if (Math.max(a, b) < 24) return 0;
  const ratio = Math.min(a, b) / Math.max(a, b);
  if (ratio < ASPECT_MIN || ratio > ASPECT_MAX) return 0;
  // Gentle preference for true card proportions.
  return Math.exp(-(((ratio - CARD_ASPECT) / 0.1) ** 2));
}

/**
 * How much of the outline really is a black border: along each side, the share of points
 * where a black band runs just inside the outline, seen against the table (brighter just
 * outside) or against the card's frame (brighter inside the band). Every side must show
 * some (a finger may cover part of one); the result is the length-weighted share, 0 if a
 * side fails.
 */
function borderScore(v: Float32Array, w: number, h: number, q: Quad, darkCap: number, border: number, oneSideUnseen = false): number {
  const bIn = Math.max(1.5, border * 0.5);
  const fIn = Math.max(4, border * 1.8);
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const sides: { share: number; len: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = -(b.y - a.y) / L;
    let ny = (b.x - a.x) / L;
    // Outward normal: away from the centre.
    if (((a.x + b.x) / 2 - cx) * nx + ((a.y + b.y) / 2 - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const n = Math.max(6, Math.floor(L / 2));
    let sideHit = 0;
    let sideN = 0;
    for (let k = 0; k < n; k++) {
      const t = 0.08 + (0.84 * (k + 0.5)) / n; // skip the rounded corners
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue;
      sideN++;
      const at = (d: number) => sample(v, w, h, x + nx * d, y + ny * d);
      const band = Math.min(at(-1.5), at(-bIn), at(-Math.min(3, bIn * 1.5)));
      const outside = Math.max(at(1.5), at(3), at(5));
      const frame = Math.max(at(-fIn), at(-fIn - 2), at(-fIn - 4));
      if (isBorderStep(band, outside, darkCap) || isBorderStep(band, frame, darkCap)) sideHit++;
    }
    if (sideN < 4) {
      if (oneSideUnseen) continue; // off the image: may be the unseen side
      return 0; // a side mostly off the image
    }
    sides.push({ share: sideHit / sideN, len: L });
  }
  // With one side unseen, judge the best three.
  sides.sort((a, b) => b.share - a.share);
  const judged = oneSideUnseen ? sides.slice(0, 3) : sides;
  if (judged.length < 3 || judged[judged.length - 1].share < 0.25) return 0;
  return judged.reduce((s, x) => s + x.share * x.len, 0) / judged.reduce((s, x) => s + x.len, 0);
}

function lineEnds(l: Line, p: Point, half: number): [Point, Point] {
  const nx = Math.cos(l.phi);
  const ny = Math.sin(l.phi);
  const c = { x: p.x + nx * l.rho, y: p.y + ny * l.rho };
  return [
    { x: c.x - ny * half, y: c.y + nx * half },
    { x: c.x + ny * half, y: c.y - nx * half },
  ];
}

const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
/** Smallest absolute difference between two angles (0..π). */
function angleDiff(a: number, b: number): number {
  const d = Math.abs(norm(a) - norm(b));
  return d > Math.PI ? 2 * Math.PI - d : d;
}

function percentile(v: Float32Array, q: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < v.length; i += 3) hist[Math.min(255, v[i] | 0)]++;
  const target = (v.length / 3) * q;
  let n = 0;
  for (let i = 0; i < 256; i++) {
    n += hist[i];
    if (n >= target) return i;
  }
  return 255;
}
