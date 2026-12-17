import { createPhashMatcher } from './phashMatcher';
import type { CardIndexFile, Matcher } from './types';

export const INDEX_URL = `${import.meta.env.BASE_URL}index/cards-v1.json`;
/** Card images are shown from the official API, not bundled. */
export const IMAGE_HOST = 'https://api.gatcg.com';

let indexPending: Promise<CardIndexFile> | null = null;
let pending: Promise<Matcher> | null = null;

/** The card index (public/index/cards-v1.json), fetched once. Also used for name search. */
export function getCardIndex(): Promise<CardIndexFile> {
  return (indexPending ??= (async () => {
    const res = await fetch(INDEX_URL);
    if (!res.ok) throw new Error(`Card index missing (${res.status}). Run "npm run sync-data".`);
    return (await res.json()) as CardIndexFile;
  })().catch((err) => {
    indexPending = null; // allow a retry
    throw err;
  }));
}

/** Build the fingerprint matcher from the card index, once. */
export function getMatcher(): Promise<Matcher> {
  return (pending ??= (async () => {
    const index = await getCardIndex();
    if (index.algo !== 'phash-v1') throw new Error(`Unsupported index algorithm "${index.algo}"`);
    return createPhashMatcher(index);
  })().catch((err) => {
    pending = null; // allow a retry
    throw err;
  }));
}
