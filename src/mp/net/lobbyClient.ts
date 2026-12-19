/**
 * The lobby's connection to the matchmaking server: a live list of public rooms, and
 * "claim" to get a public room's code so we can join it. Reconnects on its own.
 */
import { normalizeRoomCode } from './roomCode';

export interface PublicRoom {
  id: string;
  name: string;
  host: string;
  /** Player 2's name once the game is on, else null. */
  guest: string | null;
  /** A player seat is free. */
  open: boolean;
  /** Spectators allowed and there's room for one more. */
  watchable: boolean;
  watchers: number;
  /** When it was listed (server clock, ms). */
  since: number;
}

export type LobbyStatus = 'connecting' | 'live' | 'unreachable';
export type ClaimResult = { ok: true; code: string } | { ok: false; reason: 'gone' | 'full' | 'no-spectators' | 'unreachable' };

const isRoom = (v: unknown): v is PublicRoom => {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.name === 'string' &&
    typeof r.host === 'string' &&
    (r.guest === null || typeof r.guest === 'string') &&
    typeof r.open === 'boolean' &&
    typeof r.watchable === 'boolean' &&
    typeof r.watchers === 'number' &&
    typeof r.since === 'number'
  );
};

export class LobbyClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private claims = new Map<string, (r: ClaimResult) => void>();

  constructor(
    private readonly url: string,
    private readonly onRooms: (rooms: PublicRoom[]) => void,
    private readonly onStatus: (s: LobbyStatus) => void,
  ) {}

  connect(): void {
    if (this.closed) return;
    this.onStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.onStatus('unreachable');
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      ws.send(JSON.stringify({ t: 'watch' }));
    };
    ws.onmessage = (ev) => {
      let m: { t?: string; rooms?: unknown; id?: string; code?: string; reason?: string };
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.t === 'rooms' && Array.isArray(m.rooms)) {
        this.onStatus('live');
        this.onRooms(m.rooms.filter(isRoom).slice(0, 200));
      } else if (m.t === 'claimed' && typeof m.id === 'string') {
        const code = normalizeRoomCode(String(m.code ?? ''));
        this.settle(m.id, code ? { ok: true, code } : { ok: false, reason: 'gone' });
      } else if (m.t === 'claim-failed' && typeof m.id === 'string') {
        this.settle(m.id, { ok: false, reason: m.reason === 'full' ? 'full' : m.reason === 'no-spectators' ? 'no-spectators' : 'gone' });
      }
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.onStatus('unreachable');
      for (const id of [...this.claims.keys()]) this.settle(id, { ok: false, reason: 'unreachable' });
      this.retryTimer = setTimeout(() => this.connect(), Math.min(10000, 1000 * 2 ** this.retries++));
    };
  }

  /** Ask for a public room's code, to play or (watch) to spectate. */
  claim(id: string, watch = false): Promise<ClaimResult> {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, reason: 'unreachable' });
    return new Promise((resolve) => {
      this.claims.get(id)?.({ ok: false, reason: 'gone' });
      this.claims.set(id, resolve);
      this.ws!.send(JSON.stringify({ t: 'claim', id, watch }));
      setTimeout(() => this.settle(id, { ok: false, reason: 'unreachable' }), 8000);
    });
  }

  private settle(id: string, r: ClaimResult): void {
    const done = this.claims.get(id);
    if (!done) return;
    this.claims.delete(id);
    done(r);
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = null;
  }
}
