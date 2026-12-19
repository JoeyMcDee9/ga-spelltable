/**
 * Watching a match: joins the room as a spectator and gets a direct WebRTC link from each
 * player (their camera and voice, plus their game actions). The game state is rebuilt here
 * from what the players send, by the same rules the players use: only the host's sync and
 * "new game" count, turns only move forward, and so on.
 *
 * A spectator can chat (sent to both players; the host passes it on to other spectators)
 * and ask a player's app what card is at a spot on their table. Nothing else is sent.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { gameReducer, initialGame, type GameState } from './game/gameState';
import { deriveRoom } from './net/crypto';
import { isSignalPayload, PeerLink } from './net/peer';
import { normalizeRoomCode } from './net/roomCode';
import { SignalingClient, type Member } from './net/signaling';
import { describeRoll, newMessageId, parseMessage, PROTOCOL_VERSION, type PeerMessage, type Role } from './protocol';
import { ERROR_TEXT, PING_MS, type Ping, type ScanReply } from './useMatch';

export type SpectateStatus = 'connecting' | 'watching' | 'error';

export interface SpectateOptions {
  name: string;
  serverUrl: string;
  code: string;
}

interface Side {
  pid: string | null;
  link: PeerLink | null;
  stream: MediaStream | null;
  media: { cam: boolean; mic: boolean };
  connected: boolean;
}
const emptySide = (): Side => ({ pid: null, link: null, stream: null, media: { cam: true, mic: true }, connected: false });

export function useSpectate(opts: SpectateOptions) {
  const [status, setStatus] = useState<SpectateStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [game, setGame] = useReducer(gameReducer, null, () => {
    const g = initialGame('host', '');
    return { ...g, players: { host: { ...g.players.host, name: null }, guest: { ...g.players.guest, name: null } } };
  });
  const gameRef = useRef<GameState>(game);
  gameRef.current = game;
  const [sides, setSides] = useState<Record<Role, Side>>({ host: emptySide(), guest: emptySide() });
  const sidesRef = useRef(sides);
  const [pings, setPings] = useState<Ping[]>([]);
  const signal = useRef<SignalingClient | null>(null);
  const scanWaiters = useRef(new Map<number, (r: ScanReply | null) => void>());
  const nextScanId = useRef(1);
  const pingSeq = useRef(0);
  const welcomed = useRef(false);

  const patch = useCallback((role: Role, p: Partial<Side>) => {
    sidesRef.current = { ...sidesRef.current, [role]: { ...sidesRef.current[role], ...p } };
    setSides(sidesRef.current);
  }, []);
  const systemLine = useCallback((text: string) => {
    setGame({ type: 'chat', line: { id: newMessageId(), from: 'system', text, at: Date.now() } });
  }, []);

  const onMessage = useCallback(
    (from: Role, raw: string) => {
      const m = parseMessage(raw);
      if (!m) return;
      const at = Date.now();
      switch (m.t) {
        case 'hello': {
          const first = gameRef.current.players[from].name === null;
          setGame({ type: 'name', who: from, name: m.name });
          if (!first) systemLine(`${m.name} is back.`);
          if (m.v !== PROTOCOL_VERSION) systemLine(`${m.name} is on a different version of the app; some things may not work.`);
          break;
        }
        case 'sync':
          if (from === 'host') setGame({ type: 'sync', players: m.players, turn: m.turn });
          break;
        case 'backlog':
          if (from !== 'host') break;
          for (const l of m.lines) setGame({ type: 'chat', line: { ...l, at } });
          if (!welcomed.current) {
            welcomed.current = true;
            systemLine('You are watching. Chat is open to the players and other spectators.');
          }
          break;
        case 'player':
          setGame({ type: 'player', who: m.who, p: m.p });
          break;
        case 'start':
          if (from === 'host') setGame({ type: 'start', first: m.first, at });
          break;
        case 'turn':
          setGame({ type: 'turn', turn: m.turn, at });
          break;
        case 'chat':
          setGame({ type: 'chat', line: { id: m.id, from, text: m.text, at } });
          break;
        case 'specChat':
          if (from === 'host') setGame({ type: 'chat', line: { id: m.id, from: 'spectator', name: m.name, text: m.text, at } });
          break;
        case 'roll':
          setGame({ type: 'chat', line: { id: m.id, from, text: describeRoll(m.roll), at, roll: m.roll } });
          break;
        case 'ping': {
          const p: Ping = { id: ++pingSeq.current, from, table: m.table, x: m.x, y: m.y };
          setPings((list) => [...list.slice(-8), p]);
          setTimeout(() => setPings((list) => list.filter((q) => q.id !== p.id)), PING_MS);
          break;
        }
        case 'media':
          patch(from, { media: { cam: m.cam, mic: m.mic } });
          break;
        case 'scanRes': {
          const w = scanWaiters.current.get(m.id);
          scanWaiters.current.delete(m.id);
          w?.(m);
          break;
        }
        case 'bye':
          closeSide(from);
          break;
      }
    },
    // closeSide is stable (declared below with useCallback and no changing deps).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [patch, systemLine],
  );

  const closeSide = useCallback(
    (role: Role) => {
      const s = sidesRef.current[role];
      s.link?.close();
      patch(role, { link: null, stream: null, connected: false });
    },
    [patch],
  );

  /** A link to one player. We're the polite side: the player makes the offer. */
  const openSide = useCallback(
    (role: Role, pid: string): PeerLink => {
      sidesRef.current[role].link?.close();
      const link = new PeerLink(true, {
        signal: (payload) => signal.current?.send(payload, pid),
        remoteStream: (stream) => {
          if (sidesRef.current[role].link === link) patch(role, { stream });
        },
        message: (raw) => onMessage(role, raw),
        channelOpen: () => {
          link.send({ t: 'hello', v: PROTOCOL_VERSION, name: opts.name } satisfies PeerMessage);
        },
        state: (s) => {
          if (sidesRef.current[role].link !== link) return;
          patch(role, { connected: s === 'connected' });
        },
      });
      patch(role, { pid, link, stream: null, connected: false });
      return link;
    },
    [onMessage, opts.name, patch],
  );

  useEffect(() => {
    let cancelled = false;
    const normalized = normalizeRoomCode(opts.code);
    if (!normalized) {
      setStatus('error');
      setError('That room code is not valid.');
      return;
    }
    const roleOf = new Map<string, Member['role']>();
    void deriveRoom(normalized).then((keys) => {
      if (cancelled) return;
      const client = new SignalingClient(
        opts.serverUrl,
        keys,
        { create: false, spectate: true, name: opts.name },
        {
          onJoined: (_r, members) => {
            setStatus('watching');
            for (const m of members) roleOf.set(m.pid, m.role);
          },
          onPeerJoined: (m) => roleOf.set(m.pid, m.role),
          onPeerLeft: (m) => {
            roleOf.delete(m.pid);
            if (m.role === 'spectator') return;
            const s = sidesRef.current[m.role];
            if (s.pid === m.pid && !s.connected) closeSide(m.role);
          },
          onMessage: async (msg, from) => {
            const role = roleOf.get(from);
            if (!isSignalPayload(msg) || (role !== 'host' && role !== 'guest')) return;
            // A new player (or their restarted app, with a new session) starts a new link.
            let link = sidesRef.current[role].pid === from ? sidesRef.current[role].link : null;
            if (!link || (link.remoteSid && link.remoteSid !== msg.sid)) link = openSide(role, from);
            link.remoteSid ??= msg.sid;
            await link.handleSignal(msg);
          },
          onError: (reason) => {
            setStatus('error');
            setError(ERROR_TEXT[reason] ?? 'Connection error.');
          },
        },
      );
      signal.current = client;
      client.connect();
    });
    return () => {
      cancelled = true;
      for (const r of ['host', 'guest'] as const) sidesRef.current[r].link?.close();
      signal.current?.close();
      signal.current = null;
    };
    // One room per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Chat: to both players (the host passes it on to the other spectators). */
  const chat = useCallback(
    (text: string) => {
      const clean = text.trim().slice(0, 500);
      if (!clean) return;
      const id = newMessageId();
      setGame({ type: 'chat', line: { id, from: 'spectator', name: opts.name, text: clean, at: Date.now() } });
      for (const r of ['host', 'guest'] as const) sidesRef.current[r].link?.send({ t: 'chat', id, text: clean } satisfies PeerMessage);
    },
    [opts.name],
  );

  /** Ask a player's app what card is at (x, y) (0..1) on their camera. Null on timeout. */
  const requestScan = useCallback((table: Role, x: number, y: number, timeoutMs = 4000): Promise<ScanReply | null> => {
    const link = sidesRef.current[table].link;
    const id = nextScanId.current++;
    if (!link?.send({ t: 'scanReq', id, x, y } satisfies PeerMessage)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        scanWaiters.current.delete(id);
        resolve(null);
      }, timeoutMs);
      scanWaiters.current.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
  }, []);

  return { status, error, code: normalizeRoomCode(opts.code), game, sides, pings, chat, requestScan };
}

export type Spectate = ReturnType<typeof useSpectate>;
