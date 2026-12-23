import type { CardMeta, CardMetaFile } from '../data/cardMeta';
import { buildCardSearch, normalize } from '../data/cardSearch';
import type { IndexEntry } from '../recog/match/types';
import type { DeckEntry, PlayableDeck } from './table';

/**
 * Deck lists in, as ga-scanner reads them: Omnidex text (shoutatyourdecks.com, ga-scanner's
 * "Copy deck list"), or any "<count> <name>" list ("4x Name" too).
 */

export interface CardLookup {
  /** Normalised name → card key (front faces preferred). */
  byName: Map<string, string>;
  /** Card key → the printing to show. */
  printing: Map<string, IndexEntry>;
  /** Edition id → printing. */
  byEdition: Map<string, IndexEntry>;
  meta: CardMetaFile;
}

export function buildLookup(entries: IndexEntry[], meta: CardMetaFile): CardLookup {
  const printing = new Map(buildCardSearch(entries).map((i) => [i.key, i.entry]));
  const byName = new Map<string, string>();
  for (const [key, e] of printing) {
    const k = normalize(e.n);
    if (!byName.has(k) || byName.get(k)!.endsWith(':back')) byName.set(k, key);
  }
  return { byName, printing, byEdition: new Map(entries.map((e) => [e.e, e])), meta };
}

const MATERIAL_TYPES = ['CHAMPION', 'REGALIA', 'MASTERY'];
const NOT_DECK_TYPES = ['TOKEN', 'STATUS'];

/** Where a card goes: material deck (champions, regalia, masteries), main deck, sideboard (songs), or not in a deck (tokens). */
export function homeZone(m: CardMeta | undefined): 'material' | 'main' | 'side' | null {
  if (!m) return 'main';
  if (m.ty.some((t) => NOT_DECK_TYPES.includes(t))) return null;
  if (m.ty.includes('UNLOCKABLE')) return 'side';
  return m.ty.some((t) => MATERIAL_TYPES.includes(t)) ? 'material' : 'main';
}

export interface ParsedDeck extends PlayableDeck {
  side: DeckEntry[];
  /** Lines naming no known card. */
  unknown: string[];
  /** A name from a "Deck name:" line or the first "# " heading that isn't a zone, if any. */
  name: string | null;
}

function add(list: DeckEntry[], key: string, edition: string, qty: number): DeckEntry[] {
  const i = list.findIndex((c) => c.key === key);
  return i < 0 ? [...list, { key, edition, qty }] : list.map((c, j) => (j === i ? { ...c, qty: c.qty + qty } : c));
}

/**
 * Read a deck list. Headings with "material", "main" or "side" in them choose the zone;
 * without one, each card goes to its usual zone (champions and regalia to the material deck).
 */
export function parseDeckList(text: string, lookup: CardLookup): ParsedDeck {
  const out: ParsedDeck = { material: [], main: [], side: [], unknown: [], name: null };
  let zone: 'material' | 'main' | 'side' | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const named = line.match(/^(?:deck\s*name|name)\s*:\s*(.+)$/i);
    if (named) {
      out.name ??= named[1].trim();
      continue;
    }
    const head = line.replace(/^[#/\s]+/, '').toLowerCase();
    if (line.startsWith('#') || /^(material|main|side)[\w\s]*:?$/i.test(line)) {
      const z = head.includes('material') ? 'material' : head.includes('side') ? 'side' : head.includes('main') ? 'main' : null;
      if (z) zone = z;
      else if (line.startsWith('#') && !out.name && head) out.name = line.replace(/^#+\s*/, '');
      continue;
    }
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    const qty = m ? Number(m[1]) : 1;
    const nm = (m ? m[2] : line).replace(/\s*\([^)]*\)\s*$/, '').trim();
    const key = lookup.byName.get(normalize(nm));
    const entry = key ? lookup.printing.get(key) : undefined;
    if (!key || !entry || qty < 1 || qty > 99) {
      out.unknown.push(line);
      continue;
    }
    const z = zone ?? homeZone(lookup.meta.cards[key]) ?? 'main';
    out[z] = add(out[z], key, entry.e, qty);
  }
  return out;
}

export const deckSize = (list: DeckEntry[]) => list.reduce((n, c) => n + c.qty, 0);

export type DeckPart = 'material' | 'main' | 'side';

/** A deck as it will be played: the material and main decks, and the sideboard beside them. */
export interface DeckSetup extends PlayableDeck {
  side: DeckEntry[];
}

/**
 * A saved deck's three parts. Decks saved before sideboards were kept have no `side`: theirs
 * is read again from the list they were imported from.
 */
export function deckSetup(deck: PlayableDeck & { side?: DeckEntry[]; text: string }, lookup: CardLookup): DeckSetup {
  return { material: deck.material, main: deck.main, side: deck.side ?? parseDeckList(deck.text, lookup).side };
}

/** The deck exactly as its list was imported, for undoing every swap. */
export function setupFromList(text: string, lookup: CardLookup): DeckSetup {
  const { material, main, side } = parseDeckList(text, lookup);
  return { material, main, side };
}

/** Where a card from the sideboard goes in the deck: champions, regalia and masteries to the material deck, the rest to the main deck. */
export const deckPartFor = (m: CardMeta | undefined): 'material' | 'main' => (homeZone(m) === 'material' ? 'material' : 'main');

/** Moves `n` copies of a card (all of them if it has fewer) from one part of the deck to another. */
export function moveCopies(d: DeckSetup, key: string, from: DeckPart, to: DeckPart, n = 1): DeckSetup {
  const have = d[from].find((c) => c.key === key);
  if (!have || from === to || n < 1) return d;
  const k = Math.min(n, have.qty);
  const left = d[from].flatMap((c) => (c.key !== key ? [c] : c.qty > k ? [{ ...c, qty: c.qty - k }] : []));
  return { ...d, [from]: left, [to]: add(d[to], key, have.edition, k) };
}
