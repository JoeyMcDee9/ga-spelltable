/**
 * End to end on real card art: real official images (from a ga-scanner image cache) placed,
 * rotated, on a 1280x720 table, as a webcam sees them. Clicking each must identify it.
 * Skipped when the cache isn't there.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveCv, type CV } from './detect/cvTypes';
import { locateCardQuads, rawRegionReader } from './detect/locate';
import { warpCard, type RawImage } from './detect/pipeline';
import { createPhashMatcher } from './match/phashMatcher';
import { recognize } from './match/recognize';
import type { CardIndexFile, Matcher } from './match/types';

const CACHE = 'C:/dev/ga-scanner/cache/images';
const run = existsSync(CACHE) ? describe : describe.skip;

let cv: CV;
let matcher: Matcher;
let index: CardIndexFile;
// Card placements: centre, card height in px, rotation (deg).
const spots = [
  { x: 220, y: 200, h: 220, rot: 0 },
  { x: 560, y: 430, h: 190, rot: 8 },
  { x: 880, y: 250, h: 170, rot: -15 },
  { x: 1120, y: 520, h: 200, rot: 90 },
  { x: 300, y: 560, h: 150, rot: 180 },
  { x: 1150, y: 110, h: 120, rot: 5 },
  { x: 700, y: 110, h: 100, rot: -4 },
];
let frame: RawImage;
let placed: { e: string; name: string; x: number; y: number }[];

run('click-to-identify on real cards', () => {
  beforeAll(async () => {
    cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
    index = JSON.parse(readFileSync('public/index/cards-v1.json', 'utf8'));
    matcher = createPhashMatcher(index);
    // Spread-out, deterministic picks of front faces with a cached image.
    const fronts = index.entries.filter((e) => !e.side && existsSync(`${CACHE}/${e.e}.jpg`));
    const picks = spots.map((_, i) => fronts[Math.floor(((i + 0.37) / spots.length) * fronts.length)]);
    const layers = await Promise.all(
      picks.map(async (e, i) => {
        const s = spots[i];
        const w = Math.round((s.h * 63) / 88);
        // sharp rotates before resizing within one pipeline: resize first, separately.
        const sized = await sharp(`${CACHE}/${e.e}.jpg`).resize(w, s.h, { fit: "fill" }).png().toBuffer();
        const buf = await sharp(sized).rotate(s.rot, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        const m = await sharp(buf).metadata();
        return { input: buf, left: Math.round(s.x - m.width! / 2), top: Math.round(s.y - m.height! / 2) };
      }),
    );
    const { data, info } = await sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 62, g: 74, b: 58 } } })
      .composite(layers)
      .blur(0.8)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    frame = { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
    if (process.env.DUMP) await sharp(Buffer.from(frame.data.buffer), { raw: { width: 1280, height: 720, channels: 4 } }).png().toFile(process.env.DUMP);
    placed = picks.map((e, i) => ({ e: e.e, name: e.n, x: spots[i].x, y: spots[i].y }));
  }, 120_000);

  spots.forEach((_, i) => {
    it(`identifies card ${i}`, () => {
      const p = placed[i];
      const quads = locateCardQuads(cv, rawRegionReader(frame), frame.width, frame.height, { x: p.x + 10, y: p.y - 15 });
      expect(quads.length).toBeGreaterThan(0);
      const rec = recognize(matcher, quads, quads.map((q) => warpCard(cv, frame, q)))!;
      const top = rec.result.candidates[0];
      expect(top.name).toBe(p.name);
      expect(rec.result.confidence).not.toBe('none');
    });
  });
});
