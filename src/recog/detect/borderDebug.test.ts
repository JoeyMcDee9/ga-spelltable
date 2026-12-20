import { existsSync } from 'node:fs';
import sharp from 'sharp';
import { it } from 'vitest';
import { brightness, findCardByBorder, type BorderSearchDebug } from './borderSearch';

const F = process.env.PHOTO ?? '';
it.skipIf(!existsSync(F))('debug a photo', async () => {
  const { data, info } = await sharp(F).resize(Number(process.env.SIDE ?? 960), Number(process.env.SIDE ?? 960), { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
  const p = { x: Number(process.env.PX ?? img.width / 2), y: Number(process.env.PY ?? img.height / 2) };
  const dbg = {} as BorderSearchDebug;
  const quads = findCardByBorder(img as never, p, {}, dbg);
  const v = brightness(img as never);
  const hist = new Array(8).fill(0);
  for (let i = 0; i < v.length; i += 7) hist[Math.min(7, Math.floor(v[i] / 32))]++;
  for (const c of (dbg.candidates ?? []).sort((a, b) => b.score - a.score).slice(0, 12)) console.log('CAND', c.sides, c.score.toFixed(3), c.q.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(' '));
  console.log(JSON.stringify({ size: [img.width, img.height], steps: dbg.steps?.length, lines: dbg.lines?.length, tried: dbg.tried, quads: quads.length, hist }));
  const svg = `<svg width="${img.width}" height="${img.height}" xmlns="http://www.w3.org/2000/svg">${(dbg.steps ?? []).map((s) => `<circle cx="${s.x}" cy="${s.y}" r="1.5" fill="#ff0"/>`).join('')}${(dbg.lines ?? []).map(([a, b]) => `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#f0f" stroke-width="1"/>`).join('')}${quads.map((q, i) => `<polygon points="${q.map((c) => `${c.x},${c.y}`).join(' ')}" fill="none" stroke="${i ? '#0af' : '#0f0'}" stroke-width="2"/>`).join('')}</svg>`;
  await sharp(F).resize(img.width, img.height).composite([{ input: Buffer.from(svg) }]).jpeg().toFile(process.env.OUT ?? 'debug.jpg');
});
