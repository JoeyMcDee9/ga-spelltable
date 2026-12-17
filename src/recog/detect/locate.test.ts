import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveCv, type CV } from './cvTypes';
import { locateCardQuads, rawRegionReader } from './locate';
import { maxCornerShift, orderCorners } from './quad';
import { rotatedRect, syntheticTable } from './testImages';

let cv: CV;
beforeAll(async () => {
  cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
}, 60_000);

// A 1280x720 "table" with four cards, each about a quarter of the frame height.
const cards = [
  rotatedRect(200, 200, 126, 176, 0),
  rotatedRect(520, 420, 126, 176, 12),
  rotatedRect(860, 260, 126, 176, -20),
  rotatedRect(1100, 540, 126, 176, 90),
];
const frame = syntheticTable(cards);
const read = rawRegionReader(frame);
const centre = (q: { x: number; y: number }[]) => ({ x: q.reduce((s, p) => s + p.x, 0) / 4, y: q.reduce((s, p) => s + p.y, 0) / 4 });

describe('locateCardQuads', () => {
  cards.forEach((card, i) => {
    it(`finds card ${i} under a click on it`, () => {
      const quads = locateCardQuads(cv, read, frame.width, frame.height, centre(card));
      expect(quads.length).toBeGreaterThan(0);
      // The clicked card is among the outlines, and is the likeliest one.
      expect(maxCornerShift(quads[0], orderCorners(card))).toBeLessThan(8);
    });
  });

  it('finds a card from a click near its edge', () => {
    const c = centre(cards[1]);
    const quads = locateCardQuads(cv, read, frame.width, frame.height, { x: c.x + 40, y: c.y - 60 });
    expect(quads.some((q) => maxCornerShift(q, orderCorners(cards[1])) < 8)).toBe(true);
  });

  it('finds nothing on empty table', () => {
    expect(locateCardQuads(cv, read, frame.width, frame.height, { x: 1200, y: 60 })).toEqual([]);
  });
});
