import { describe, expect, it } from 'vitest';
import type { CardMetaFile } from '../data/cardMeta';
import type { IndexEntry } from '../recog/match/types';
import { buildLookup, parseDeckList } from './deckList';
import { SLOTS } from './layout';
import { publicCardAt } from './tableCanvas';
import { applyTable, CHAMPION_SPOT, emptySide, freeSpot, isTableSide, setupGame, type TCard, type TableSide } from './table';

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

describe('new game', () => {
  it('puts the starting champion on the field and draws nothing', () => {
    let n = 0;
    const s = setupGame(
      { material: [{ key: 'regalia', edition: 'r', qty: 1 }, { key: 'champ0', edition: 'c0', qty: 1 }, { key: 'champ1', edition: 'c1', qty: 1 }], main: [{ key: 'x', edition: 'ex', qty: 40 }] },
      { isStartingChampion: (k) => k === 'champ0', rng: seeded(3), newId: () => `id${n++}` },
    );
    expect(s.field).toHaveLength(1);
    expect(s.field[0]).toMatchObject({ key: 'champ0', faceDown: false });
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
