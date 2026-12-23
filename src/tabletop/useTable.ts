import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCardMeta } from '../data/cardMeta';
import { getCardIndex } from '../recog/match/loadMatcher';
import { buildLookup, type CardLookup } from './deckList';
import { applyTable, cleanSide, emptySide, freeSpot, isTableSide, newCardId, setupGame, type DeckEntry, type PlayableDeck, type TableAction, type TableSide } from './table';

/** A deck saved on this PC. */
export interface SavedDeck extends PlayableDeck {
  id: string;
  name: string;
  /** The list as it was imported, for editing it again. */
  text: string;
  /** The sideboard: kept with the deck, off the table, for swapping cards in before a game. Missing in decks saved before it was kept. */
  side?: DeckEntry[];
}

const DECKS_KEY = 'archived-historia.decks';
const TABLE_KEY = 'archived-historia.table';
const SLEEVE_KEY = 'archived-historia.sleeve';
/** How many moves can be undone. */
const UNDO_STEPS = 100;

function load<T>(key: string, check: (v: unknown) => v is T, fallback: T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return check(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
const isDecks = (v: unknown): v is SavedDeck[] =>
  Array.isArray(v) && v.every((d) => d && typeof d.id === 'string' && typeof d.name === 'string' && Array.isArray(d.main) && Array.isArray(d.material) && (d.side === undefined || Array.isArray(d.side)));
const isSaved = (v: unknown): v is { deckId: string | null; side: TableSide } =>
  !!v && typeof v === 'object' && isTableSide((v as { side: unknown }).side);

/** Card data for the tabletop: names for deck lists, printings for pictures, details for rules. */
export function useCardLookup(): { lookup: CardLookup | null; error: string | null } {
  const [lookup, setLookup] = useState<CardLookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([getCardIndex(), loadCardMeta()])
      .then(([index, meta]) => live && setLookup(buildLookup(index.entries, meta)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);
  return { lookup, error };
}

/** The local player's tabletop: the game, the saved decks and the card back, kept on this PC. */
export function useTable(lookup: CardLookup | null) {
  const [decks, setDecks] = useState<SavedDeck[]>(() => load(DECKS_KEY, isDecks, []));
  const [saved] = useState(() => load(TABLE_KEY, isSaved, { deckId: null, side: emptySide() }));
  // The table, with the moves before it (to undo) and after it (to redo).
  const [hist, setHist] = useState<{ side: TableSide; past: TableSide[]; future: TableSide[] }>({ side: cleanSide(saved.side), past: [], future: [] });
  const side = hist.side;
  /** A change to the table, kept for undo. A move that changes nothing isn't kept. */
  const setSide = useCallback((next: TableSide | ((s: TableSide) => TableSide)) => {
    setHist((h) => {
      const s = typeof next === 'function' ? next(h.side) : next;
      return s === h.side ? h : { side: s, past: [...h.past.slice(1 - UNDO_STEPS), h.side], future: [] };
    });
  }, []);
  const undo = useCallback(() => {
    setHist((h) => (h.past.length ? { side: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.side, ...h.future] } : h));
  }, []);
  const redo = useCallback(() => {
    setHist((h) => (h.future.length ? { side: h.future[0], past: [...h.past, h.side], future: h.future.slice(1) } : h));
  }, []);
  const [deckId, setDeckId] = useState<string | null>(saved.deckId);
  const [sleeve, setSleeveState] = useState<string | null>(() => localStorage.getItem(SLEEVE_KEY));

  // Saved a moment after each change, so a restart keeps the game.
  const sideRef = useRef(side);
  sideRef.current = side;
  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(TABLE_KEY, JSON.stringify({ deckId, side })), 300);
    return () => clearTimeout(t);
  }, [side, deckId]);
  useEffect(() => localStorage.setItem(DECKS_KEY, JSON.stringify(decks)), [decks]);

  const dispatch = useCallback((a: TableAction) => setSide((s) => applyTable(s, a)), [setSide]);

  const newGame = useCallback(
    (deck: SavedDeck | null = decks.find((d) => d.id === deckId) ?? null) => {
      if (!deck || !lookup) return;
      const meta = lookup.meta.cards;
      setDeckId(deck.id);
      setSide(
        setupGame(deck, {
          isStartingChampion: (k) => !!meta[k]?.ty.includes('CHAMPION') && meta[k]?.lv === 0,
        }),
      );
    },
    [decks, deckId, lookup, setSide],
  );

  /** Make a card (from the card search) and put it face up on a free spot of the field. */
  const generate = useCallback((key: string, edition: string) => {
    setSide((s) => applyTable(s, { t: 'create', card: { id: newCardId(), key, edition, faceDown: false, rested: false, ...freeSpot(s) } }));
  }, [setSide]);

  /** A new deck goes first in the list; a saved one is updated in its place. */
  const saveDeck = useCallback((deck: SavedDeck) => setDecks((list) => (list.some((d) => d.id === deck.id) ? list.map((d) => (d.id === deck.id ? deck : d)) : [deck, ...list])), []);
  const deleteDeck = useCallback((id: string) => setDecks((list) => list.filter((d) => d.id !== id)), []);
  const clearTable = useCallback(() => {
    setSide(emptySide());
    setDeckId(null);
  }, [setSide]);

  const setSleeve = useCallback((url: string | null) => {
    if (url) localStorage.setItem(SLEEVE_KEY, url);
    else localStorage.removeItem(SLEEVE_KEY);
    setSleeveState(url);
  }, []);

  return { side, dispatch, generate, undo, redo, canUndo: hist.past.length > 0, canRedo: hist.future.length > 0, decks, deck: decks.find((d) => d.id === deckId) ?? null, newGame, saveDeck, deleteDeck, clearTable, sleeve, setSleeve };
}

export type TableHook = ReturnType<typeof useTable>;

/** An image file as a small card-shaped JPEG (250 × 350, cropped to fill), for a card back. */
export async function sleeveFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const W = 250;
  const H = 350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const k = Math.max(W / bitmap.width, H / bitmap.height);
  const w = bitmap.width * k;
  const h = bitmap.height * k;
  ctx.drawImage(bitmap, (W - w) / 2, (H - h) / 2, w, h);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}
