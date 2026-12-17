/**
 * 64-bit DCT perceptual hash. Pure TypeScript with our own resize, so the Node
 * index builder and the browser produce identical hashes for identical pixels.
 */
import type { RawImage } from '../detect/pipeline';

/** A 64-bit hash as two unsigned 32-bit halves [hi, lo]. */
export type Hash64 = [number, number];

/** Region as fractions of the image: x, y, width, height in 0..1. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const N = 32; // resize target
const K = 8; // low-frequency block

/** Luma of a region, BT.601 weights. */
export function grayRegion(img: RawImage, r: Region = { x: 0, y: 0, w: 1, h: 1 }): { data: Float32Array; width: number; height: number } {
  const x0 = Math.round(r.x * img.width);
  const y0 = Math.round(r.y * img.height);
  const w = Math.max(1, Math.round(r.w * img.width));
  const h = Math.max(1, Math.round(r.h * img.height));
  const out = new Float32Array(w * h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    let i = ((y0 + y) * img.width + x0) * 4;
    for (let x = 0; x < w; x++, i += 4) out[y * w + x] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  return { data: out, width: w, height: h };
}

/** Box-filter downscale: each output pixel is the mean of the source pixels it covers. */
export function resizeArea(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const ya = Math.floor((y * sh) / dh);
    const yb = Math.max(ya + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const xa = Math.floor((x * sw) / dw);
      const xb = Math.max(xa + 1, Math.floor(((x + 1) * sw) / dw));
      let sum = 0;
      for (let yy = ya; yy < yb; yy++) for (let xx = xa; xx < xb; xx++) sum += src[yy * sw + xx];
      out[y * dw + x] = sum / ((yb - ya) * (xb - xa));
    }
  }
  return out;
}

const COS = (() => {
  const t = new Float64Array(K * N);
  for (let u = 0; u < K; u++) for (let x = 0; x < N; x++) t[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
  return t;
})();

/** The 8x8 lowest DCT-II coefficients of a 32x32 block (separable, unnormalized). */
function dctLow(px: Float32Array): Float64Array {
  const rows = new Float64Array(N * K); // rows[y*K+u]
  for (let y = 0; y < N; y++)
    for (let u = 0; u < K; u++) {
      let s = 0;
      for (let x = 0; x < N; x++) s += px[y * N + x] * COS[u * N + x];
      rows[y * K + u] = s;
    }
  const out = new Float64Array(K * K); // out[v*K+u]
  for (let v = 0; v < K; v++)
    for (let u = 0; u < K; u++) {
      let s = 0;
      for (let y = 0; y < N; y++) s += rows[y * K + u] * COS[v * N + y];
      out[v * K + u] = s;
    }
  return out;
}

/** pHash of a region: bit i is set when coefficient i is above the median (DC excluded from the median). */
export function phash(img: RawImage, region?: Region): Hash64 {
  const g = grayRegion(img, region);
  const coeffs = dctLow(resizeArea(g.data, g.width, g.height, N, N));
  const sorted = Array.from(coeffs.subarray(1)).sort((a, b) => a - b);
  const median = (sorted[31] + sorted[32]) / 2;
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 64; i++) {
    if (coeffs[i] > median) {
      if (i < 32) hi |= 1 << (31 - i);
      else lo |= 1 << (63 - i);
    }
  }
  return [hi >>> 0, lo >>> 0];
}

export function popcount32(n: number): number {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function hamming(a: Hash64, b: Hash64): number {
  return popcount32((a[0] ^ b[0]) >>> 0) + popcount32((a[1] ^ b[1]) >>> 0);
}

export function toHex(h: Hash64): string {
  return h[0].toString(16).padStart(8, '0') + h[1].toString(16).padStart(8, '0');
}

export function fromHex(s: string): Hash64 {
  return [parseInt(s.slice(0, 8), 16) >>> 0, parseInt(s.slice(8, 16), 16) >>> 0];
}

/** Rotate an RGBA image by 180° (a card scanned upside down). */
export function rotate180(img: RawImage): RawImage {
  const src = new Uint32Array(img.data.buffer, img.data.byteOffset, img.data.length / 4);
  const out = new Uint32Array(src.length);
  for (let i = 0, j = src.length - 1; i < src.length; i++, j--) out[i] = src[j];
  return { data: new Uint8ClampedArray(out.buffer), width: img.width, height: img.height };
}
