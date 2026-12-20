/**
 * The virtual tabletop's game state: one player's cards in their zones, and the moves that
 * change them. Pure functions, so the screen and (later) the network share one set of rules.
 *
 * Zones follow Grand Archive's rules: the main deck, material deck, hand and memory are
 * private (face down to the opponent); the graveyard, banishment and field are public.
 * In piles the top card is the last one in the list.
 */

export type Zone = 'main' | 'material' | 'graveyard' | 'banishment' | 'memory' | 'hand' | 'field';
export const ZONES: Zone[] = ['main', 'material', 'graveyard', 'banishment', 'memory', 'hand', 'field'];
export type PileZone = 'main' | 'material' | 'graveyard' | 'banishment';
export const PILES: PileZone[] = ['main', 'material', 'graveyard', 'banishment'];
export const ZONE_NAMES: Record<Zone, string> = {
  main: 'Main deck',
  material: 'Material deck',
  graveyard: 'Graveyard',
  banishment: 'Banishment',
  memory: 'Memory',
  hand: 'Hand',
  field: 'Field',
};

/** The board, in its own units: one player's half of the table. */
export const BOARD_W = 1600;
export const BOARD_H = 800;
/** Cards are 63 × 88 mm. */
export const CARD_W = 120;
export const CARD_H = 168;

export interface TCard {
  /** This copy (unique in the game). */
  id: string;
  /** Card key: card id, or "<id>:back". */
  key: string;
  /** The printing shown. */
  edition: string;
  /** Face down to the opponent. Its owner still sees it, marked. */
  faceDown: boolean;
  /** Turned sideways (rested). Field only. */
  rested: boolean;
  /** Top-left corner on the board. Field only. */
  x: number;
  y: number;
}

export type TableSide = Record<Zone, TCard[]>;

export const emptySide = (): TableSide => ({ main: [], material: [], graveyard: [], banishment: [], memory: [], hand: [], field: [] });

export type TableAction =
  /** Move a card. Field: to (x, y), brought to the front. Hand, memory: at `index` (else the end). Piles: on top (index 0: the bottom). */
  | { t: 'move'; id: string; to: Zone; x?: number; y?: number; index?: number }
  /** Turn face down or face up. */
  | { t: 'flip'; id: string }
  /** Rest or wake a card on the field. */
  | { t: 'rest'; id: string }
  /** Draw from the main deck. */
  | { t: 'draw'; n: number }
  | { t: 'shuffle'; zone: PileZone }
  /** Wake every rested card. */
  | { t: 'wakeAll' }
  /**
   * Put looked-at main deck cards back: `top` on top (first listed on the very top), `bottom`
   * at the bottom (last listed at the very bottom). Cards no longer in the deck are skipped.
   */
  | { t: 'arrange'; top: string[]; bottom: string[] }
  /** A new card on the field (made from the card search: a token, or any card an effect makes). */
  | { t: 'create'; card: TCard }
  | { t: 'reset'; side: TableSide };

export type Rng = () => number;

export function findCard(side: TableSide, id: string): { zone: Zone; index: number; card: TCard } | null {
  for (const zone of ZONES) {
    const index = side[zone].findIndex((c) => c.id === id);
    if (index >= 0) return { zone, index, card: side[zone][index] };
  }
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Whether a card arriving in `to` from `from` is face down. */
function faceDownIn(to: Zone, from: Zone, card: TCard): boolean {
  switch (to) {
    case 'main':
    case 'material':
    case 'memory':
      return true;
    case 'hand':
    case 'graveyard':
      return false;
    // A card played face down stays so (the F key in hand); from a private pile it's revealed.
    case 'field':
      return from === 'hand' || from === 'field' ? card.faceDown : false;
    case 'banishment':
      return from === 'field' ? card.faceDown : false;
  }
}

export function shuffled<T>(list: T[], rng: Rng): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function applyTable(side: TableSide, a: TableAction, rng: Rng = Math.random): TableSide {
  switch (a.t) {
    case 'move': {
      const found = findCard(side, a.id);
      if (!found) return side;
      const { zone: from, card } = found;
      const moved: TCard = {
        ...card,
        faceDown: faceDownIn(a.to, from, card),
        rested: a.to === 'field' ? card.rested : false,
        x: a.to === 'field' ? clamp(a.x ?? card.x, 0, BOARD_W - CARD_W) : 0,
        y: a.to === 'field' ? clamp(a.y ?? card.y, 0, BOARD_H - CARD_H) : 0,
      };
      const next = { ...side, [from]: side[from].filter((c) => c.id !== a.id) };
      const dest = [...next[a.to]];
      // The field's order is front-to-back: a moved card comes to the front.
      const at = a.to === 'field' || a.index === undefined ? dest.length : clamp(a.index, 0, dest.length);
      dest.splice(at, 0, moved);
      return { ...next, [a.to]: dest };
    }
    case 'flip': {
      const found = findCard(side, a.id);
      if (!found || found.zone === 'main' || found.zone === 'material') return side;
      return { ...side, [found.zone]: side[found.zone].map((c) => (c.id === a.id ? { ...c, faceDown: !c.faceDown } : c)) };
    }
    case 'rest': {
      if (!side.field.some((c) => c.id === a.id)) return side;
      return { ...side, field: side.field.map((c) => (c.id === a.id ? { ...c, rested: !c.rested } : c)) };
    }
    case 'draw': {
      const n = Math.min(Math.max(0, Math.floor(a.n)), side.main.length);
      if (!n) return side;
      const drawn = side.main.slice(side.main.length - n).reverse();
      return { ...side, main: side.main.slice(0, side.main.length - n), hand: [...side.hand, ...drawn.map((c) => ({ ...c, faceDown: false }))] };
    }
    case 'shuffle':
      return { ...side, [a.zone]: shuffled(side[a.zone], rng) };
    case 'wakeAll':
      return side.field.some((c) => c.rested) ? { ...side, field: side.field.map((c) => (c.rested ? { ...c, rested: false } : c)) } : side;
    case 'arrange': {
      const byId = new Map(side.main.map((c) => [c.id, c]));
      const top = [...new Set(a.top)].filter((id) => byId.has(id));
      const bottom = [...new Set(a.bottom)].filter((id) => byId.has(id) && !top.includes(id));
      if (!top.length && !bottom.length) return side;
      const moved = new Set([...top, ...bottom]);
      const rest = side.main.filter((c) => !moved.has(c.id));
      const pick = (ids: string[]) => ids.map((id) => byId.get(id)!);
      return { ...side, main: [...pick(bottom).reverse(), ...rest, ...pick(top).reverse()] };
    }
    case 'create': {
      if (findCard(side, a.card.id)) return side;
      const c = { ...a.card, x: clamp(a.card.x, 0, BOARD_W - CARD_W), y: clamp(a.card.y, 0, BOARD_H - CARD_H) };
      return { ...side, field: [...side.field, c] };
    }
    case 'reset':
      return a.side;
  }
}

export interface DeckEntry {
  key: string;
  edition: string;
  qty: number;
}

export interface PlayableDeck {
  material: DeckEntry[];
  main: DeckEntry[];
}

/** Where a new game puts the starting champion (centre of the board). */
export const CHAMPION_SPOT = { x: (BOARD_W - CARD_W) / 2, y: 300 };

/**
 * A free place on the field for a new card: beside the champion's spot, working outwards
 * along the middle rows, where no card sits yet (else a little down from the last one).
 */
export function freeSpot(side: TableSide): { x: number; y: number } {
  const taken = (x: number, y: number) => side.field.some((c) => Math.abs(c.x - x) < CARD_W * 0.6 && Math.abs(c.y - y) < CARD_H * 0.5);
  const xs = [0, 1, -1, 2, -2, 3, -3, 4, -4].map((i) => CHAMPION_SPOT.x + i * (CARD_W + 30));
  for (const y of [CHAMPION_SPOT.y, CHAMPION_SPOT.y - CARD_H - 40, 110])
    for (const x of xs) if (x >= 180 && x <= BOARD_W - 180 - CARD_W && y >= 0 && !taken(x, y)) return { x, y };
  const last = side.field[side.field.length - 1];
  return { x: clamp((last?.x ?? CHAMPION_SPOT.x) + 24, 0, BOARD_W - CARD_W), y: clamp((last?.y ?? CHAMPION_SPOT.y) + 24, 0, BOARD_H - CARD_H) };
}

let idCounter = 0;
export const newCardId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 13) : `c${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/**
 * A new game: the main deck shuffled, the material deck face down, and the starting champion
 * (the first level 0 champion in the material deck) on the field. Nothing is drawn: the
 * player draws (its On Enter) when they're ready, as some cards act before that.
 */
export function setupGame(
  deck: PlayableDeck,
  opts: { isStartingChampion: (key: string) => boolean; rng?: Rng; newId?: () => string },
): TableSide {
  const rng = opts.rng ?? Math.random;
  const newId = opts.newId ?? newCardId;
  const make = (entries: DeckEntry[]) =>
    entries.flatMap((e) => Array.from({ length: e.qty }, (): TCard => ({ id: newId(), key: e.key, edition: e.edition, faceDown: true, rested: false, x: 0, y: 0 })));
  let side: TableSide = { ...emptySide(), main: shuffled(make(deck.main), rng), material: make(deck.material) };
  const champ = side.material.find((c) => opts.isStartingChampion(c.key));
  if (champ) side = applyTable(side, { t: 'move', id: champ.id, to: 'field', ...CHAMPION_SPOT });
  return side;
}

/** Checks a saved side's shape (from localStorage), so a damaged save can't break the table. */
export function isTableSide(v: unknown): v is TableSide {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return ZONES.every(
    (z) =>
      Array.isArray(o[z]) &&
      (o[z] as unknown[]).every((c) => {
        const k = c as Record<string, unknown>;
        return !!c && typeof k.id === 'string' && typeof k.key === 'string' && typeof k.edition === 'string' && typeof k.faceDown === 'boolean' && typeof k.x === 'number' && typeof k.y === 'number';
      }),
  );
}
