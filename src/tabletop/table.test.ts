import { describe, expect, it } from 'vitest';
import type { CardMetaFile } from '../data/cardMeta';
import type { IndexEntry } from '../recog/match/types';
import { buildLookup, deckSetup, moveCopies, parseDeckList, setupFromList } from './deckList';
import { MEMORY, SLOTS, memoryX } from './layout';
import { publicCardAt, publicPileAt, streamHandSlot } from './tableCanvas';
import { applyTable, cardCounters, CHAMPION_SPOT, cleanSide, counterText, emptySide, freeSpot, isTableSide, setupGame, type TCard, type TableSide } from './table';

const card = (id: string, extra: Partial<TCard> = {}): TCard => ({ id, key: `k-${id}`, edition: `e-${id}`, faceDown: false, rested: false, x: 0, y: 0, ...extra });
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe('table moves', () => {
  const side = (): TableSide => ({ ...emptySide(), main: [card('m1', { faceDown: true }), card('m2', { faceDown: true }), card('m3', { faceDown: true })], hand: [card('h1')] });

  it('draws from the top of the main deck, face up, in order', () => {
    const s = applyTable(side(), { t: 'draw', n: 2 });
    expect(s.main.map((c) => c.id)).toEqual(['m1']);
    expect(s.hand.map((c) => c.id)).toEqual(['h1', 'm3', 'm2']);
    expect(s.hand.every((c) => !c.faceDown)).toBe(true);
    expect(applyTable(s, { t: 'draw', n: 9 }).main).toEqual([]);
  });

  it('plays a card face down when it was flipped in hand', () => {
    let s = applyTable(side(), { t: 'flip', id: 'h1' });
    expect(s.hand[0].faceDown).toBe(true);
    s = applyTable(s, { t: 'move', id: 'h1', to: 'field', x: 500, y: 200 });
    expect(s.field[0]).toMatchObject({ id: 'h1', faceDown: true, x: 500, y: 200 });
    // Flipped back up on the field; to the graveyard it's always face up.
    s = applyTable(s, { t: 'flip', id: 'h1' });
    expect(s.field[0].faceDown).toBe(false);
  });

  it('turns cards face down in private zones and up in public ones', () => {
    let s = applyTable(side(), { t: 'move', id: 'h1', to: 'memory' });
    expect(s.memory[0].faceDown).toBe(true);
    s = applyTable(s, { t: 'move', id: 'h1', to: 'field', x: 0, y: 0 });
    expect(s.field[0].faceDown).toBe(false);
    s = applyTable(s, { t: 'move', id: 'm3', to: 'graveyard' });
    expect(s.graveyard[0].faceDown).toBe(false);
    s = applyTable(s, { t: 'move', id: 'm3', to: 'main', index: 0 });
    expect(s.main.map((c) => c.id)).toEqual(['m3', 'm1', 'm2']);
    expect(s.main[0].faceDown).toBe(true);
  });

  it('keeps field cards on the board, brings a moved one to the front, and wakes it off the field', () => {
    let s: TableSide = { ...emptySide(), field: [card('a'), card('b')] };
    s = applyTable(s, { t: 'move', id: 'a', to: 'field', x: 99999, y: -5 });
    expect(s.field.map((c) => c.id)).toEqual(['b', 'a']);
    expect(s.field[1].x).toBe(1600 - 120);
    expect(s.field[1].y).toBe(0);
    s = applyTable(s, { t: 'rest', id: 'a' });
    expect(s.field[1].rested).toBe(true);
    expect(applyTable(s, { t: 'wakeAll' }).field[1].rested).toBe(false);
    s = applyTable(s, { t: 'move', id: 'a', to: 'hand', index: 0 });
    expect(s.hand[0]).toMatchObject({ id: 'a', rested: false });
  });

  it('puts looked-at cards back on top in a new order, or at the bottom', () => {
    // m1 bottom … m5 top; the player looked at m5, m4, m3.
    const s: TableSide = { ...emptySide(), main: ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => card(id)) };
    const t = applyTable(s, { t: 'arrange', top: ['m3', 'm5'], bottom: ['m4'] });
    expect(t.main.map((c) => c.id)).toEqual(['m4', 'm1', 'm2', 'm5', 'm3']);
    // Two to the bottom: the last listed goes to the very bottom; gone cards are skipped.
    const u = applyTable(s, { t: 'arrange', top: [], bottom: ['m5', 'm4', 'gone'] });
    expect(u.main.map((c) => c.id)).toEqual(['m4', 'm5', 'm1', 'm2', 'm3']);
    expect(applyTable(s, { t: 'arrange', top: ['gone'], bottom: [] })).toBe(s);
  });

  it('makes new cards on free spots of the field', () => {
    let s: TableSide = { ...emptySide(), field: [card('champ', { ...CHAMPION_SPOT })] };
    const spots: { x: number; y: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const at = freeSpot(s);
      spots.push(at);
      s = applyTable(s, { t: 'create', card: card(`n${i}`, at) });
    }
    expect(s.field).toHaveLength(7);
    // None on the champion, none on each other.
    const all = s.field.map((c) => `${c.x},${c.y}`);
    expect(new Set(all).size).toBe(7);
    expect(spots[0].y).toBe(CHAMPION_SPOT.y);
    expect(applyTable(s, { t: 'create', card: card('n0') })).toBe(s);
  });

  it('ignores unknown cards and flipping deck cards', () => {
    const s = side();
    expect(applyTable(s, { t: 'move', id: 'nope', to: 'hand' })).toBe(s);
    expect(applyTable(s, { t: 'flip', id: 'm1' })).toBe(s);
    expect(applyTable(s, { t: 'rest', id: 'h1' })).toBe(s);
  });

  it('shuffles without losing cards', () => {
    const s: TableSide = { ...emptySide(), main: Array.from({ length: 20 }, (_, i) => card(`c${i}`)) };
    const t = applyTable(s, { t: 'shuffle', zone: 'main' }, seeded(7));
    expect(t.main.map((c) => c.id).sort()).toEqual(s.main.map((c) => c.id).sort());
    expect(t.main.map((c) => c.id)).not.toEqual(s.main.map((c) => c.id));
  });

  it('checks saved sides', () => {
    expect(isTableSide(side())).toBe(true);
    expect(isTableSide({ ...side(), hand: [{ id: 1 }] })).toBe(false);
    expect(isTableSide(null)).toBe(false);
  });
});

describe('counters and revealing', () => {
  const side = (): TableSide => ({ ...emptySide(), field: [card('f1', { x: 300, y: 200 })], hand: [card('h1'), card('h2')], memory: [card('m1', { faceDown: true })] });

  it('adds and removes counters on field cards only, never below zero', () => {
    let s = applyTable(side(), { t: 'counter', id: 'f1', kind: 'buff', delta: 1 });
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'buff', delta: 1 });
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'damage', delta: 3 });
    const counts = (x: TableSide) => Object.fromEntries((x.field[0].counters ?? []).map((c) => [c.kind, c.n]));
    expect(counts(s)).toEqual({ buff: 2, damage: 3 });
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'damage', delta: -5 });
    expect(counts(s)).toEqual({ buff: 2 });
    expect(applyTable(s, { t: 'counter', id: 'f1', kind: 'other', delta: -1 })).toBe(s);
    expect(applyTable(s, { t: 'counter', id: 'h1', kind: 'buff', delta: 1 })).toBe(s);
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'buff', delta: -2 });
    expect(s.field[0].counters).toBeUndefined();
  });

  it('keeps counters while moving on the field and drops them when the card leaves it', () => {
    let s = applyTable(side(), { t: 'counter', id: 'f1', kind: 'other', delta: 2 });
    s = applyTable(s, { t: 'move', id: 'f1', to: 'field', x: 600, y: 300 });
    expect(s.field[0].counters?.map((c) => [c.kind, c.n])).toEqual([['other', 2]]);
    s = applyTable(s, { t: 'move', id: 'f1', to: 'graveyard' });
    s = applyTable(s, { t: 'move', id: 'f1', to: 'field', x: 0, y: 0 });
    expect(s.field[0].counters).toBeUndefined();
  });

  it("adds the player's own counters with a name and colour, and recolours any counter", () => {
    let s = applyTable(side(), { t: 'counter', id: 'f1', kind: 'xmine', delta: 1 });
    expect(s.field[0].counters).toBeUndefined(); // no name: not added
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'xmine', delta: 1, label: '  Enlighten ', color: '#7e22ce' });
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'xmine', delta: 2 });
    expect(s.field[0].counters).toEqual([{ kind: 'xmine', n: 3, label: 'Enlighten', color: '#7e22ce' }]);
    expect(counterText(s.field[0].counters![0])).toBe('3 Enlighten');
    // Your own counter stays at 0 (until taken off); a built-in one recoloured stays too.
    s = applyTable(s, { t: 'counter', id: 'f1', kind: 'xmine', delta: -9 });
    expect(s.field[0].counters?.[0].n).toBe(0);
    s = applyTable(s, { t: 'counterStyle', id: 'f1', kind: 'buff', color: '#ca8a04' });
    s = applyTable(s, { t: 'counterStyle', id: 'f1', kind: 'xmine', label: 'Lore', color: 'red' });
    expect(cardCounters(s.field[0]).map((c) => [c.label, c.n, c.color])).toEqual([
      ['Buff', 0, '#ca8a04'],
      ['Damage', 0, '#991b1b'],
      ['Counter', 0, '#334155'],
      ['Lore', 0, '#7e22ce'],
    ]);
    s = applyTable(s, { t: 'counterRemove', id: 'f1', kind: 'xmine' });
    s = applyTable(s, { t: 'counterStyle', id: 'f1', kind: 'buff', color: '#166534' });
    expect(s.field[0].counters).toBeUndefined();
  });

  it('brings saved counters from the old form and drops broken ones', () => {
    const old = { ...emptySide(), field: [card('a', { counters: { buff: 2, damage: 'x' } as never }), card('b', { counters: [{ kind: 'q', n: 4, label: 'Q', color: 'nope' }] as never })] };
    const s = cleanSide(old);
    expect(s.field[0].counters).toEqual([{ kind: 'buff', n: 2, label: 'Buff', color: '#166534' }]);
    expect(s.field[1].counters).toEqual([{ kind: 'q', n: 4, label: 'Q', color: '#1d4ed8' }]);
  });

  it('reveals cards in hand and memory until they move', () => {
    let s = applyTable(side(), { t: 'reveal', id: 'h2' });
    s = applyTable(s, { t: 'reveal', id: 'm1' });
    expect(s.hand[1].revealed).toBe(true);
    expect(s.memory[0]).toMatchObject({ revealed: true, faceDown: true });
    expect(applyTable(s, { t: 'reveal', id: 'f1' })).toBe(s);
    expect(applyTable(s, { t: 'reveal', id: 'h2' }).hand[1].revealed).toBe(false);
    s = applyTable(s, { t: 'move', id: 'h2', to: 'memory' });
    expect(s.memory[1].revealed).toBeUndefined();
  });

  it('lets the opponent identify revealed cards in hand and memory, and only those', () => {
    const s = applyTable(applyTable(side(), { t: 'reveal', id: 'h2' }), { t: 'reveal', id: 'm1' });
    const slot = (i: number) => streamHandSlot(i, 2);
    expect(publicCardAt(s, slot(1).x + slot(1).w - 5, slot(1).y + 20)?.card.id).toBe('h2');
    expect(publicCardAt(s, slot(0).x + 5, slot(0).y + 20)).toBeNull();
    expect(publicCardAt(s, memoryX(0, 1) + 50, MEMORY.y + 50)?.card.id).toBe('m1');
    expect(publicCardAt(side(), memoryX(0, 1) + 50, MEMORY.y + 50)).toBeNull();
  });

  it('lets the opponent look through the graveyard and banishment, never naming a face-down card', () => {
    const s: TableSide = { ...emptySide(), graveyard: [card('g1'), card('g2')], banishment: [card('b1'), card('b2', { faceDown: true })] };
    const at = (z: 'graveyard' | 'banishment') => [SLOTS[z].x + 60, SLOTS[z].y + 80] as const;
    expect(publicPileAt(s, ...at('graveyard'))).toEqual({ zone: 'graveyard', cards: [s.graveyard[1], s.graveyard[0]] });
    expect(publicPileAt(s, ...at('banishment'))).toEqual({ zone: 'banishment', cards: [null, s.banishment[0]] });
    // The top card face down: nothing to name, but the pile is still there to look through.
    expect(publicCardAt(s, ...at('banishment'))).toBeNull();
    expect(publicPileAt(emptySide(), ...at('graveyard'))).toBeNull();
    expect(publicPileAt(s, 800, 400)).toBeNull();
  });

  it('applies a batch of moves as one change', () => {
    const s: TableSide = { ...emptySide(), field: [card('a', { x: 100, y: 100 }), card('b', { x: 300, y: 100 })] };
    const next = applyTable(s, { t: 'batch', actions: [{ t: 'rest', id: 'a' }, { t: 'rest', id: 'b' }, { t: 'move', id: 'a', to: 'graveyard' }] });
    expect(next.field.map((c) => [c.id, c.rested])).toEqual([['b', true]]);
    expect(next.graveyard.map((c) => [c.id, c.rested])).toEqual([['a', false]]);
    expect(applyTable(s, { t: 'batch', actions: [] })).toBe(s);
  });
});

describe('new game', () => {
  it('puts the starting champion on the field face down and draws nothing', () => {
    let n = 0;
    const s = setupGame(
      { material: [{ key: 'regalia', edition: 'r', qty: 1 }, { key: 'champ0', edition: 'c0', qty: 1 }, { key: 'champ1', edition: 'c1', qty: 1 }], main: [{ key: 'x', edition: 'ex', qty: 40 }] },
      { isStartingChampion: (k) => k === 'champ0', rng: seeded(3), newId: () => `id${n++}` },
    );
    expect(s.field).toHaveLength(1);
    expect(s.field[0]).toMatchObject({ key: 'champ0', faceDown: true, ...CHAMPION_SPOT });
    expect(s.material.map((c) => c.key)).toEqual(['regalia', 'champ1']);
    expect(s.hand).toHaveLength(0);
    expect(s.main).toHaveLength(40);
    expect(new Set([...s.main, ...s.hand, ...s.material, ...s.field].map((c) => c.id)).size).toBe(43);
  });


});

describe('deck lists', () => {
  const entry = (c: string, n: string, extra: Partial<IndexEntry> = {}): IndexEntry => ({ e: `e-${c}`, c, n, slug: c, s: 'TST', sn: 'Test', num: '001', r: 1, lang: 'EN', img: `/${c}.jpg`, ...extra });
  const meta = {
    version: 1,
    builtAt: '',
    sets: {},
    cards: {
      spark: { el: [], cl: [], ty: ['CHAMPION'], st: [], cm: null, cr: null, lv: 0, pw: null, li: 15, du: null, tx: 'On Enter: Draw seven cards.' },
      blade: { el: [], cl: [], ty: ['REGALIA', 'WEAPON'], st: [], cm: 1, cr: null, lv: null, pw: 2, li: null, du: null, tx: '' },
      fire: { el: [], cl: [], ty: ['ACTION'], st: [], cm: null, cr: 1, lv: null, pw: null, li: null, du: null, tx: '' },
    },
  } as unknown as CardMetaFile;
  const lookup = buildLookup([entry('spark', 'Spark Alight'), entry('blade', 'Lorraine, Blademaster'), entry('fire', 'Spirit of Fire'), entry('fire', 'Spirit of Fire', { e: 'e-fire-jp', lang: 'JA' })], meta);

  it('reads Omnidex text', () => {
    const d = parseDeckList('# Material Deck\n1 Spark Alight\n1 Lorraine, Blademaster\n\n# Main Deck\n4 Spirit of Fire\n\n# Sideboard\n2 Spirit of Fire\n', lookup);
    expect(d.material.map((c) => [c.key, c.qty])).toEqual([['spark', 1], ['blade', 1]]);
    expect(d.main).toEqual([{ key: 'fire', edition: 'e-fire', qty: 4 }]);
    expect(d.side).toEqual([{ key: 'fire', edition: 'e-fire', qty: 2 }]);
    expect(d.unknown).toEqual([]);
  });

  it('sorts a list without headings by card type, and lists unknown lines', () => {
    const d = parseDeckList('Deck name: Burn\n3x spirit of fire\nSpark Alight\n2 Not A Card\n1 Lorraine Blademaster (DOA 001)', lookup);
    expect(d.name).toBe('Burn');
    expect(d.material.map((c) => c.key)).toEqual(['spark', 'blade']);
    expect(d.main).toEqual([{ key: 'fire', edition: 'e-fire', qty: 3 }]);
    expect(d.unknown).toEqual(['2 Not A Card']);
  });

  describe('the sideboard, before a game', () => {
    const list = '# Material Deck\n1 Spark Alight\n\n# Main Deck\n4 Spirit of Fire\n\n# Sideboard\n1 Lorraine, Blademaster\n2 Spirit of Fire\n';

    it('moves copies between the deck and the sideboard', () => {
      const d = setupFromList(list, lookup);
      const one = moveCopies(d, 'fire', 'main', 'side');
      expect(one.main).toEqual([{ key: 'fire', edition: 'e-fire', qty: 3 }]);
      expect(one.side.find((c) => c.key === 'fire')?.qty).toBe(3);
      // Every copy (more than it has is all of them): it leaves the main deck.
      const all = moveCopies(d, 'fire', 'main', 'side', 99);
      expect(all.main).toEqual([]);
      expect(all.side.find((c) => c.key === 'fire')?.qty).toBe(6);
      // A card that isn't there changes nothing.
      expect(moveCopies(d, 'spark', 'side', 'main')).toBe(d);
      const regalia = moveCopies(d, 'blade', 'side', 'material');
      expect(regalia.material.map((c) => c.key)).toEqual(['spark', 'blade']);
      expect(regalia.side.map((c) => c.key)).toEqual(['fire']);
    });

    it("reads an older saved deck's sideboard from its list", () => {
      const d = setupFromList(list, lookup);
      expect(deckSetup({ material: d.material, main: d.main, text: list }, lookup).side).toEqual(d.side);
      expect(deckSetup({ material: d.material, main: d.main, side: [], text: list }, lookup).side).toEqual([]);
    });
  });
});

describe("the other player's view", () => {
  it('names only face-up cards they can see', () => {
    const s: TableSide = {
      ...emptySide(),
      field: [card('up', { x: 100, y: 100 }), card('down', { x: 400, y: 100, faceDown: true }), card('front', { x: 160, y: 120 })],
      graveyard: [card('g1'), card('g2')],
      banishment: [card('b1', { faceDown: true })],
      hand: [card('h1')],
      memory: [card('m1', { faceDown: true })],
    };
    expect(publicCardAt(s, 130, 150)?.card.id).toBe('up');
    // Overlapping: the one in front.
    expect(publicCardAt(s, 200, 200)?.card.id).toBe('front');
    expect(publicCardAt(s, 450, 150)).toBeNull();
    expect(publicCardAt(s, SLOTS.graveyard.x + 50, SLOTS.graveyard.y + 50)?.card.id).toBe('g2');
    expect(publicCardAt(s, SLOTS.banishment.x + 50, SLOTS.banishment.y + 50)).toBeNull();
    // The hand strip and memory show backs only.
    expect(publicCardAt(s, 800, 850)).toBeNull();
    expect(publicCardAt(s, 800, 690)).toBeNull();
  });

  it('finds a rested card by its turned outline', () => {
    const s: TableSide = { ...emptySide(), field: [card('r', { x: 500, y: 300, rested: true })] };
    // Centre (560, 384); turned, it spans 168 wide and 120 tall.
    expect(publicCardAt(s, 560 + 80, 384)?.card.id).toBe('r');
    expect(publicCardAt(s, 560, 384 + 70)).toBeNull();
    const hit = publicCardAt(s, 560, 384)!;
    const xs = hit.corners.map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(168);
  });
});
