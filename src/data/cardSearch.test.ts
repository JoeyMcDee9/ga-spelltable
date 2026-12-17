import { describe, expect, it } from 'vitest';
import type { IndexEntry } from '../recog/match/types';
import { buildCardSearch, normalize, searchCards } from './cardSearch';

const entry = (c: string, n: string, extra: Partial<IndexEntry> = {}): IndexEntry => ({
  e: `${c}-${extra.lang ?? 'EN'}-${extra.side ?? 'front'}`,
  c,
  n,
  slug: c,
  s: 'SET',
  sn: 'Set',
  num: '001',
  r: 1,
  lang: 'EN',
  img: `/cards/images/${c}.jpg`,
  ...extra,
});

const items = buildCardSearch([
  entry('fire', 'Spirit of Fire'),
  entry('fire', 'Spirit of Fire'), // a second printing of the same card
  entry('water', 'Spirit of Water'),
  entry('lorraine', 'Lorraine, Blademaster'),
  entry('jp', 'Fireball', { lang: 'JP' }),
  entry('jp', 'Fireball'),
  entry('flip', 'Front Face'),
  entry('flip', 'Back Face', { side: 'back' }),
  entry('ember', 'Ember Fire'),
]);
const names = (q: string) => searchCards(items, q).map((i) => i.entry.n);

describe('card search', () => {
  it('normalizes accents, case and punctuation', () => {
    expect(normalize("  Lorraine, Bláde-master's ")).toBe('lorraine blade masters');
  });

  it('keeps one item per card, preferring the English printing', () => {
    expect(items.filter((i) => i.key === 'fire')).toHaveLength(1);
    expect(items.find((i) => i.key === 'jp')!.entry.lang).toBe('EN');
  });

  it('lists back faces as their own cards', () => {
    expect(items.find((i) => i.key === 'flip:back')!.entry.n).toBe('Back Face');
  });

  it('ranks exact, then prefix, then word prefix', () => {
    expect(names('fire')).toEqual(['Fireball', 'Ember Fire', 'Spirit of Fire']);
    expect(names('spirit of fire')[0]).toBe('Spirit of Fire');
  });

  it('matches word starts in any order, and text inside a name', () => {
    expect(names('spi fi')).toEqual(['Spirit of Fire']);
    expect(names('blademaster lor')).toEqual(['Lorraine, Blademaster']);
    expect(names('ademas')).toEqual(['Lorraine, Blademaster']);
  });

  it('returns nothing for an empty or unmatched query', () => {
    expect(names('  ')).toEqual([]);
    expect(names('zzz')).toEqual([]);
  });
});
