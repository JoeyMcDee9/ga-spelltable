/**
 * The shared game state of a two-player match. Both apps run the same reducer on the same
 * actions (their own, and the peer's from the data channel), so both screens agree.
 * Pure: no I/O, no clocks except the `at` passed in.
 */
import type { PlayerWire, Role, Roll, TurnState } from '../protocol';
import { otherRole } from '../protocol';

export interface MatchPlayer extends PlayerWire {
  /** Display name; null until we've heard the peer's hello. */
  name: string | null;
}

export interface ChatLine {
  id: string;
  from: Role | 'system' | 'spectator';
  /** Spectator lines: who wrote it. */
  name?: string;
  text: string;
  /** ms since epoch, local clock of the receiving app. */
  at: number;
  /** Set for a die roll / random number; `text` then describes it. */
  roll?: Roll;
}

export interface GameState {
  players: Record<Role, MatchPlayer>;
  /** Null until the host starts the game. */
  turn: TurnState | null;
  chat: ChatLine[];
}

export type GameAction =
  /** Seat ourselves once the server tells us our role. */
  | { type: 'reset'; me: Role; name: string }
  | { type: 'name'; who: Role; name: string }
  | { type: 'player'; who: Role; p: PlayerWire }
  | { type: 'sync'; players: Record<Role, PlayerWire>; turn: TurnState | null }
  | { type: 'start'; first: Role; at: number }
  | { type: 'turn'; turn: TurnState; at: number }
  | { type: 'chat'; line: ChatLine };

const MAX_CHAT_LINES = 300;
export const DEFAULT_LIFE = 20;

const freshPlayer = (name: string | null): MatchPlayer => ({ name, damage: 0, life: DEFAULT_LIFE, championKey: null });

export function initialGame(me: Role, myName: string): GameState {
  return {
    players: { host: freshPlayer(me === 'host' ? myName : null), guest: freshPlayer(me === 'guest' ? myName : null) },
    turn: null,
    chat: [],
  };
}

export const nameOf = (s: GameState, who: Role) => s.players[who].name ?? (who === 'host' ? 'Player 1' : 'Player 2');

export function wire(p: MatchPlayer): PlayerWire {
  return { damage: p.damage, life: p.life, championKey: p.championKey };
}

function addLine(chat: ChatLine[], line: ChatLine): ChatLine[] {
  if (chat.some((l) => l.id === line.id)) return chat;
  const next = [...chat, line];
  return next.length > MAX_CHAT_LINES ? next.slice(next.length - MAX_CHAT_LINES) : next;
}

const system = (s: GameState, text: string, at: number, id: string): GameState => ({
  ...s,
  chat: addLine(s.chat, { id, from: 'system', text, at }),
});

export function gameReducer(s: GameState, a: GameAction): GameState {
  switch (a.type) {
    case 'reset':
      return initialGame(a.me, a.name);
    case 'name':
      return { ...s, players: { ...s.players, [a.who]: { ...s.players[a.who], name: a.name } } };
    case 'player':
      return { ...s, players: { ...s.players, [a.who]: { ...s.players[a.who], ...a.p } } };
    case 'sync':
      return {
        ...s,
        players: { host: { ...s.players.host, ...a.players.host }, guest: { ...s.players.guest, ...a.players.guest } },
        turn: a.turn,
      };
    case 'start': {
      const next: GameState = {
        ...s,
        players: { host: { ...s.players.host, damage: 0 }, guest: { ...s.players.guest, damage: 0 } },
        turn: { player: a.first, n: 1 },
      };
      return system(next, `New game. ${nameOf(s, a.first)} goes first.`, a.at, `start-${a.at}`);
    }
    case 'turn': {
      if (s.turn && a.turn.n <= s.turn.n) return s;
      return system({ ...s, turn: a.turn }, `Turn ${a.turn.n}: ${nameOf(s, a.turn.player)}.`, a.at, `turn-${a.turn.n}`);
    }
    case 'chat':
      return { ...s, chat: addLine(s.chat, a.line) };
  }
}

/** The turn after `turn` (the other player, number + 1). */
export function nextTurn(turn: TurnState): TurnState {
  return { player: otherRole(turn.player), n: turn.n + 1 };
}
