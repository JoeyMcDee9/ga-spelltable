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
  /** Counters on it (field only). Absent: none. */
  counters?: Counter[];
  /** Shown to the opponent while in your hand or memory (until it moves). */
  revealed?: boolean;
}

/** One type of counter on a card: how many, its name and its colour. */
export interface Counter {
  /** 'buff', 'damage', 'other' (the built-in ones), or a made-up id for the player's own. */
  kind: string;
  n: number;
  label: string;
  /** "#rrggbb". */
  color: string;
}

/** The counters every card offers (keys B, D, C): buff counters, damage, and a plain counter. */
export const BUILTIN_COUNTERS: Omit<Counter, 'n'>[] = [
  { kind: 'buff', label: 'Buff', color: '#166534' },
  { kind: 'damage', label: 'Damage', color: '#991b1b' },
  { kind: 'other', label: 'Counter', color: '#334155' },
];
/** Colours to choose from for counters. */
export const COUNTER_COLORS = ['#166534', '#991b1b', '#334155', '#1d4ed8', '#7e22ce', '#be185d', '#c2410c', '#ca8a04', '#0f766e', '#e2e8f0'];
const MAX_COUNTERS = 12;
const isColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const cleanLabel = (l: unknown) => (typeof l === 'string' ? l.replace(/\s+/g, ' ').trim().slice(0, 20) : '');
const builtin = (kind: string) => BUILTIN_COUNTERS.find((b) => b.kind === kind);

/** A card's counters for its menu: the built-in ones (at 0 if absent) first, then the player's own. */
export function cardCounters(card: TCard): Counter[] {
  const own = card.counters ?? [];
  return [...BUILTIN_COUNTERS.map((b) => own.find((c) => c.kind === b.kind) ?? { ...b, n: 0 }), ...own.filter((c) => !builtin(c.kind))];
}

/** A counter's badge text: "+2" (buff), "2 dmg", "2", or "2 Enlighten" for the player's own. */
export function counterText(c: Counter): string {
  if (c.kind === 'buff') return `+${c.n}`;
  if (c.kind === 'damage') return `${c.n} dmg`;
  if (c.kind === 'other') return String(c.n);
  return `${c.n} ${c.label.length > 10 ? c.label.slice(0, 9) + '…' : c.label}`;
}

/** Dark text on light counter colours, white on the rest. */
export function counterInk(color: string): string {
  const v = parseInt(color.slice(1), 16);
  const lum = 0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255);
  return lum > 150 ? '#111827' : '#fff';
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
   * Add (or, negative, remove) counters on a field card. A kind the card doesn't have yet is
   * added: a built-in one as it comes, another one only with a label (and a colour).
   */
  | { t: 'counter'; id: string; kind: string; delta: number; label?: string; color?: string }
  /** Rename or recolour a type of counter on a card. */
  | { t: 'counterStyle'; id: string; kind: string; label?: string; color?: string }
  /** Take a type of counter off a card altogether. */
  | { t: 'counterRemove'; id: string; kind: string }
  /** Show a card in hand or memory to the opponent, or stop showing it. */
  | { t: 'reveal'; id: string }
  /**
   * Put looked-at main deck cards back: `top` on top (first listed on the very top), `bottom`
   * at the bottom (last listed at the very bottom). Cards no longer in the deck are skipped.
   */
  | { t: 'arrange'; top: string[]; bottom: string[] }
  /** A new card on the field (made from the card search: a token, or any card an effect makes). */
  | { t: 'create'; card: TCard }
  | { t: 'reset'; side: TableSide }
  /** Several actions as one move (several selected cards at once): one step to undo. */
  | { t: 'batch'; actions: TableAction[] };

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
      // Leaving the field, a card loses its counters; moving at all, it's no longer revealed.
      const { counters, revealed: _revealed, ...rest } = card;
      const moved: TCard = {
        ...rest,
        ...(a.to === 'field' && from === 'field' && counters ? { counters } : {}),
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
    case 'counter':
    case 'counterStyle':
    case 'counterRemove': {
      const card = side.field.find((c) => c.id === a.id);
      if (!card || typeof a.kind !== 'string' || !a.kind || a.kind.length > 40) return side;
      const list = card.counters ?? [];
      const at = list.findIndex((c) => c.kind === a.kind);
      if (a.t === 'counterRemove') return at < 0 ? side : withCounters(side, card, list.filter((_, i) => i !== at));
      let cur = list[at];
      if (!cur) {
        const b = builtin(a.kind);
        const label = cleanLabel(a.label);
        if (!b && !label) return side;
        if (list.length >= MAX_COUNTERS) return side;
        cur = b ? { ...b, n: 0 } : { kind: a.kind, n: 0, label, color: isColor(a.color) ? a.color : COUNTER_COLORS[3] };
      }
      let next: Counter = cur;
      if (a.t === 'counter') {
        if (!Number.isFinite(a.delta)) return side;
        next = { ...cur, n: Math.max(0, Math.min(999, cur.n + Math.trunc(a.delta))) };
        if (at >= 0 && next.n === cur.n) return side;
      } else {
        const label = cleanLabel(a.label);
        next = { ...cur, ...(label ? { label } : {}), ...(isColor(a.color) ? { color: a.color } : {}) };
        if (at >= 0 && next.label === cur.label && next.color === cur.color) return side;
      }
      // A built-in counter back at 0 in its own colour and name is simply not there.
      const b = builtin(next.kind);
      const gone = !!b && next.n === 0 && next.color === b.color && next.label === b.label;
      if (gone && at < 0) return side;
      const counters = at >= 0 ? (gone ? list.filter((_, i) => i !== at) : list.map((c, i) => (i === at ? next : c))) : gone ? list : [...list, next];
      return withCounters(side, card, counters);
    }
    case 'reveal': {
      const found = findCard(side, a.id);
      if (!found || (found.zone !== 'hand' && found.zone !== 'memory')) return side;
      return { ...side, [found.zone]: side[found.zone].map((c) => (c.id === a.id ? { ...c, revealed: !c.revealed } : c)) };
    }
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
    case 'batch':
      return a.actions.reduce((s, x) => applyTable(s, x, rng), side);
  }
}

function withCounters(side: TableSide, card: TCard, counters: Counter[]): TableSide {
  const next: TCard = { ...card, counters };
  if (!counters.length) delete next.counters;
  return { ...side, field: side.field.map((c) => (c.id === card.id ? next : c)) };
}

/** A saved card's counters, made safe (and brought from the old `{ buff: 2 }` form). */
function cleanCounters(v: unknown): Counter[] | undefined {
  let list: unknown[] = [];
  if (Array.isArray(v)) list = v;
  else if (v && typeof v === 'object')
    list = Object.entries(v as Record<string, unknown>).map(([kind, n]) => ({ ...builtin(kind), kind, n }));
  const out = list
    .map((c) => c as Partial<Counter>)
    .filter((c) => typeof c?.kind === 'string' && typeof c.n === 'number' && Number.isFinite(c.n))
    .map((c): Counter => {
      const b = builtin(c.kind!);
      return { kind: c.kind!, n: Math.max(0, Math.min(999, Math.trunc(c.n!))), label: cleanLabel(c.label) || b?.label || 'Counter', color: isColor(c.color) ? c.color : (b?.color ?? COUNTER_COLORS[3]) };
    })
    .slice(0, MAX_COUNTERS);
  return out.length ? out : undefined;
}

/** A saved table made safe to use: counters checked. */
export function cleanSide(side: TableSide): TableSide {
  const field = side.field.map((c) => {
    const { counters, ...rest } = c;
    const clean = cleanCounters(counters);
    return clean ? { ...rest, counters: clean } : rest;
  });
  return { ...side, field };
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
 * (the first level 0 champion in the material deck) on the field, face down until the
 * player turns it up (F) as the game begins. Nothing is drawn: the player draws (its On
 * Enter) when they're ready, as some cards act before that.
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
  if (champ) {
    side = applyTable(side, { t: 'move', id: champ.id, to: 'field', ...CHAMPION_SPOT });
    side = { ...side, field: side.field.map((c) => (c.id === champ.id ? { ...c, faceDown: true } : c)) };
  }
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
