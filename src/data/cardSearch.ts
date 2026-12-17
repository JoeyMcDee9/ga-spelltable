import type { IndexEntry } from '../recog/match/types';

/** One searchable card: a card (or a flip card's back face) with the printing to show for it. */
export interface SearchItem {
  /** Card key, same as the sidebar uses: card id, or "<id>:back". */
  key: string;
  entry: IndexEntry;
  norm: string;
  words: string[];
}

/** Lower case, accents removed, punctuation turned into spaces: "Lorraine, Blademaster" → "lorraine blademaster". */
export function normalize(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** One item per card. The printing shown is the first English one in the index (else the first of any language). */
export function buildCardSearch(entries: IndexEntry[]): SearchItem[] {
  const byKey = new Map<string, IndexEntry>();
  for (const e of entries) {
    const key = e.side ? `${e.c}:back` : e.c;
    const have = byKey.get(key);
    if (!have || (have.lang !== 'EN' && e.lang === 'EN')) byKey.set(key, e);
  }
  return [...byKey].map(([key, entry]) => {
    const norm = normalize(entry.n);
    return { key, entry, norm, words: norm.split(' ') };
  });
}

/**
 * Cards whose name matches `query`, best first: exact name, then names starting with it,
 * then a word starting with it, then every typed word starting some word of the name
 * ("spi fire" finds Spirit of Fire), then the text anywhere in the name.
 */
export function searchCards(items: SearchItem[], query: string, limit = 12): SearchItem[] {
  const q = normalize(query);
  if (!q) return [];
  const qWords = q.split(' ');
  const scored: { item: SearchItem; score: number }[] = [];
  for (const item of items) {
    let score: number;
    if (item.norm === q) score = 0;
    else if (item.norm.startsWith(q)) score = 1;
    else if (item.words.some((w) => w.startsWith(q))) score = 2;
    else if (qWords.every((qw) => item.words.some((w) => w.startsWith(qw)))) score = 3;
    else if (item.norm.includes(q)) score = 4;
    else continue;
    scored.push({ item, score });
  }
  scored.sort((a, b) => a.score - b.score || a.item.norm.length - b.item.norm.length || a.item.norm.localeCompare(b.item.norm));
  return scored.slice(0, limit).map((s) => s.item);
}
