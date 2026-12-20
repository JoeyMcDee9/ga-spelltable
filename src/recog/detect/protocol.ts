import type { RawImage } from './pipeline';
import type { Quad } from './quad';
import type { Point } from '../geometry';

/**
 * How to find the card under a click. 'classic': outlines from edges and contours (locate.ts).
 * 'border': the black-border search (borderSearch.ts), falling back to classic when it finds
 * nothing.
 */
export type DetectMethod = 'classic' | 'border';

export type ToWorker =
  /** Find the card outlines under `point` (frame pixels) and flatten each to a 500x700 card image. */
  { type: 'locate'; id: number; frame: ImageBitmap; point: Point; method: DetectMethod };

export type FromWorker =
  | { type: 'ready'; ms: number }
  | { type: 'error'; id?: number; message: string }
  | { type: 'locate'; id: number; quads: Quad[]; images: RawImage[]; ms: number; method: DetectMethod };
