import { describe, expect, it } from 'vitest';
import { CARD_ASPECT, coverTransform, fitCardGuide, screenRectToVideo, screenToVideo, videoToScreen } from './geometry';

describe('fitCardGuide', () => {
  it('is width-limited in portrait', () => {
    const g = fitCardGuide(400, 800, 0.1);
    expect(g.width).toBeCloseTo(320);
    expect(g.height).toBeCloseTo(320 / CARD_ASPECT);
    expect(g.x).toBeCloseTo(40);
    expect(g.y + g.height / 2).toBeCloseTo(400);
  });

  it('is height-limited in landscape', () => {
    const g = fitCardGuide(1600, 900, 0.1);
    expect(g.height).toBeCloseTo(720);
    expect(g.width).toBeCloseTo(720 * CARD_ASPECT);
    expect(g.x + g.width / 2).toBeCloseTo(800);
    expect(g.y).toBeCloseTo(90);
  });

  it('keeps card aspect and stays inside the view', () => {
    for (const [w, h] of [[375, 667], [1920, 1080], [500, 500], [300, 1200]]) {
      const g = fitCardGuide(w, h);
      expect(g.width / g.height).toBeCloseTo(CARD_ASPECT);
      expect(g.x).toBeGreaterThanOrEqual(0);
      expect(g.y).toBeGreaterThanOrEqual(0);
      expect(g.x + g.width).toBeLessThanOrEqual(w + 1e-9);
      expect(g.y + g.height).toBeLessThanOrEqual(h + 1e-9);
    }
  });

  it('reserves space at the bottom for controls', () => {
    const g = fitCardGuide(1280, 720, 0.05, 120);
    expect(g.y + g.height).toBeLessThanOrEqual(600);
    expect(g.y + g.height / 2).toBeCloseTo(300);
    expect(g.width / g.height).toBeCloseTo(CARD_ASPECT);
  });

  it('handles zero-size views', () => {
    expect(fitCardGuide(0, 0).width).toBe(0);
  });
});

describe('coverTransform', () => {
  it('crops a landscape video into a portrait view', () => {
    // 1280x720 video into 360x640 view: scale by height.
    const t = coverTransform(1280, 720, 360, 640);
    expect(t.scale).toBeCloseTo(640 / 720);
    expect(t.offsetY).toBeCloseTo(0);
    expect(t.offsetX).toBeLessThan(0);
    // Video center maps to view center.
    const c = videoToScreen({ x: 640, y: 360 }, t);
    expect(c.x).toBeCloseTo(180);
    expect(c.y).toBeCloseTo(320);
  });

  it('round-trips points', () => {
    const t = coverTransform(1920, 1080, 390, 844);
    const p = { x: 123, y: 456 };
    const q = videoToScreen(screenToVideo(p, t), t);
    expect(q.x).toBeCloseTo(p.x);
    expect(q.y).toBeCloseTo(p.y);
  });
});

describe('mirrored coverTransform', () => {
  it('flips x but not y', () => {
    const plain = coverTransform(1280, 720, 1280, 720);
    const mir = coverTransform(1280, 720, 1280, 720, true);
    expect(videoToScreen({ x: 100, y: 50 }, plain)).toEqual({ x: 100, y: 50 });
    expect(videoToScreen({ x: 100, y: 50 }, mir)).toEqual({ x: 1180, y: 50 });
  });

  it('round-trips points', () => {
    const t = coverTransform(1920, 1080, 390, 844, true);
    const p = { x: 50, y: 700 };
    const q = videoToScreen(screenToVideo(p, t), t);
    expect(q.x).toBeCloseTo(p.x);
    expect(q.y).toBeCloseTo(p.y);
  });

  it('maps a centered rect to the same video rect either way', () => {
    const guide = fitCardGuide(1280, 720);
    const a = screenRectToVideo(guide, coverTransform(1920, 1080, 1280, 720));
    const b = screenRectToVideo(guide, coverTransform(1920, 1080, 1280, 720, true));
    expect(b.x).toBeCloseTo(a.x);
    expect(b.width).toBeCloseTo(a.width);
    expect(b.width).toBeGreaterThan(0);
  });
});

describe('containTransform', () => {
  it('letterboxes and round-trips points, mirrored or not', async () => {
    const { containTransform } = await import('./geometry');
    for (const mirrored of [false, true]) {
      const t = containTransform(1920, 1080, 1000, 1000, mirrored);
      expect(t.scale).toBeCloseTo(1000 / 1920);
      expect(t.offsetX).toBeCloseTo(0);
      expect(t.offsetY).toBeCloseTo((1000 - 1080 * t.scale) / 2);
      const p = { x: 300, y: 700 };
      const back = screenToVideo(videoToScreen(p, t), t);
      expect(back.x).toBeCloseTo(p.x);
      expect(back.y).toBeCloseTo(p.y);
    }
  });
});
