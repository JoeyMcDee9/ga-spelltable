import { describe, expect, it } from 'vitest';
import { applyGain, safeGain } from './gain';

const img = () => ({ data: new Uint8ClampedArray([10, 100, 200, 255, 0, 64, 128, 128]), width: 2, height: 1 });

describe('applyGain', () => {
  it('scales RGB, clips at 255 and keeps alpha', () => {
    expect(Array.from(applyGain(img(), 2).data)).toEqual([20, 200, 255, 255, 0, 128, 255, 128]);
  });
  it('darkens with gain below 1', () => {
    expect(Array.from(applyGain(img(), 0.5).data)).toEqual([5, 50, 100, 255, 0, 32, 64, 128]);
  });
  it('is a no-op at gain 1', () => {
    const i = img();
    expect(applyGain(i, 1)).toBe(i);
    expect(Array.from(i.data)).toEqual([10, 100, 200, 255, 0, 64, 128, 128]);
  });
});

describe('safeGain', () => {
  const solid = (r: number, g: number, b: number, n = 100) => {
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) data.set([r, g, b, 255], i * 4);
    return { data, width: n, height: 1 };
  };
  it('keeps the full gain when nothing would clip', () => {
    expect(safeGain(solid(40, 50, 60), 2)).toBe(2);
  });
  it('caps the gain when a channel is already bright (saturated blue light)', () => {
    expect(safeGain(solid(0, 0, 165), 2)).toBeCloseTo(250 / 165, 5);
  });
  it('never goes below 1', () => {
    expect(safeGain(solid(255, 255, 255), 4)).toBe(1);
    expect(safeGain(solid(10, 10, 10), 1)).toBe(1);
  });
});
