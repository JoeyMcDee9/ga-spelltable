import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveCv, type CV } from './cvTypes';
import { cvErrorMessage, detectCardCandidates, detectCardQuad, warpCard, WARP_H, WARP_W } from './pipeline';
import { maxCornerShift, orderCorners, type Quad } from './quad';
import { rotatedRect, syntheticCard } from './testImages';

let cv: CV;
beforeAll(async () => {
  // Node's ESM wrapper of this CJS package chokes on its exported Promise; require it instead.
  cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
}, 60_000);

const expectNear = (got: Quad | null, want: { x: number; y: number }[], tol = 8) => {
  expect(got).not.toBeNull();
  expect(maxCornerShift(got!, orderCorners(want))).toBeLessThan(tol);
};

describe('detectCardQuad', () => {
  it('finds an upright card', () => {
    const card = rotatedRect(320, 240, 252, 352, 0);
    expectNear(detectCardQuad(cv, syntheticCard(card)), card);
  });

  it('finds a rotated card', () => {
    const card = rotatedRect(330, 240, 230, 321, 18);
    expectNear(detectCardQuad(cv, syntheticCard(card)), card);
  });

  it('finds a card seen at an angle (perspective)', () => {
    const card = [{ x: 220, y: 70 }, { x: 430, y: 85 }, { x: 460, y: 420 }, { x: 190, y: 410 }];
    expectNear(detectCardQuad(cv, syntheticCard(card)), card);
  });

  it('finds a card held sideways', () => {
    const card = rotatedRect(320, 240, 380, 272, 0);
    expectNear(detectCardQuad(cv, syntheticCard(card)), card);
  });

  it('returns null with no card, a tiny card, or a square', () => {
    expect(detectCardQuad(cv, syntheticCard(null))).toBeNull();
    expect(detectCardQuad(cv, syntheticCard(rotatedRect(320, 240, 40, 56, 0)))).toBeNull();
    expect(detectCardQuad(cv, syntheticCard(rotatedRect(320, 240, 300, 300, 0)))).toBeNull();
  });
});

describe('warpCard', () => {
  it('flattens the card so the art box lands in the upper half', () => {
    const card = [{ x: 220, y: 70 }, { x: 430, y: 85 }, { x: 460, y: 420 }, { x: 190, y: 410 }];
    const img = syntheticCard(card, { noise: 0 });
    const quad = detectCardQuad(cv, img)!;
    const out = warpCard(cv, img, quad);
    expect(out.width).toBe(WARP_W);
    expect(out.height).toBe(WARP_H);
    const px = (x: number, y: number) => {
      const i = (Math.round(y) * out.width + Math.round(x)) * 4;
      return [out.data[i], out.data[i + 1], out.data[i + 2]];
    };
    const [r, , b] = px(WARP_W / 2, WARP_H * 0.3); // inside art box: blue
    expect(b).toBeGreaterThan(r + 80);
    const [r2, g2, b2] = px(WARP_W / 2, WARP_H * 0.8); // below art: light border
    expect(Math.min(r2, g2, b2)).toBeGreaterThan(180);
  });
});

describe('warp failures', () => {
  const img = syntheticCard([{ x: 220, y: 70 }, { x: 430, y: 85 }, { x: 460, y: 420 }, { x: 190, y: 410 }], { noise: 0 });

  it('refuses a collapsed outline with a readable message', () => {
    const dot: Quad = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 6, y: 6 }, { x: 5, y: 6 }];
    expect(() => warpCard(cv, img, dot)).toThrow(/too small or out of shape/);
    const nan = [{ x: NaN, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] as Quad;
    expect(() => warpCard(cv, img, nan)).toThrow(/too small or out of shape/);
  });

  it('turns OpenCV exception numbers into their message', () => {
    let thrown: unknown;
    const m = new cv.Mat();
    try {
      cv.cvtColor(m, m, cv.COLOR_RGBA2GRAY); // empty input: an OpenCV assertion
    } catch (e) {
      thrown = e;
    } finally {
      m.delete();
    }
    expect(typeof thrown).toBe('number');
    expect(cvErrorMessage(cv, thrown)).toMatch(/^OpenCV: .*(assert|empty|error)/i);
    expect(cvErrorMessage(null, 1071927784)).toBe('OpenCV error 1071927784');
    expect(cvErrorMessage(cv, new Error('plain'))).toBe('plain');
  });
});

describe('memory', () => {
  // OpenCV.js memory is never garbage-collected: a Mat not deleted stays until the worker
  // dies, and at ~20 detections a second a leak fills the heap within a minute. A large
  // block requested before and after many runs lands at the same place only if nothing leaked.
  const top = () => {
    const c = cv as unknown as { _malloc(n: number): number; _free(p: number): void };
    const p = c._malloc(64 << 20);
    c._free(p);
    return p;
  };
  const growth = (f: () => void) => {
    for (let i = 0; i < 3; i++) f();
    const before = top();
    for (let i = 0; i < 40; i++) f();
    return top() - before;
  };
  const card = syntheticCard([{ x: 220, y: 70 }, { x: 430, y: 85 }, { x: 460, y: 420 }, { x: 190, y: 410 }]);
  const empty = { data: new Uint8ClampedArray(640 * 480 * 4).fill(90), width: 640, height: 480 };

  it('detection and warping leak nothing, with or without a card in view', () => {
    expect(growth(() => detectCardCandidates(cv, empty, {}, 1))).toBe(0); // no card: falls back to max-channel grey
    expect(growth(() => detectCardCandidates(cv, card, {}, 4))).toBe(0);
    expect(growth(() => warpCard(cv, card, detectCardQuad(cv, card)!))).toBe(0);
  });
});
