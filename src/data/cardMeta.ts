/**
 * Card details (public/index/cards-meta-v1.json, built by ga-scanner's build-card-meta from
 * the Grand Archive API). Keyed by card id, or "<id>:back" for the back face of a flip card.
 */
export interface CardMeta {
  /** Elements (usually one): "FIRE", "NORM"... */
  el: string[];
  /** Classes: "WARRIOR", "MAGE"... */
  cl: string[];
  /** Types: "CHAMPION", "ACTION", "ALLY"... */
  ty: string[];
  /** Subtypes. */
  st: string[];
  /** Memory cost, reserve cost (null when the card has none). */
  cm: number | null;
  cr: number | null;
  lv: number | null;
  pw: number | null;
  li: number | null;
  du: number | null;
  /** Rules text (plain). */
  tx: string;
  lg?: Record<string, number>;
}

export interface CardMetaFile {
  version: 1;
  builtAt: string;
  cards: Record<string, CardMeta>;
  sets: Record<string, { name: string; released: string | null }>;
}

export const META_URL = `${import.meta.env.BASE_URL}index/cards-meta-v1.json`;

let pending: Promise<CardMetaFile> | null = null;
export function loadCardMeta(): Promise<CardMetaFile> {
  return (pending ??= fetch(META_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Card details missing (${r.status}). Run "npm run sync-data".`);
      return r.json() as Promise<CardMetaFile>;
    })
    .catch((e) => {
      pending = null;
      throw e;
    }));
}

/** "WARRIOR" -> "Warrior". */
export const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
