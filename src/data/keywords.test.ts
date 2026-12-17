import { describe, expect, it } from 'vitest';
import { tokenize } from './keywords';

const keywords = (text: string) => tokenize(text).flatMap((t) => (t.kind === 'keyword' ? [`${t.text}=${t.keyword.term}`] : []));

describe('tokenize', () => {
  it('finds keywords and keeps the text intact', () => {
    const text = '[Class Bonus] Floating Memory\n\nOn Enter: Glimpse 2.';
    expect(tokenize(text).map((t) => t.text).join('')).toBe(text);
    expect(keywords(text)).toEqual(['Class Bonus=Class Bonus', 'Floating Memory=Floating Memory', 'On Enter=On Enter', 'Glimpse 2=Glimpse N']);
  });

  it('prefers the longest match', () => {
    expect(keywords('[Lorraine Bonus] Link Shield')).toEqual(['Link Shield=Link Shield']);
    expect(keywords('Level Locked 2')).toEqual(['Level Locked 2=Level Locked N']);
    expect(keywords('Ally Link')).toEqual(['Ally Link=Link']);
  });

  it('matches lowercase mentions but not parts of words', () => {
    expect(keywords('gains spellshroud until end of turn')).toEqual(['spellshroud=Spellshroud']);
    expect(keywords('stealthy')).toEqual([]);
  });

  it('only treats capitalised cost words as costs', () => {
    expect(keywords('REST, Banish Ranger Boots: draw')).toEqual(['REST=REST', 'Banish Ranger Boots=Banish'].map((s) => s.replace(' Ranger Boots', '')));
    expect(keywords('put the rest on the bottom. banish it')).toEqual([]);
  });
});
