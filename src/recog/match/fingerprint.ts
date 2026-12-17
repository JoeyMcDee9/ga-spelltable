import type { RawImage } from '../detect/pipeline';
import { phash, type Hash64, type Region } from './phash';

/**
 * Card regions, as fractions of the full card (black border included, as in
 * both the API images and our 500x700 warps).
 * ART sits inside the illustration on standard frames and on full-art cards,
 * clear of the name bar and the text box.
 * FULL drops the outer border, where corner-detection error shows up most.
 */
export const ART: Region = { x: 0.08, y: 0.12, w: 0.84, h: 0.5 };
export const FULL: Region = { x: 0.04, y: 0.03, w: 0.92, h: 0.94 };

export interface Fingerprint {
  art: Hash64;
  full: Hash64;
}

/** Fingerprint version: bump when regions or hashing change, so caches rebuild. */
export const FINGERPRINT_VERSION = 'phash-v1';

/**
 * The printed black border, as a fraction of card width/height (21 px of 500x700).
 * On a dark surface the border is invisible and detection finds the coloured frame
 * inside it, so the capture is the card minus this border.
 */
export const BORDER = { x: 21 / 500, y: 21 / 700 };

/** Where a full-card region lands in a capture that lacks the black border. */
function insideBorder(r: Region): Region {
  const sx = 1 - 2 * BORDER.x;
  const sy = 1 - 2 * BORDER.y;
  const x = Math.max(0, (r.x - BORDER.x) / sx);
  const y = Math.max(0, (r.y - BORDER.y) / sy);
  return { x, y, w: Math.min(1 - x, r.w / sx), h: Math.min(1 - y, r.h / sy) };
}

export function fingerprint(card: RawImage): Fingerprint {
  return { art: phash(card, ART), full: phash(card, FULL) };
}

/** Fingerprint a capture that was cropped at the inner frame (black border missing). */
export function fingerprintInsideBorder(card: RawImage): Fingerprint {
  return { art: phash(card, insideBorder(ART)), full: phash(card, insideBorder(FULL)) };
}
