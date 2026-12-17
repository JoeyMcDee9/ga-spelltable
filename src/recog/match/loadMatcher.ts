import { createPhashMatcher } from './phashMatcher';
import type { CardIndexFile, Matcher } from './types';

export const INDEX_URL = `${import.meta.env.BASE_URL}index/cards-v1.json`;
/** Card images are shown from the official API, not bundled. */
export const IMAGE_HOST = 'https://api.gatcg.com';

let pending: Promise<Matcher> | null = null;

/** Load the card index (public/index/cards-v1.json) once and build the fingerprint matcher. */
export function getMatcher(): Promise<Matcher> {
  return (pending ??= (async () => {
    const res = await fetch(INDEX_URL);
    if (!res.ok) throw new Error(`Card index missing (${res.status}). Run "npm run sync-data".`);
    const index = (await res.json()) as CardIndexFile;
    if (index.algo !== 'phash-v1') throw new Error(`Unsupported index algorithm "${index.algo}"`);
    return createPhashMatcher(index);
  })().catch((err) => {
    pending = null; // allow a retry
    throw err;
  }));
}
