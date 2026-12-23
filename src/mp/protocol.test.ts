import { describe, expect, it } from 'vitest';
import { MAX_PILE, parseMessage } from './protocol';

describe('scan replies with a pile', () => {
  const ok = { t: 'scanRes', id: 3, ok: true, edition: 'ed-1', confidence: 'strong', alts: [], quad: [[0, 0], [1, 0], [1, 1], [0, 1]] };

  it('keeps a valid pile, with face-down cards as null', () => {
    const pile = { zone: 'graveyard', cards: ['ed-1', null, 'ed-2'] };
    expect(parseMessage(JSON.stringify({ ...ok, pile }))).toMatchObject({ ok: true, pile });
    expect(parseMessage(JSON.stringify({ t: 'scanRes', id: 3, ok: false, reason: 'nocard', pile: { zone: 'banishment', cards: [null] } }))).toMatchObject({
      ok: false,
      pile: { zone: 'banishment', cards: [null] },
    });
    expect(parseMessage(JSON.stringify(ok))).not.toHaveProperty('pile');
  });

  it('refuses a damaged pile', () => {
    for (const pile of [{ zone: 'hand', cards: [] }, { zone: 'graveyard', cards: [42] }, { zone: 'graveyard', cards: 'ed-1' }, { zone: 'graveyard', cards: Array(MAX_PILE + 1).fill(null) }])
      expect(parseMessage(JSON.stringify({ ...ok, pile }))).toBeNull();
  });
});
