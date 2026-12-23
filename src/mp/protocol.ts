/**
 * Messages the two players' apps send each other over the (encrypted) WebRTC data channel.
 * Everything from the peer is untrusted: parseMessage() checks shape, types and sizes, and
 * cards are referred to by id only — the receiver looks them up in its own card index, so a
 * peer can never make us load an arbitrary URL.
 */
import { sanitizeName } from '../profile/profile';

export type Role = 'host' | 'guest';
export const otherRole = (r: Role): Role => (r === 'host' ? 'guest' : 'host');

/** Bump when messages change incompatibly; shown to players if versions differ. */
export const PROTOCOL_VERSION = 1;
export const MAX_CHAT = 500;
/** Dice in the chat's dice menu. */
export const DICE = [4, 6, 8, 10, 12, 20] as const;
/** Highest number the random-number picker allows. */
export const MAX_PICK = 1_000_000;
/** Most numbers one pick can draw. */
export const MAX_PICK_COUNT = 100;

/**
 * A die roll, or a draw of several different numbers from 1..max, made by the sender and
 * shown in both chat logs. `results` is in draw order; a die has exactly one.
 */
export interface Roll {
  kind: 'die' | 'number';
  max: number;
  results: number[];
}
const MAX_RAW = 64 * 1024;
const MAX_DAMAGE = 999;

export interface PlayerWire {
  damage: number;
  life: number;
  /** Card key of the champion ("<card id>" or "<card id>:back"), or null. */
  championKey: string | null;
}

export interface TurnState {
  player: Role;
  /** Turn number, from 1. A turn message only applies if its number is higher. */
  n: number;
}

/** A chat line as sent to an arriving spectator. */
export interface BacklogLine {
  id: string;
  from: Role | 'system' | 'spectator';
  /** Spectator lines: who wrote it. */
  name?: string;
  text: string;
  roll?: Roll;
}
export const MAX_BACKLOG = 80;

export type ScanFailure = 'nocard' | 'unrecognised' | 'busy' | 'nocamera';

/** Virtual tabletop: the whole graveyard or banishment that was clicked, top card first; null = a face-down card (never named). */
export interface PileWire {
  zone: 'graveyard' | 'banishment';
  cards: (string | null)[];
}
/** The most cards a pile in a reply can list. */
export const MAX_PILE = 300;

export type PeerMessage =
  | { t: 'hello'; v: number; name: string }
  /** Host → guest after (re)connecting: the host's copy of the shared game state wins. */
  | { t: 'sync'; players: Record<Role, PlayerWire>; turn: TurnState | null }
  | { t: 'player'; who: Role; p: PlayerWire }
  | { t: 'start'; first: Role }
  | { t: 'turn'; turn: TurnState }
  | { t: 'chat'; id: string; text: string }
  | { t: 'roll'; id: string; roll: Roll }
  /** Player → spectators: a spectator's chat line, passed on to the other spectators. */
  | { t: 'specChat'; id: string; name: string; text: string }
  /** Host → a spectator who just arrived: recent chat. */
  | { t: 'backlog'; lines: BacklogLine[] }
  /** "Look here": a point on one player's table (x, y are 0..1 of that table's video frame). */
  | { t: 'ping'; table: Role; x: number; y: number }
  | { t: 'media'; cam: boolean; mic: boolean }
  /** "What card is at (x, y) on your camera?" x, y are 0..1 of the video frame. */
  | { t: 'scanReq'; id: number; x: number; y: number }
  | { t: 'scanRes'; id: number; ok: true; edition: string; confidence: 'strong' | 'possible'; alts: string[]; quad: [number, number][]; pile?: PileWire }
  | { t: 'scanRes'; id: number; ok: false; reason: ScanFailure; pile?: PileWire }
  | { t: 'bye' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRole = (v: unknown): v is Role => v === 'host' || v === 'guest';
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(v);
export const isCardKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{2,40}(:back)?$/.test(v);

function player(v: unknown): PlayerWire | null {
  if (!isObj(v) || !isInt(v.damage, 0, MAX_DAMAGE) || !isInt(v.life, 1, 99)) return null;
  if (v.championKey !== null && !isCardKey(v.championKey)) return null;
  return { damage: v.damage, life: v.life, championKey: v.championKey as string | null };
}
function turn(v: unknown): TurnState | null {
  return isObj(v) && isRole(v.player) && isInt(v.n, 1, 100000) ? { player: v.player, n: v.n } : null;
}

/** Parse and check one message from the peer. Anything malformed returns null and is ignored. */
export function parseMessage(raw: unknown): PeerMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_RAW) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  switch (m.t) {
    case 'hello': {
      if (!isInt(m.v, 1, 1000) || typeof m.name !== 'string') return null;
      const name = sanitizeName(m.name);
      return name ? { t: 'hello', v: m.v, name } : null;
    }
    case 'sync': {
      if (!isObj(m.players)) return null;
      const host = player(m.players.host);
      const guest = player(m.players.guest);
      const t = m.turn === null ? null : turn(m.turn);
      if (!host || !guest || (m.turn !== null && !t)) return null;
      return { t: 'sync', players: { host, guest }, turn: t };
    }
    case 'player': {
      const p = player(m.p);
      return isRole(m.who) && p ? { t: 'player', who: m.who, p } : null;
    }
    case 'start':
      return isRole(m.first) ? { t: 'start', first: m.first } : null;
    case 'turn': {
      const t = turn(m.turn);
      return t ? { t: 'turn', turn: t } : null;
    }
    case 'chat': {
      if (!isId(m.id) || typeof m.text !== 'string') return null;
      const text = cleanChat(m.text);
      return text ? { t: 'chat', id: m.id, text } : null;
    }
    case 'roll': {
      const roll = parseRoll(m.roll);
      return isId(m.id) && roll ? { t: 'roll', id: m.id, roll } : null;
    }
    case 'specChat': {
      if (!isId(m.id) || typeof m.text !== 'string' || typeof m.name !== 'string') return null;
      const text = cleanChat(m.text);
      const name = sanitizeName(m.name);
      return text && name ? { t: 'specChat', id: m.id, name, text } : null;
    }
    case 'backlog': {
      if (!Array.isArray(m.lines) || m.lines.length > MAX_BACKLOG) return null;
      const lines: BacklogLine[] = [];
      for (const l of m.lines as unknown[]) {
        if (!isObj(l) || !isId(l.id) || typeof l.text !== 'string') return null;
        if (l.from !== 'system' && l.from !== 'spectator' && !isRole(l.from)) return null;
        const text = cleanChat(l.text);
        if (!text) continue;
        const line: BacklogLine = { id: l.id, from: l.from as BacklogLine['from'], text };
        if (l.from === 'spectator') {
          const name = typeof l.name === 'string' ? sanitizeName(l.name) : '';
          if (!name) continue;
          line.name = name;
        }
        if (l.roll !== undefined) {
          const roll = parseRoll(l.roll);
          if (!roll) return null;
          line.roll = roll;
        }
        lines.push(line);
      }
      return { t: 'backlog', lines };
    }
    case 'ping':
      return isRole(m.table) && isUnit(m.x) && isUnit(m.y) ? { t: 'ping', table: m.table, x: m.x, y: m.y } : null;
    case 'media':
      return typeof m.cam === 'boolean' && typeof m.mic === 'boolean' ? { t: 'media', cam: m.cam, mic: m.mic } : null;
    case 'scanReq':
      return isInt(m.id, 0, 1e9) && isUnit(m.x) && isUnit(m.y) ? { t: 'scanReq', id: m.id, x: m.x, y: m.y } : null;
    case 'scanRes': {
      if (!isInt(m.id, 0, 1e9)) return null;
      const pile = m.pile === undefined ? undefined : parsePile(m.pile);
      if (pile === null) return null;
      if (m.ok === false) {
        const reasons: ScanFailure[] = ['nocard', 'unrecognised', 'busy', 'nocamera'];
        return reasons.includes(m.reason as ScanFailure) ? { t: 'scanRes', id: m.id, ok: false, reason: m.reason as ScanFailure, ...(pile && { pile }) } : null;
      }
      if (m.ok !== true || !isId(m.edition) || (m.confidence !== 'strong' && m.confidence !== 'possible')) return null;
      if (!Array.isArray(m.alts) || m.alts.length > 5 || !m.alts.every(isId)) return null;
      if (!Array.isArray(m.quad) || m.quad.length !== 4 || !m.quad.every((p) => Array.isArray(p) && p.length === 2 && isUnit(p[0]) && isUnit(p[1]))) return null;
      return { t: 'scanRes', id: m.id, ok: true, edition: m.edition, confidence: m.confidence, alts: m.alts as string[], quad: m.quad as [number, number][], ...(pile && { pile }) };
    }
    case 'bye':
      return { t: 'bye' };
    default:
      return null;
  }
}

function parsePile(p: unknown): PileWire | null {
  if (!isObj(p) || (p.zone !== 'graveyard' && p.zone !== 'banishment')) return null;
  if (!Array.isArray(p.cards) || p.cards.length > MAX_PILE || !p.cards.every((c) => c === null || isId(c))) return null;
  return { zone: p.zone, cards: p.cards as (string | null)[] };
}

function parseRoll(r: unknown): Roll | null {
  if (!isObj(r)) return null;
  const okMax = r.kind === 'die' ? (DICE as readonly number[]).includes(r.max as number) : r.kind === 'number' && isInt(r.max, 1, MAX_PICK);
  if (!okMax || !Array.isArray(r.results)) return null;
  const max = r.max as number;
  const results = r.results as unknown[];
  const okCount = r.kind === 'die' ? results.length === 1 : results.length >= 1 && results.length <= Math.min(MAX_PICK_COUNT, max);
  if (!okCount || !results.every((v) => isInt(v, 1, max)) || new Set(results).size !== results.length) return null;
  return { kind: r.kind as Roll['kind'], max, results: results as number[] };
}

/** Chat text: no control characters (newlines kept), trimmed, capped. */
export function cleanChat(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f‪-‮]/g, '').trim().slice(0, MAX_CHAT);
}

export function newMessageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

/** A fair random whole number from 1 to max (crypto random, no modulo bias). */
export function randomInt(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return (buf[0] % max) + 1;
  }
}

/**
 * Draw `count` different numbers from 1..max: roll one from the pool, take it out of the
 * pool, roll again from what's left. (A partial Fisher–Yates shuffle; the pool is kept as a
 * sparse map so a pool of a million doesn't need a million-entry array.)
 */
export function drawNumbers(count: number, max: number): number[] {
  const moved = new Map<number, number>(); // pool position → number now there, if not its own
  const at = (i: number) => moved.get(i) ?? i;
  const out: number[] = [];
  for (let left = max; out.length < count && left > 0; left--) {
    const i = randomInt(left); // a position in the remaining pool 1..left
    out.push(at(i));
    moved.set(i, at(left)); // fill the gap with the pool's last number; the pool shrinks by one
  }
  return out;
}

export function describeRoll(r: Roll): string {
  if (r.kind === 'die') return `rolled a D${r.max}`;
  const n = r.results.length;
  return n === 1 ? `picked a number from 1 to ${r.max.toLocaleString()}` : `picked ${n} numbers from 1 to ${r.max.toLocaleString()}`;
}
