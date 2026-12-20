import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCardMeta } from '../data/cardMeta';
import { getCardIndex } from '../recog/match/loadMatcher';
import { buildLookup, type CardLookup } from './deckList';
import { applyTable, emptySide, freeSpot, isTableSide, newCardId, setupGame, type PlayableDeck, type TableAction, type TableSide } from './table';

/** A deck saved on this PC. */
export interface SavedDeck extends PlayableDeck {
  id: string;
  name: string;
  /** The list as it was imported, for editing it again. */
  text: string;
}

const DECKS_KEY = 'archived-historia.decks';
const TABLE_KEY = 'archived-historia.table';
const SLEEVE_KEY = 'archived-historia.sleeve';

function load<T>(key: string, check: (v: unknown) => v is T, fallback: T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return check(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
const isDecks = (v: unknown): v is SavedDeck[] =>
  Array.isArray(v) && v.every((d) => d && typeof d.id === 'string' && typeof d.name === 'string' && Array.isArray(d.main) && Array.isArray(d.material));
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
  const [side, setSide] = useState<TableSide>(saved.side);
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

  const dispatch = useCallback((a: TableAction) => setSide((s) => applyTable(s, a)), []);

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
    [decks, deckId, lookup],
  );

  /** Make a card (from the card search) and put it face up on a free spot of the field. */
  const generate = useCallback((key: string, edition: string) => {
    setSide((s) => applyTable(s, { t: 'create', card: { id: newCardId(), key, edition, faceDown: false, rested: false, ...freeSpot(s) } }));
  }, []);

  const saveDeck = useCallback((deck: SavedDeck) => setDecks((list) => [deck, ...list.filter((d) => d.id !== deck.id)]), []);
  const deleteDeck = useCallback((id: string) => setDecks((list) => list.filter((d) => d.id !== id)), []);
  const clearTable = useCallback(() => {
    setSide(emptySide());
    setDeckId(null);
  }, []);

  const setSleeve = useCallback((url: string | null) => {
    if (url) localStorage.setItem(SLEEVE_KEY, url);
    else localStorage.removeItem(SLEEVE_KEY);
    setSleeveState(url);
  }, []);

  return { side, dispatch, generate, decks, deck: decks.find((d) => d.id === deckId) ?? null, newGame, saveDeck, deleteDeck, clearTable, sleeve, setSleeve };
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
