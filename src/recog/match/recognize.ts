import type { RawImage } from '../detect/pipeline';
import type { Quad } from '../detect/quad';
import type { Matcher, MatchResult } from './types';

/** Fingerprint ordering: a confident match first, then the lowest distance (from ga-scanner's verify.ts). */
export function better(a: MatchResult, b: MatchResult): boolean {
  if ((a.confidence === 'strong') !== (b.confidence === 'strong')) return a.confidence === 'strong';
  return (a.candidates[0]?.distance ?? Infinity) < (b.candidates[0]?.distance ?? Infinity);
}

export interface Recognition {
  result: MatchResult;
  /** The outline the result came from (frame pixels). */
  quad: Quad;
  /** The flattened card image it came from. */
  image: RawImage;
}

/** Match every candidate outline's image and keep the best (null when there were none). */
export function recognize(matcher: Matcher, quads: Quad[], images: RawImage[]): Recognition | null {
  let best: Recognition | null = null;
  images.forEach((image, i) => {
    const result = matcher.match(image);
    if (!best || better(result, best.result)) best = { result, quad: quads[i], image };
  });
  return best;
}
