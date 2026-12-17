import { describe, expect, it } from 'vitest';
import { applyGain } from '../detect/gain';
import type { RawImage } from '../detect/pipeline';
import { fingerprint } from './fingerprint';
import { fromHex, hamming, phash, popcount32, resizeArea, rotate180, toHex } from './phash';
import { confidenceFor, createPhashMatcher } from './phashMatcher';
import type { CardIndexFile } from './types';

/** Deterministic pseudo-random "artwork": smooth blobs, different per seed. */
function art(seed: number, w = 500, h = 700): RawImage {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const blobs = Array.from({ length: 12 }, () => ({ x: rnd() * w, y: rnd() * h, r: 40 + rnd() * 160, c: [rnd() * 255, rnd() * 255, rnd() * 255] }));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 30, g = 30, b = 30;
      for (const o of blobs) {
        const k = Math.max(0, 1 - Math.hypot(x - o.x, y - o.y) / o.r);
        r += o.c[0] * k;
        g += o.c[1] * k;
        b += o.c[2] * k;
      }
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return { data, width: w, height: h };
}

const copy = (img: RawImage): RawImage => ({ ...img, data: new Uint8ClampedArray(img.data) });

describe('phash primitives', () => {
  it('popcount and hex round-trip', () => {
    expect(popcount32(0xffffffff)).toBe(32);
    expect(popcount32(0x80000001)).toBe(2);
    const h: [number, number] = [0xdeadbeef, 0x0000f00d];
    expect(fromHex(toHex(h))).toEqual(h);
  });

  it('box resize averages', () => {
    const src = new Float32Array([0, 2, 4, 6]);
    expect(Array.from(resizeArea(src, 2, 2, 1, 1))).toEqual([3]);
  });

  it('rotate180 twice is identity', () => {
    const a = art(1, 20, 30);
    expect(Array.from(rotate180(rotate180(a)).data)).toEqual(Array.from(a.data));
  });
});

describe('phash robustness', () => {
  const a = art(7);
  const b = art(8);
  it('is stable under brightness changes and far from different art', () => {
    const same = hamming(phash(a), phash(applyGain(copy(a), 1.3)));
    const diff = hamming(phash(a), phash(b));
    expect(same).toBeLessThanOrEqual(6);
    expect(diff).toBeGreaterThanOrEqual(18);
  });
});

describe('phash matcher', () => {
  const cards = [art(1), art(2), art(3), art(4)];
  const index: CardIndexFile = {
    version: 1,
    algo: 'phash-v1',
    builtAt: '',
    source: 'test',
    count: cards.length,
    entries: cards.map((c, i) => {
      const fp = fingerprint(c);
      return { e: `e${i}`, c: `c${i}`, n: `Card ${i}`, slug: `card-${i}`, s: 'TST', sn: 'Test', num: String(i), r: 1, lang: 'EN', img: '', art: toHex(fp.art), full: toHex(fp.full) };
    }),
  };
  const m = createPhashMatcher(index);

  it('finds the right card, upright or upside down', () => {
    const r = m.match(applyGain(copy(cards[2]), 0.8));
    expect(r.candidates[0].name).toBe('Card 2');
    expect(r.rotated).toBe(false);
    const u = m.match(rotate180(cards[3]));
    expect(u.candidates[0].name).toBe('Card 3');
    expect(u.rotated).toBe(true);
    expect(u.candidates[0].distance).toBe(0);
  });

  it('matches extra references (scans) as their printing, listed once', () => {
    // A "scan" of card 1 that looks nothing like its official image: art(9).
    const scan = fingerprint(art(9));
    const before = m.match(art(9));
    expect(before.candidates[0].name).not.toBe('Card 1');
    const withRef = createPhashMatcher(index, [{ e: 'e1', art: toHex(scan.art), full: toHex(scan.full) }, { e: 'gone', art: toHex(scan.art), full: toHex(scan.full) }]);
    const r = withRef.match(art(9));
    expect(r.candidates[0].name).toBe('Card 1');
    expect(r.candidates[0].distance).toBe(0);
    expect(r.candidates[0].editions.map((x) => x.entry.e)).toEqual(['e1']);
    expect(withRef.size).toBe(4);
  });

  it('rates confidence', () => {
    expect(confidenceFor(5, 40)).toBe('strong');
    expect(confidenceFor(5, 8)).toBe('possible');
    expect(confidenceFor(50, 60)).toBe('none');
  });
});
