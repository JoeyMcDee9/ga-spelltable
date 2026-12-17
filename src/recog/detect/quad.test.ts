import { describe, expect, it } from 'vitest';
import { CARD_ASPECT } from '../geometry';
import { insideQuad, isCardLike, isConvex, maxCornerShift, orderCorners, quadArea, quadAspect, rectToQuad, toPortrait, type Quad } from './quad';
import { StabilityTracker } from './stability';

const rot = (cx: number, cy: number, w: number, h: number, deg: number) => {
  const t = (deg * Math.PI) / 180;
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: cx + x * Math.cos(t) - y * Math.sin(t), y: cy + x * Math.sin(t) + y * Math.cos(t) }));
};

describe('orderCorners', () => {
  it('orders shuffled axis-aligned corners TL, TR, BR, BL', () => {
    const q = orderCorners([{ x: 10, y: 90 }, { x: 60, y: 10 }, { x: 10, y: 10 }, { x: 60, y: 90 }]);
    expect(q).toEqual([{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 90 }, { x: 10, y: 90 }]);
  });

  it('is clockwise and stable for rotations up to ±40°', () => {
    for (const deg of [-40, -20, 0, 15, 40]) {
      const pts = rot(200, 200, 100, 140, deg);
      const q = orderCorners([pts[2], pts[0], pts[3], pts[1]]);
      expect(isConvex(q)).toBe(true);
      expect(quadAspect(q)).toBeCloseTo(100 / 140, 5);
    }
  });
});

describe('quad metrics', () => {
  it('computes area and aspect', () => {
    const q = rectToQuad({ x: 0, y: 0, width: 63, height: 88 });
    expect(quadArea(q)).toBeCloseTo(63 * 88);
    expect(quadAspect(q)).toBeCloseTo(CARD_ASPECT);
  });

  it('rotates landscape quads to portrait', () => {
    const q = rectToQuad({ x: 0, y: 0, width: 88, height: 63 });
    expect(quadAspect(toPortrait(q))).toBeCloseTo(CARD_ASPECT);
    const p = rectToQuad({ x: 0, y: 0, width: 63, height: 88 });
    expect(toPortrait(p)).toBe(p);
  });
});

describe('isCardLike', () => {
  it('accepts a card-shaped quad, upright or sideways', () => {
    expect(isCardLike(rectToQuad({ x: 100, y: 50, width: 200, height: 280 }), 640, 480)).toBe(true);
    expect(isCardLike(rectToQuad({ x: 100, y: 50, width: 280, height: 200 }), 640, 480)).toBe(true);
  });
  it('rejects squares, tiny quads and non-convex shapes', () => {
    expect(isCardLike(rectToQuad({ x: 0, y: 0, width: 250, height: 250 }), 640, 480)).toBe(false);
    expect(isCardLike(rectToQuad({ x: 0, y: 0, width: 20, height: 28 }), 640, 480)).toBe(false);
    const bowtie: Quad = [{ x: 0, y: 0 }, { x: 200, y: 280 }, { x: 200, y: 0 }, { x: 0, y: 280 }];
    expect(isCardLike(bowtie, 640, 480)).toBe(false);
  });
});

describe('StabilityTracker', () => {
  const q = rectToQuad({ x: 100, y: 100, width: 200, height: 280 });
  const nudge = (d: number) => q.map((p) => ({ x: p.x + d, y: p.y })) as Quad;

  it('becomes stable after holding still', () => {
    const t = new StabilityTracker({ holdMs: 500 });
    expect(t.update(q, 0).stable).toBe(false);
    expect(t.update(nudge(1), 300).stable).toBe(false);
    expect(t.update(nudge(2), 500).stable).toBe(true);
  });

  it('restarts the timer when the card moves', () => {
    const t = new StabilityTracker({ holdMs: 500 });
    t.update(q, 0);
    t.update(nudge(40), 400);
    expect(t.update(nudge(40), 600).stable).toBe(false);
    expect(t.update(nudge(40), 900).stable).toBe(true);
  });

  it('tolerates brief misses, then reports the card gone', () => {
    const t = new StabilityTracker({ holdMs: 500, graceMs: 250 });
    t.update(q, 0);
    expect(t.update(null, 100).gone).toBe(false);
    expect(t.update(null, 200).gone).toBe(false);
    expect(t.update(q, 500).stable).toBe(true);
    expect(t.update(null, 700).gone).toBe(false);
    expect(t.update(null, 800).gone).toBe(true);
  });

  it('can change the hold time while running', () => {
    const t = new StabilityTracker();
    t.setHoldMs(1000);
    t.update(q, 0);
    expect(t.update(q, 500).stable).toBe(false);
    expect(t.update(q, 1000).stable).toBe(true);
  });

  it('uses a 150 ms hold by default', () => {
    const t = new StabilityTracker();
    t.update(q, 0);
    expect(t.update(q, 100).stable).toBe(false);
    expect(t.update(q, 150).stable).toBe(true);
  });
});

describe('quadFromSegments (occluded outlines)', () => {
  // Card outline 200x280 at (100,50), as a traced polygon with a finger crossing the
  // left edge (a notch going into the card and a tail sticking out to the left).
  const notched = [
    { x: 100, y: 50 },
    { x: 300, y: 50 },
    { x: 300, y: 330 },
    { x: 100, y: 330 },
    { x: 100, y: 210 },
    { x: 20, y: 240 }, // finger tail outside the card
    { x: 10, y: 215 },
    { x: 150, y: 180 }, // finger tip on the card
    { x: 145, y: 160 },
    { x: 100, y: 170 },
  ];

  it('recovers the card despite a finger across an edge', async () => {
    const { quadFromSegments } = await import('./segments');
    const q = quadFromSegments(notched, { accept: (c) => isCardLike(c, 640, 480) });
    expect(q).not.toBeNull();
    expect(maxCornerShift(q!, rectToQuad({ x: 100, y: 50, width: 200, height: 280 }))).toBeLessThan(3);
  });

  it('finds nothing in a blob', async () => {
    const { quadFromSegments } = await import('./segments');
    const blob = Array.from({ length: 24 }, (_, i) => ({ x: 300 + 120 * Math.cos((i / 24) * 2 * Math.PI), y: 200 + 90 * Math.sin((i / 24) * 2 * Math.PI) }));
    expect(quadFromSegments(blob, { accept: (c) => isCardLike(c, 640, 480) })).toBeNull();
  });
});

describe('detection area (within)', () => {
  const area: Quad = [{ x: 100, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 700 }, { x: 100, y: 700 }];
  const card = (x: number, y: number): Quad => [{ x, y }, { x: x + 252, y }, { x: x + 252, y: y + 352 }, { x, y: y + 352 }];

  it('accepts a card inside the area and rejects one outside', () => {
    expect(insideQuad(card(150, 200), area)).toBe(true);
    expect(insideQuad(card(600, 200), area)).toBe(false);
    expect(isCardLike(card(150, 200), 1280, 800, { within: area })).toBe(true);
    expect(isCardLike(card(600, 200), 1280, 800, { within: area })).toBe(false);
  });

  it('allows corners to stick out by the tolerance only', () => {
    // 600 px longest side × 4% = 24 px of slack.
    expect(isCardLike(card(80, 200), 1280, 800, { within: area })).toBe(true);
    expect(isCardLike(card(60, 200), 1280, 800, { within: area })).toBe(false);
  });

  it('works whichever way the area is wound', () => {
    const reversed = [...area].reverse() as Quad;
    expect(insideQuad(card(150, 200), reversed)).toBe(true);
    expect(insideQuad(card(600, 200), reversed)).toBe(false);
  });
});
