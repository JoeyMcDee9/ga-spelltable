import type { RawImage } from './pipeline';

/**
 * Digital gain ("digital ISO"): multiply RGB by `gain` in place, clipping at 255.
 * Alpha is left alone. Matches CSS `filter: brightness(gain)` on the preview.
 */
export function applyGain(img: RawImage, gain: number): RawImage {
  if (gain === 1) return img;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] * gain; // Uint8ClampedArray rounds and clamps
    d[i + 1] = d[i + 1] * gain;
    d[i + 2] = d[i + 2] * gain;
  }
  return img;
}

/**
 * The gain, capped so the image's bright parts don't clip to white: for detecting and
 * matching (not the preview). Clipping erases detail that's there, for example a card's
 * black border against a white holder under saturated blue light, where one channel is
 * already near full scale. Never below 1: this only ever limits the boost.
 */
export function safeGain(img: RawImage, gain: number): number {
  if (gain <= 1) return gain;
  // 99.9th percentile of each pixel's brightest channel, over a sample of pixels.
  const hist = new Uint32Array(256);
  const d = img.data;
  const step = 4 * Math.max(1, Math.floor(d.length / 4 / 20000));
  let n = 0;
  for (let i = 0; i < d.length; i += step) {
    hist[Math.max(d[i], d[i + 1], d[i + 2])]++;
    n++;
  }
  let above = 0;
  let p = 255;
  for (; p > 0; p--) {
    above += hist[p];
    if (above > n * 0.001) break;
  }
  return Math.max(1, Math.min(gain, 250 / Math.max(1, p)));
}

/** applyGain with the gain capped by safeGain. */
export function applySafeGain(img: RawImage, gain: number): RawImage {
  return applyGain(img, safeGain(img, gain));
}
