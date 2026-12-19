import { describe, expect, it } from 'vitest';
import { DICE, drawNumbers, parseMessage, randomInt } from '../protocol';
import { gameReducer, initialGame, nextTurn, type GameState } from './gameState';

const named = (): GameState => gameReducer(initialGame('host', 'Alice'), { type: 'name', who: 'guest', name: 'Bob' });

describe('game state', () => {
  it('starts with our name, default life and no turn', () => {
    const s = initialGame('guest', 'Bob');
    expect(s.players.guest).toEqual({ name: 'Bob', damage: 0, life: 20, championKey: null });
    expect(s.players.host.name).toBeNull();
    expect(s.turn).toBeNull();
  });

  it('applies a player update as absolute values', () => {
    const s = gameReducer(named(), { type: 'player', who: 'guest', p: { damage: 5, life: 28, championKey: 'abc123' } });
    expect(s.players.guest).toEqual({ name: 'Bob', damage: 5, life: 28, championKey: 'abc123' });
    expect(s.players.host.damage).toBe(0);
  });

  it('starting a game clears damage, sets turn 1 and logs it', () => {
    let s = gameReducer(named(), { type: 'player', who: 'host', p: { damage: 9, life: 20, championKey: null } });
    s = gameReducer(s, { type: 'start', first: 'guest', at: 1 });
    expect(s.players.host.damage).toBe(0);
    expect(s.turn).toEqual({ player: 'guest', n: 1 });
    expect(s.chat.at(-1)?.text).toBe('New game. Bob goes first.');
  });

  it('only moves the turn forward, so both screens agree', () => {
    let s = gameReducer(named(), { type: 'start', first: 'host', at: 1 });
    const t2 = nextTurn(s.turn!);
    expect(t2).toEqual({ player: 'guest', n: 2 });
    s = gameReducer(s, { type: 'turn', turn: t2, at: 2 });
    const again = gameReducer(s, { type: 'turn', turn: t2, at: 3 });
    expect(again).toBe(s);
    const stale = gameReducer(s, { type: 'turn', turn: { player: 'host', n: 1 }, at: 4 });
    expect(stale.turn).toEqual(t2);
    expect(s.chat.at(-1)?.text).toBe('Turn 2: Bob.');
  });

  it('host sync replaces players and turn but keeps names', () => {
    const s = gameReducer(named(), {
      type: 'sync',
      players: { host: { damage: 3, life: 25, championKey: null }, guest: { damage: 7, life: 19, championKey: 'x1' } },
      turn: { player: 'guest', n: 6 },
    });
    expect(s.players.host).toEqual({ name: 'Alice', damage: 3, life: 25, championKey: null });
    expect(s.players.guest.name).toBe('Bob');
    expect(s.turn).toEqual({ player: 'guest', n: 6 });
  });

  it('keeps chat lines once, in order, and caps the log', () => {
    let s = named();
    for (let i = 0; i < 305; i++) s = gameReducer(s, { type: 'chat', line: { id: `m${i}`, from: 'host', text: `hi ${i}`, at: i } });
    s = gameReducer(s, { type: 'chat', line: { id: 'm304', from: 'host', text: 'dupe', at: 999 } });
    expect(s.chat).toHaveLength(300);
    expect(s.chat[0].text).toBe('hi 5');
    expect(s.chat.at(-1)?.text).toBe('hi 304');
  });
});

describe('peer message validation', () => {
  const ok = (m: unknown) => parseMessage(JSON.stringify(m));

  it('accepts well-formed messages', () => {
    expect(ok({ t: 'hello', v: 1, name: '  Bob   the  Brave ' })).toEqual({ t: 'hello', v: 1, name: 'Bob the Brave' });
    expect(ok({ t: 'chat', id: 'abc123', text: ' gg \u0007' })).toEqual({ t: 'chat', id: 'abc123', text: 'gg' });
    expect(ok({ t: 'turn', turn: { player: 'guest', n: 2 } })).toEqual({ t: 'turn', turn: { player: 'guest', n: 2 } });
    expect(ok({ t: 'scanReq', id: 1, x: 0.5, y: 0.25 })).toEqual({ t: 'scanReq', id: 1, x: 0.5, y: 0.25 });
    expect(ok({ t: 'ping', table: 'guest', x: 0, y: 1 })).toEqual({ t: 'ping', table: 'guest', x: 0, y: 1 });
    expect(ok({ t: 'player', who: 'host', p: { damage: 3, life: 28, championKey: 'LMyKyVC2O9:back' } })?.t).toBe('player');
    expect(ok({ t: 'scanRes', id: 1, ok: true, edition: 'gx83sfhvfi', confidence: 'strong', alts: [], quad: [[0, 0], [1, 0], [1, 1], [0, 1]] })?.t).toBe('scanRes');
  });

  it('rejects malformed, oversized or hostile messages', () => {
    expect(parseMessage('{nope')).toBeNull();
    expect(parseMessage(42)).toBeNull();
    expect(parseMessage('x'.repeat(70000))).toBeNull();
    expect(ok({ t: 'unknown' })).toBeNull();
    expect(ok({ t: 'hello', v: 1, name: '​  ' })).toBeNull();
    expect(ok({ t: 'chat', id: 'abc123', text: '   ' })).toBeNull();
    expect(ok({ t: 'chat', id: '../x', text: 'hi' })).toBeNull();
    expect(ok({ t: 'player', who: 'host', p: { damage: -1, life: 20, championKey: null } })).toBeNull();
    expect(ok({ t: 'player', who: 'host', p: { damage: 1, life: 20, championKey: 'https://evil/x.jpg' } })).toBeNull();
    expect(ok({ t: 'player', who: 'admin', p: { damage: 1, life: 20, championKey: null } })).toBeNull();
    expect(ok({ t: 'scanReq', id: 1, x: 2, y: 0 })).toBeNull();
    expect(ok({ t: 'scanRes', id: 1, ok: true, edition: 'gx83sfhvfi', confidence: 'strong', alts: [], quad: [[0, 0]] })).toBeNull();
    expect(ok({ t: 'turn', turn: { player: 'guest', n: 0 } })).toBeNull();
  });

  it('rejects pings off the table or for nobody', () => {
    expect(ok({ t: 'ping', table: 'guest', x: 1.2, y: 0.5 })).toBeNull();
    expect(ok({ t: 'ping', table: 'guest', x: -0.1, y: 0.5 })).toBeNull();
    expect(ok({ t: 'ping', table: 'admin', x: 0.5, y: 0.5 })).toBeNull();
    expect(ok({ t: 'ping', table: 'host', x: '0.5', y: 0.5 })).toBeNull();
  });

  it('caps chat length', () => {
    expect((ok({ t: 'chat', id: 'abc123', text: 'a'.repeat(900) }) as { text: string }).text).toHaveLength(500);
  });
});

describe('dice and random numbers', () => {
  const roll = (r: unknown) => parseMessage(JSON.stringify({ t: 'roll', id: 'abc123', roll: r }));
  it('accepts real dice and draws', () => {
    for (const d of DICE) expect(roll({ kind: 'die', max: d, results: [d] })).not.toBeNull();
    expect(roll({ kind: 'number', max: 50, results: [7, 1, 50] })).toEqual({ t: 'roll', id: 'abc123', roll: { kind: 'number', max: 50, results: [7, 1, 50] } });
  });
  it('rejects impossible results, repeats and odd dice', () => {
    expect(roll({ kind: 'die', max: 20, results: [21] })).toBeNull();
    expect(roll({ kind: 'die', max: 20, results: [0] })).toBeNull();
    expect(roll({ kind: 'die', max: 20, results: [3, 4] })).toBeNull();
    expect(roll({ kind: 'die', max: 7, results: [3] })).toBeNull();
    expect(roll({ kind: 'number', max: 10, results: [2.5] })).toBeNull();
    expect(roll({ kind: 'number', max: 10, results: [4, 4] })).toBeNull();
    expect(roll({ kind: 'number', max: 2, results: [1, 2, 3] })).toBeNull();
    expect(roll({ kind: 'number', max: 10, results: [] })).toBeNull();
    expect(roll({ kind: 'coin', max: 2, results: [1] })).toBeNull();
  });
  it('randomInt stays in range and covers it', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = randomInt(6);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });
  it('drawNumbers never repeats and stays in range', () => {
    for (let i = 0; i < 200; i++) {
      const d = drawNumbers(5, 8);
      expect(d).toHaveLength(5);
      expect(new Set(d).size).toBe(5);
      expect(d.every((v) => v >= 1 && v <= 8)).toBe(true);
    }
    expect(drawNumbers(10, 10).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(drawNumbers(3, 1_000_000)).toHaveLength(3);
  });
  it('drawNumbers is fair: each number equally likely to come first', () => {
    const firsts = new Array(5).fill(0);
    for (let i = 0; i < 5000; i++) firsts[drawNumbers(2, 5)[0] - 1]++;
    for (const c of firsts) expect(c).toBeGreaterThan(850); // ~1000 each
  });
});

describe('spectator messages', () => {
  const ok = (m: unknown) => parseMessage(JSON.stringify(m));
  it('accepts spectator chat and a chat backlog, cleaned', () => {
    expect(ok({ t: 'specChat', id: 'abc123', name: ' Carol ', text: ' nice ' })).toEqual({ t: 'specChat', id: 'abc123', name: 'Carol', text: 'nice' });
    const b = ok({
      t: 'backlog',
      lines: [
        { id: 'l1', from: 'host', text: 'hi' },
        { id: 'l2', from: 'spectator', name: 'Carol', text: 'hello' },
        { id: 'l3', from: 'guest', text: 'rolled a D20', roll: { kind: 'die', max: 20, results: [7] } },
        { id: 'l4', from: 'system', text: 'Turn 2: Bob.' },
      ],
    });
    expect(b?.t === 'backlog' && b.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4']);
  });
  it('rejects bad backlogs and nameless spectator chat', () => {
    expect(ok({ t: 'specChat', id: 'abc123', name: '  ', text: 'hi' })).toBeNull();
    expect(ok({ t: 'backlog', lines: [{ id: 'l1', from: 'admin', text: 'hi' }] })).toBeNull();
    expect(ok({ t: 'backlog', lines: [{ id: 'l1', from: 'host', text: 'x', roll: { kind: 'die', max: 20, results: [21] } }] })).toBeNull();
    expect(ok({ t: 'backlog', lines: new Array(81).fill({ id: 'l1', from: 'host', text: 'x' }) })).toBeNull();
    // A spectator line with no name is dropped, not trusted.
    const b = ok({ t: 'backlog', lines: [{ id: 'l1', from: 'spectator', text: 'hi' }] });
    expect(b?.t === 'backlog' && b.lines).toEqual([]);
  });
});
