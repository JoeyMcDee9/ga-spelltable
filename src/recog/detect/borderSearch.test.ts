import { describe, expect, it } from 'vitest';
import { findCardByBorder } from './borderSearch';
import { maxCornerShift, orderCorners, type Quad } from './quad';
import { rotatedRect } from './testImages';
import type { Point } from '../geometry';
import type { RawImage } from './pipeline';

/** Point-in-polygon. */
function inside(x: number, y: number, poly: Point[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}

/** Shrink a card outline towards its middle by `f` of its size. */
const inset = (q: Point[], f: number): Point[] => {
  const cx = q.reduce((s, p) => s + p.x, 0) / 4;
  const cy = q.reduce((s, p) => s + p.y, 0) / 4;
  return q.map((p) => ({ x: p.x + (cx - p.x) * f, y: p.y + (cy - p.y) * f }));
};

/** A table with cards: black border (~4% of width), light frame, coloured art, slight noise. */
function table(cards: Point[][], bg: [number, number, number], w = 800, h = 600): RawImage {
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 9;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 12;
  const frames = cards.map((c) => inset(c, 0.08));
  const arts = cards.map((c) => inset(c, 0.3));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let c = bg;
      cards.forEach((card, i) => {
        if (!inside(x + 0.5, y + 0.5, card)) return;
        c = inside(x + 0.5, y + 0.5, arts[i]) ? [60, 120, 190] : inside(x + 0.5, y + 0.5, frames[i]) ? [205, 200, 185] : [22, 20, 24];
      });
      const n = rnd();
      const k = (y * w + x) * 4;
      data[k] = c[0] + n;
      data[k + 1] = c[1] + n;
      data[k + 2] = c[2] + n;
      data[k + 3] = 255;
    }
  return { data, width: w, height: h } as RawImage;
}

const centre = (q: Point[]) => ({ x: q.reduce((s, p) => s + p.x, 0) / 4, y: q.reduce((s, p) => s + p.y, 0) / 4 });

describe('black border search', () => {
  const cards = [rotatedRect(200, 200, 150, 210, 0), rotatedRect(520, 330, 150, 210, 23), rotatedRect(260, 470, 100, 140, -80)];

  for (const [name, bg] of [
    ['a green playmat', [62, 74, 58]],
    ['a white table', [215, 212, 205]],
    ['a black playmat', [26, 26, 30]],
  ] as const) {
    it(`finds each card on ${name}, from a click anywhere on it`, () => {
      const img = table(cards, [...bg]);
      for (const card of cards) {
        for (const p of [centre(card), { x: centre(card).x + 20, y: centre(card).y - 25 }]) {
          const quads = findCardByBorder(img, p);
          expect(quads.length).toBeGreaterThan(0);
          expect(maxCornerShift(orderCorners(quads[0]), orderCorners(card) as Quad)).toBeLessThan(6);
        }
      }
    });
  }

  it('finds nothing on an empty table', () => {
    expect(findCardByBorder(table([], [62, 74, 58]), { x: 400, y: 300 })).toEqual([]);
  });

  it('does not take a card-shaped box without a black border', () => {
    // A light card with no black border on a mid-grey table.
    const card = rotatedRect(400, 300, 150, 210, 10);
    const img = table([], [120, 120, 120]);
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++)
        if (inside(x + 0.5, y + 0.5, card)) img.data.set([230, 225, 215], (y * img.width + x) * 4);
    expect(findCardByBorder(img, { x: 400, y: 300 })).toEqual([]);
  });
});
