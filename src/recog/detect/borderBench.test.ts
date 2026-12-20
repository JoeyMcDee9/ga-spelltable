/**
 * Benchmark: the current click-to-scan detector (locate.ts) against the black-border search
 * (borderSearch.ts), on webcam-like tables made from real card images under a range of
 * conditions, plus any real photos. Run with:  BENCH=1 npx vitest run borderBench
 * (needs ga-scanner's image cache). DUMP=<folder> also saves each scene with both results drawn.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { resolveCv, type CV } from './cvTypes';
import { locateCardQuads, locateCardQuadsByBorder, rawRegionReader } from './locate';
import { warpCard, type RawImage } from './pipeline';
import { maxCornerShift, orderCorners, type Quad } from './quad';
import { createPhashMatcher } from '../match/phashMatcher';
import { recognize } from '../match/recognize';
import type { CardIndexFile, Matcher } from '../match/types';
import type { Point } from '../geometry';

const CACHE = 'C:/dev/ga-scanner/cache/images';
const PHOTOS = 'C:/dev/ga-scanner/test/fixtures/photos';
const run = process.env.BENCH && existsSync(CACHE) ? describe : describe.skip;
const W = 1280;
const H = 720;

/** Deterministic random numbers. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

type Background = 'felt' | 'wood' | 'white' | 'dark' | 'busy';
interface Scenario {
  name: string;
  bg: Background;
  /** Card heights (px) range. */
  size?: [number, number];
  /** Corner jitter as a share of card height (camera tilt). */
  tilt?: number;
  tint?: [number, number, number];
  dim?: number;
  glare?: boolean;
  finger?: boolean;
  blur?: number;
}

const SCENARIOS: Scenario[] = [
  { name: 'green playmat', bg: 'felt' },
  { name: 'tilted camera', bg: 'felt', tilt: 0.07 },
  { name: 'wood table', bg: 'wood' },
  { name: 'white table', bg: 'white' },
  { name: 'black playmat', bg: 'dark' },
  { name: 'busy art playmat', bg: 'busy' },
  { name: 'blue light', bg: 'white', tint: [0.25, 0.3, 1] },
  { name: 'dim room', bg: 'felt', dim: 0.45 },
  { name: 'glare', bg: 'felt', glare: true },
  { name: 'finger on edge', bg: 'wood', finger: true },
  { name: 'out of focus', bg: 'felt', blur: 1.6 },
  { name: 'small cards', bg: 'felt', size: [85, 115] },
];

interface Placed {
  name: string;
  quad: Quad;
  h: number;
}

const toRaw = (data: Buffer | Uint8Array, width: number, height: number): RawImage => ({
  data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) as Uint8ClampedArray<ArrayBuffer>,
  width,
  height,
});

async function loadRgba(file: string, w: number, h: number): Promise<RawImage> {
  const { data, info } = await sharp(file).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = toRaw(data, info.width, info.height);
  // Rounded corners, as on a real card.
  const r = Math.round(w * 0.045);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cx = x < r ? r : x >= w - r ? w - 1 - r : x;
      const cy = y < r ? r : y >= h - r ? h - 1 - r : y;
      if (Math.hypot(x - cx, y - cy) > r) img.data[(y * w + x) * 4 + 3] = 0;
    }
  return img;
}

function background(kind: Background, rand: () => number, busyArt: RawImage | null): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const n = (rand() - 0.5) * 14;
      let c: [number, number, number];
      if (kind === 'felt') c = [62, 74, 58];
      else if (kind === 'wood') {
        const g = 20 * Math.sin(y / 9 + Math.sin(x / 60) * 2) + 10 * Math.sin(y / 2.7);
        c = [140 + g, 98 + g * 0.8, 62 + g * 0.5];
      } else if (kind === 'white') c = [214, 212, 206];
      else if (kind === 'dark') c = [24, 24, 28];
      else {
        const a = busyArt!;
        const j = ((y % a.height) * a.width + (x % a.width)) * 4;
        c = [a.data[j] * 0.8, a.data[j + 1] * 0.8, a.data[j + 2] * 0.8];
      }
      px[i] = c[0] + n;
      px[i + 1] = c[1] + n;
      px[i + 2] = c[2] + n;
      px[i + 3] = 255;
    }
  return px;
}

/** Paste a card image onto the frame through a perspective map to `quad` (TL, TR, BR, BL). */
function paste(cv: CV, frame: Uint8ClampedArray, card: RawImage, quad: Quad) {
  const src = cv.matFromImageData(card);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, card.width, 0, card.width, card.height, 0, card.height]);
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p.x, p.y]));
  const M = cv.getPerspectiveTransform(from, to);
  const dst = new cv.Mat();
  cv.warpPerspective(src, dst, M, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
  const d = dst.data as Uint8Array;
  for (let i = 0; i < W * H * 4; i += 4) {
    const a = d[i + 3] / 255;
    if (!a) continue;
    for (let c = 0; c < 3; c++) frame[i + c] = frame[i + c] * (1 - a) + d[i + c] * a;
  }
  [src, from, to, M, dst].forEach((m) => m.delete());
}

async function makeScene(cv: CV, sc: Scenario, seed: number, fronts: { e: string; n: string }[]): Promise<{ frame: RawImage; cards: Placed[] }> {
  const rand = rng(seed);
  const busy = sc.bg === 'busy' ? await loadRgba(`${CACHE}/${fronts[Math.floor(rand() * fronts.length)].e}.jpg`, 420, 590) : null;
  const px = background(sc.bg, rand, busy);
  const [hMin, hMax] = sc.size ?? [140, 250];
  // A 3x2 grid of spots with jitter keeps cards apart (a little overlap is allowed).
  const cards: Placed[] = [];
  const spots = [0, 1, 2, 3, 4, 5].map((i) => ({ x: (W / 3) * ((i % 3) + 0.5), y: (H / 2) * (Math.floor(i / 3) + 0.5) }));
  for (const spot of spots.slice(0, 5)) {
    const pick = fronts[Math.floor(rand() * fronts.length)];
    const h = hMin + rand() * (hMax - hMin);
    const w = (h * 63) / 88;
    const rot = (rand() - 0.5) * 70 * (Math.PI / 180) + (rand() < 0.2 ? Math.PI / 2 : 0);
    const cx = spot.x + (rand() - 0.5) * 60;
    const cy = spot.y + (rand() - 0.5) * 40;
    const base = [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ].map(([x, y]) => ({ x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) }));
    const t = (sc.tilt ?? 0.01) * h;
    const quad = base.map((p) => ({ x: p.x + (rand() - 0.5) * 2 * t, y: p.y + (rand() - 0.5) * 2 * t })) as Quad;
    const art = await loadRgba(`${CACHE}/${pick.e}.jpg`, 315, 440);
    paste(cv, px, art, quad);
    cards.push({ name: pick.n, quad: orderCorners(quad), h });
  }
  // Lighting and camera effects.
  const glare = sc.glare ? { x: cards[1].quad[0].x + 30, y: cards[1].quad[0].y + 40, r: 70 } : null;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        let val = px[i + c];
        if (sc.tint) val *= sc.tint[c];
        if (sc.dim) val *= sc.dim;
        if (glare) val += 230 * Math.exp(-((x - glare.x) ** 2 + (y - glare.y) ** 2) / (2 * glare.r ** 2));
        px[i + c] = val;
      }
    }
  if (sc.finger) {
    // A fingertip over the right-hand edge of each card.
    for (const c of cards) {
      const a = c.quad[1];
      const b = c.quad[2];
      const fx = (a.x + b.x) / 2;
      const fy = (a.y + b.y) / 2;
      const r = c.h * 0.12;
      for (let y = Math.floor(fy - r * 1.6); y < fy + r * 1.6; y++)
        for (let x = Math.floor(fx - r); x < fx + r * 3; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (((x - fx - r) / (r * 2)) ** 2 + ((y - fy) / (r * 1.4)) ** 2 > 1) continue;
          const i = (y * W + x) * 4;
          px[i] = 214;
          px[i + 1] = 160;
          px[i + 2] = 130;
        }
    }
  }
  let buf = Buffer.from(px.buffer);
  const pipe = sharp(buf, { raw: { width: W, height: H, channels: 4 } }).blur(sc.blur ?? 0.7);
  // Webcam-ish: through a JPEG once.
  const jpg = await pipe.jpeg({ quality: 80 }).toBuffer();
  const { data } = await sharp(jpg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  buf = data;
  return { frame: toRaw(buf, W, H), cards };
}

/** Points to click on a card: centre, and one off-centre (towards a corner, on the art). */
function clicks(q: Quad): Point[] {
  const at = (u: number, v: number) => {
    const top = { x: q[0].x + (q[1].x - q[0].x) * u, y: q[0].y + (q[1].y - q[0].y) * u };
    const bot = { x: q[3].x + (q[2].x - q[3].x) * u, y: q[3].y + (q[2].y - q[3].y) * u };
    return { x: top.x + (bot.x - top.x) * v, y: top.y + (bot.y - top.y) * v };
  };
  return [at(0.5, 0.5), at(0.3, 0.3)];
}

interface Tally {
  found: number;
  right: number;
  ms: number;
  n: number;
}
const tally = (): Tally => ({ found: 0, right: 0, ms: 0, n: 0 });

run('detector benchmark: current vs black-border search', () => {
  it('runs', async () => {
    const cv = await resolveCv(createRequire(import.meta.url)('@techstark/opencv-js'));
    const index: CardIndexFile = JSON.parse(readFileSync('public/index/cards-v1.json', 'utf8'));
    const matcher: Matcher = createPhashMatcher(index);
    const fronts = index.entries.filter((e) => !e.side && existsSync(`${CACHE}/${e.e}.jpg`)).map((e) => ({ e: e.e, n: e.n }));
    const dump = process.env.DUMP;
    if (dump) mkdirSync(dump, { recursive: true });

    const identify = (f: RawImage, quads: Quad[]) => (quads.length ? recognize(matcher, quads, quads.map((q) => warpCard(cv, f, q))) : null);
    const current = (f: RawImage, p: Point) => locateCardQuads(cv, rawRegionReader(f), f.width, f.height, p);
    const border = (f: RawImage, p: Point) => locateCardQuadsByBorder(rawRegionReader(f), f.width, f.height, p);
    let fallbacks = 0;
    const methods = {
      current: (f: RawImage, p: Point) => {
        const quads = current(f, p);
        return { quads, rec: identify(f, quads) };
      },
      border: (f: RawImage, p: Point) => {
        const quads = border(f, p);
        return { quads, rec: identify(f, quads) };
      },
      // As the app does: border search first; unless it names the card with confidence,
      // the current detector too, keeping the more certain answer.
      hybrid: (f: RawImage, p: Point) => {
        const quads = border(f, p);
        const rec = identify(f, quads);
        if (rec?.result.confidence === 'strong') return { quads, rec };
        fallbacks++;
        const q2 = current(f, p);
        const rec2 = identify(f, q2);
        const rank = (r: typeof rec) => ({ strong: 2, possible: 1, none: 0 })[r?.result.confidence ?? 'none'];
        return rank(rec2) > rank(rec) ? { quads: q2, rec: rec2 } : { quads, rec };
      },
    };
    type M = keyof typeof methods;
    const rows: string[] = [];
    const all: Record<M, Tally> = { current: tally(), border: tally(), hybrid: tally() };

    let seed = 7;
    for (const sc of SCENARIOS) {
      const per: Record<M, Tally> = { current: tally(), border: tally(), hybrid: tally() };
      for (let rep = 0; rep < 2; rep++) {
        const { frame, cards } = await makeScene(cv, sc, seed++ * 7919, fronts);
        const drawn: Record<M, Quad[]> = { current: [], border: [], hybrid: [] };
        for (const card of cards)
          for (const p of clicks(card.quad)) {
            for (const m of Object.keys(methods) as M[]) {
              const t0 = performance.now();
              const { quads, rec } = methods[m](frame, p);
              const ms = performance.now() - t0;
              const ok = quads.length > 0 && maxCornerShift(orderCorners(quads[0]), card.quad) < 0.05 * card.h;
              const right = !!rec && rec.result.confidence !== 'none' && rec.result.candidates[0]?.name === card.name;
              for (const t of [per[m], all[m]]) {
                t.n++;
                t.ms += ms;
                if (ok) t.found++;
                if (right) t.right++;
              }
              if (quads[0]) drawn[m].push(quads[0]);
            }
          }
        if (dump) await drawScene(frame, cards, drawn, `${dump}/${sc.name.replace(/\s+/g, '-')}-${rep}.jpg`);
      }
      rows.push(row(sc.name, per));
    }
    rows.push(row('ALL', all));

    // Real photos: a click in the middle; did the right card come out?
    const photoRows: string[] = [];
    if (existsSync(PHOTOS))
      for (const f of readdirSync(PHOTOS).filter((x) => /\.(jpe?g|png|webp)$/i.test(x))) {
        const name = f.replace(/\s*\(.*?\)\s*/g, '').replace(/\.\w+$/, '').trim();
        const { data, info } = await sharp(`${PHOTOS}/${f}`).resize(1280, 1280, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const img = toRaw(data, info.width, info.height);
        const res = (Object.keys(methods) as M[]).map((m) => {
          const { rec } = methods[m](img, { x: img.width / 2, y: img.height / 2 });
          const top = rec?.result.candidates[0]?.name ?? '(nothing)';
          return `${m}: ${top.toLowerCase() === name.toLowerCase() ? 'right' : 'WRONG'} (${top})`;
        });
        photoRows.push(`  ${f}: ${res.join(' | ')}`);
      }

    console.log(
      [
        '',
        'Clicks per row: 20 (5 cards x 2 clicks x 2 tables). found = right outline (corners within 5% of card height); right = right card named; ms includes identifying',
        `${'scenario'.padEnd(20)} ${'current: found  right   ms'.padEnd(30)} ${'border: found  right   ms'.padEnd(30)} hybrid: found  right   ms`,
        ...rows,
        '',
        `Hybrid fell back to the current detector on ${fallbacks} of ${all.hybrid.n + (photoRows.length || 0)} clicks.`,
        '',
        'Real photos:',
        ...(photoRows.length ? photoRows : ['  (none)']),
      ].join('\n'),
    );
    expect(all.border.n).toBeGreaterThan(0);
  }, 900_000);
});

function row(name: string, t: Record<'current' | 'border' | 'hybrid', Tally>): string {
  const cell = (x: Tally) => `${pct(x.found, x.n)}  ${pct(x.right, x.n)}  ${String(Math.round(x.ms / x.n)).padStart(4)}`;
  return `${name.padEnd(20)} ${cell(t.current).padEnd(30)} ${cell(t.border).padEnd(30)} ${cell(t.hybrid)}`;
}
const pct = (a: number, n: number) => `${String(Math.round((100 * a) / n)).padStart(5)}%`;

async function drawScene(frame: RawImage, cards: Placed[], drawn: Record<'current' | 'border' | 'hybrid', Quad[]>, file: string) {
  const poly = (q: Quad, colour: string, wdt: number) => `<polygon points="${q.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="${wdt}"/>`;
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${cards.map((c) => poly(c.quad, '#ffffff', 1)).join('')}${drawn.current.map((q) => poly(q, '#ff4040', 2)).join('')}${drawn.border.map((q) => poly(q, '#40ff60', 2)).join('')}</svg>`;
  await sharp(Buffer.from(frame.data.buffer), { raw: { width: W, height: H, channels: 4 } })
    .composite([{ input: Buffer.from(svg) }])
    .jpeg()
    .toFile(file);
}
