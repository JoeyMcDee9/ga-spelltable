/**
 * Client for the signaling relay (server/signal.mjs). Joins the room named by the hashed
 * room code and passes sealed (end-to-end encrypted) messages to and from the others in it.
 * Everyone has a peer id (pid), kept across reconnects; messages are addressed by pid.
 *
 * Only needed to set up or repair the WebRTC connection: once the players are connected,
 * losing the relay doesn't drop the call. If the socket closes unexpectedly it reconnects
 * and rejoins on its own.
 */
import type { Role } from '../protocol';
import { open, seal, type RoomKeys } from './crypto';

export type SignalError = 'full' | 'no-room' | 'taken' | 'no-spectators' | 'unreachable' | 'expired' | 'bad-request' | 'rate-limit';
export type MemberRole = Role | 'spectator';
export interface Member {
  pid: string;
  role: MemberRole;
}

export interface SignalHandlers {
  /** In the room. `members` is everyone else there. */
  onJoined: (role: MemberRole, members: Member[]) => void;
  onPeerJoined: (m: Member) => void;
  onPeerLeft: (m: Member) => void;
  /** A decrypted message from someone in the room. Handled one at a time, in order. */
  onMessage: (msg: unknown, from: string) => void | Promise<void>;
  onError: (reason: SignalError) => void;
  /** The relay connection dropped and is being retried (the call itself may be fine). */
  onRelayLost?: () => void;
}

/** Puts a room in the public lobby list (host only). The code is how claimers get in. */
export interface RoomListing {
  name: string;
  host: string;
  /** The room code without dashes. */
  code: string;
}

export interface JoinOptions {
  /** Create the room (as host). */
  create: boolean;
  /** Join as a spectator. */
  spectate?: boolean;
  /** Creating: let spectators in. */
  allowSpectators?: boolean;
  /** Our display name (the lobby shows it for public rooms). */
  name?: string;
  listing?: RoomListing;
}

const isRole = (r: unknown): r is MemberRole => r === 'host' || r === 'guest' || r === 'spectator';
const asMember = (v: unknown): Member | null => {
  const m = v as { pid?: unknown; role?: unknown } | null;
  return m && typeof m.pid === 'string' && isRole(m.role) ? { pid: m.pid, role: m.role } : null;
};

/** A random peer id for this app session. */
export function newPeerId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
}

export class SignalingClient {
  private ws: WebSocket | null = null;
  private inbox: Promise<void> = Promise.resolve();
  private outbox: Promise<void> = Promise.resolve();
  private closed = false;
  private everJoined = false;
  private role: MemberRole | null = null;
  readonly pid = newPeerId();
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Create the room on the next join (first join as host, or a host whose room vanished). */
  private createNext: boolean;

  constructor(
    private readonly url: string,
    private readonly keys: RoomKeys,
    private readonly opts: JoinOptions,
    private readonly h: SignalHandlers,
  ) {
    this.createNext = opts.create;
  }

  connect(): void {
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.h.onError('unreachable');
      return;
    }
    this.ws = ws;
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          t: 'join',
          room: this.keys.roomId,
          pid: this.pid,
          create: this.createNext,
          spectate: this.opts.spectate === true,
          allowSpectators: this.opts.allowSpectators === true,
          name: this.opts.name,
          listing: this.opts.listing,
        }),
      );
    ws.onmessage = (ev) => {
      let msg: { t?: string; role?: unknown; pid?: unknown; from?: unknown; members?: unknown; data?: unknown; reason?: SignalError };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      switch (msg.t) {
        case 'joined': {
          if (!isRole(msg.role)) break;
          this.everJoined = true;
          this.createNext = false;
          this.retries = 0;
          this.role = msg.role;
          const members = Array.isArray(msg.members) ? msg.members.map(asMember).filter((m): m is Member => !!m) : [];
          this.h.onJoined(msg.role, members);
          break;
        }
        case 'peer-joined':
        case 'peer-left': {
          const m = asMember(msg);
          if (m) (msg.t === 'peer-joined' ? this.h.onPeerJoined : this.h.onPeerLeft)(m);
          break;
        }
        case 'relay': {
          const data = msg.data;
          const from = msg.from;
          if (typeof data !== 'string' || typeof from !== 'string') break;
          this.inbox = this.inbox.then(async () => {
            const value = await open(this.keys, data);
            if (value !== null) await this.h.onMessage(value, from);
          }).catch((err) => console.warn('signaling message failed', err));
          break;
        }
        case 'error':
          // A host whose room vanished while reconnecting makes it again.
          if (msg.reason === 'no-room' && this.everJoined) {
            ws.onclose = null;
            ws.close();
            if (this.role === 'host') {
              // Our room vanished while we were away (e.g. the server restarted): make it again.
              this.createNext = true;
              this.connect();
            } else {
              // The host hasn't made it again yet: keep trying.
              this.h.onRelayLost?.();
              this.retryTimer = setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** this.retries++));
            }
            return;
          }
          this.closed = true;
          this.h.onError(msg.reason ?? 'bad-request');
          break;
      }
    };
    ws.onclose = (ev) => {
      if (this.closed) return;
      if (ev.code === 4001) return; // replaced by our own newer connection
      if (!this.everJoined) {
        this.closed = true;
        this.h.onError('unreachable');
        return;
      }
      this.h.onRelayLost?.();
      const delay = Math.min(15000, 500 * 2 ** this.retries++);
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  /** Seal and send a message to one person in the room (dropped if they aren't there). */
  send(value: unknown, to: string): void {
    this.outbox = this.outbox.then(async () => {
      const data = await seal(this.keys, value);
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'relay', to, data }));
    }).catch((err) => console.warn('signaling send failed', err));
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = null;
  }
}
