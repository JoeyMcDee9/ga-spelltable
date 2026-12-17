import type { Point } from '../geometry';
import type { RawImage } from './pipeline';

type RGB = [number, number, number];

function inPoly(x: number, y: number, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Bilinear map of (u,v) in [0,1]² onto a quad (TL, TR, BR, BL). */
function onQuad(q: Point[], u: number, v: number): Point {
  const top = { x: q[0].x + (q[1].x - q[0].x) * u, y: q[0].y + (q[1].y - q[0].y) * u };
  const bot = { x: q[3].x + (q[2].x - q[3].x) * u, y: q[3].y + (q[2].y - q[3].y) * u };
  return { x: top.x + (bot.x - top.x) * v, y: top.y + (bot.y - top.y) * v };
}

/** Deterministic noise so tests are repeatable. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export interface SyntheticCardOptions {
  width?: number;
  height?: number;
  background?: RGB;
  border?: RGB;
  art?: RGB;
  noise?: number;
}

/**
 * Render a fake card (light border, colored art box) onto a noisy background.
 * `quad` is the card outline TL, TR, BR, BL, or null for no card.
 */
export function syntheticCard(quad: Point[] | null, o: SyntheticCardOptions = {}): RawImage {
  const { width = 640, height = 480, background = [70, 60, 55], border = [225, 220, 205], art = [40, 110, 190], noise = 18 } = o;
  const data = new Uint8ClampedArray(width * height * 4);
  const rand = rng(42);
  const artPoly = quad ? [onQuad(quad, 0.08, 0.1), onQuad(quad, 0.92, 0.1), onQuad(quad, 0.92, 0.55), onQuad(quad, 0.08, 0.55)] : null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let c = background;
      if (quad && inPoly(x + 0.5, y + 0.5, quad)) c = artPoly && inPoly(x + 0.5, y + 0.5, artPoly) ? art : border;
      const n = (rand() - 0.5) * noise;
      const i = (y * width + x) * 4;
      data[i] = c[0] + n;
      data[i + 1] = c[1] + n;
      data[i + 2] = c[2] + n;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

export function rotatedRect(cx: number, cy: number, w: number, h: number, deg: number): Point[] {
  const t = (deg * Math.PI) / 180;
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: cx + x * Math.cos(t) - y * Math.sin(t), y: cy + x * Math.sin(t) + y * Math.cos(t) }));
}

/** Several fake cards on one noisy table (a SpellTable-style frame). Each art box gets its own colour. */
export function syntheticTable(quads: Point[][], o: SyntheticCardOptions = {}): RawImage {
  const { width = 1280, height = 720, background = [70, 60, 55], border = [225, 220, 205], noise = 18 } = o;
  const arts: RGB[] = [[40, 110, 190], [190, 60, 40], [50, 160, 80], [160, 120, 30], [120, 50, 160]];
  const data = new Uint8ClampedArray(width * height * 4);
  const rand = rng(7);
  const artPolys = quads.map((q) => [onQuad(q, 0.08, 0.1), onQuad(q, 0.92, 0.1), onQuad(q, 0.92, 0.55), onQuad(q, 0.08, 0.55)]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let c = background;
      for (let k = 0; k < quads.length; k++) {
        if (inPoly(x + 0.5, y + 0.5, quads[k])) {
          c = inPoly(x + 0.5, y + 0.5, artPolys[k]) ? arts[k % arts.length] : border;
          break;
        }
      }
      const n = (rand() - 0.5) * noise;
      const i = (y * width + x) * 4;
      data[i] = c[0] + n;
      data[i + 1] = c[1] + n;
      data[i + 2] = c[2] + n;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}
