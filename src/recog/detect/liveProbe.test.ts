/**
 * Probe real camera frames: click a grid of points over each card with each method and
 * report what comes out. PROBE_DIR=<folder of frame-*.png> PROBE_CARDS='x0,y0,x1,y1;...'
 * (card boxes, frame pixels). PROBE_OUT=<folder> draws each method's outlines.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { it } from 'vitest';
import { resolveCv } from './cvTypes';
import { locateCardQuads, locateCardQuadsByBorder, rawRegionReader } from './locate';
import { warpCard, type RawImage } from './pipeline';
import type { Quad } from './quad';
import { createPhashMatcher } from '../match/phashMatcher';
import { recognize } from '../match/recognize';

const DIR = process.env.PROBE_DIR ?? '';
it.skipIf(!existsSync(DIR))('probe live frames', async () => {
  const cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
  const matcher = createPhashMatcher(JSON.parse(readFileSync('public/index/cards-v1.json', 'utf8')));
  const boxes = (process.env.PROBE_CARDS ?? '').split(';').map((b) => b.split(',').map(Number));
  const lines: string[] = [];
  for (const f of readdirSync(DIR).filter((x) => /^frame-\d+\.png$/.test(x))) {
    const { data, info } = await sharp(`${DIR}/${f}`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const frame: RawImage = { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) as Uint8ClampedArray<ArrayBuffer>, width: info.width, height: info.height };
    const read = rawRegionReader(frame);
    const drawn: { q: Quad; c: string }[] = [];
    boxes.forEach(([x0, y0, x1, y1], bi) => {
      const tallies: Record<string, Record<string, number>> = {};
      for (let gy = 0; gy < 4; gy++)
        for (let gx = 0; gx < 5; gx++) {
          const p = { x: x0 + ((x1 - x0) * (gx + 0.5)) / 5, y: y0 + ((y1 - y0) * (gy + 0.5)) / 4 };
          const ident = (quads: Quad[]) => (quads.length ? recognize(matcher, quads, quads.map((q) => warpCard(cv, frame, q))) : null);
          const rank = (r: ReturnType<typeof ident>) => ({ strong: 2, possible: 1, none: 0 })[r?.result.confidence ?? 'none'];
          const classic = () => ident(locateCardQuads(cv, read, frame.width, frame.height, p));
          const border = () => ident(locateCardQuadsByBorder(read, frame.width, frame.height, p));
          for (const [m, fn] of [
            ['classic', classic],
            ['border', border],
            [
              'app',
              () => {
                const b = border();
                if (b?.result.confidence === 'strong') return b;
                const c = classic();
                return rank(c) > rank(b) ? c : b;
              },
            ],
          ] as const) {
            const rec = fn();
            const name = !rec ? '(no card)' : rec.result.confidence === 'none' ? '(unrecognised)' : `${rec.result.candidates[0].name} [${rec.result.confidence}]`;
            (tallies[m] ??= {})[name] = (tallies[m][name] ?? 0) + 1;
            if (rec && gx === 2 && gy === 1) drawn.push({ q: rec.quad, c: m === 'border' ? '#40ff60' : '#ff4040' });
          }
        }
      for (const m of Object.keys(tallies)) lines.push(`${f} card ${bi + 1} ${m.padEnd(8)} ${Object.entries(tallies[m]).map(([k, n]) => `${n}x ${k}`).join(' | ')}`);
    });
    if (process.env.PROBE_OUT) {
      const svg = `<svg width="${frame.width}" height="${frame.height}" xmlns="http://www.w3.org/2000/svg">${drawn.map((d) => `<polygon points="${d.q.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${d.c}" stroke-width="2"/>`).join('')}</svg>`;
      await sharp(`${DIR}/${f}`).composite([{ input: Buffer.from(svg) }]).toFile(`${process.env.PROBE_OUT}/${f}`);
    }
  }
  console.log('\n' + lines.join('\n'));
}, 600_000);
