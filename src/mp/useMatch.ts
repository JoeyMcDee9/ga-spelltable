/**
 * One multiplayer match, from a player's side: joins the room through the signaling relay,
 * sets up the direct WebRTC link to the other player, and keeps the shared game state in
 * sync over its data channel. Local actions are applied here first and then sent.
 *
 * Spectators get their own direct link from each player: both players send them their
 * camera and voice, and their own game actions. The host also sends the game state and
 * recent chat when a spectator arrives. Spectators can chat and ask what card is where;
 * nothing else they send is acted on.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { gameReducer, initialGame, nameOf, nextTurn, wire, type ChatLine, type GameAction, type GameState } from './game/gameState';
import { deriveRoom } from './net/crypto';
import { isSignalPayload, PeerLink, type LinkState, type SignalPayload } from './net/peer';
import { compactRoomCode, normalizeRoomCode } from './net/roomCode';
import { SignalingClient, type Member, type MemberRole, type SignalError } from './net/signaling';
import {
  describeRoll,
  drawNumbers,
  MAX_BACKLOG,
  newMessageId,
  otherRole,
  parseMessage,
  PROTOCOL_VERSION,
  type BacklogLine,
  type PeerMessage,
  type PlayerWire,
  type Role,
  type Roll,
} from './protocol';

export type MatchStatus =
  /** Deriving keys / reaching the relay. */
  | 'connecting'
  /** In the room, waiting for the other player. */
  | 'waiting'
  /** Both in the room; the direct connection is being set up. */
  | 'linking'
  | 'connected'
  /** The direct connection dropped; trying to recover. */
  | 'reconnecting'
  /** The other player left the room; waiting for them to come back. */
  | 'peer-left'
  | 'error';

export type ScanReply = Extract<PeerMessage, { t: 'scanRes' }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ScanAnswer = DistributiveOmit<ScanReply, 'id' | 't'>;
export type ScanResponder = (x: number, y: number) => Promise<ScanAnswer>;

/** A "look here" marker on one player's table, shown for a few seconds on every screen. */
export interface Ping {
  id: number;
  /** Who pointed. */
  from: Role;
  /** Whose table it's on. */
  table: Role;
  /** 0..1 of that table's video frame. */
  x: number;
  y: number;
}
export const PING_MS = 2600;
const PING_GAP_MS = 200;
/** Video to each spectator is capped, so watchers cost each player less upload. */
export const SPECTATOR_VIDEO_KBPS = 1200;

export interface MatchOptions {
  name: string;
  serverUrl: string;
  /** Join this code, or create a new room (as host) when it's absent. */
  joinCode?: string;
  createCode?: string;
  /** Creating: list the room in the public lobby under this name. Absent = private (code only). */
  publicName?: string;
  /** Creating: let spectators watch. */
  allowSpectators?: boolean;
  /** Join `joinCode` as a spectator (see useSpectate). */
  spectate?: boolean;
}

export interface Spectator {
  pid: string;
  /** Null until their app says hello. */
  name: string | null;
}

export const ERROR_TEXT: Record<SignalError, string> = {
  full: 'That room is full.',
  'no-room': 'No room with that code. Check the code, or ask your opponent to create the room first.',
  taken: 'That room code is already in use. Create a new room.',
  'no-spectators': "That room doesn't allow spectators.",
  unreachable: "Couldn't reach the matchmaking server. Is it running? (Check the server address under Advanced.)",
  expired: 'The room expired. Create a new one.',
  'bad-request': 'The matchmaking server refused the request.',
  'rate-limit': 'Too many messages; the server disconnected us.',
};

/** Starts a new session when the other side's session id changes (their app restarted). */
async function feedSignal(get: () => PeerLink | null, reopen: () => PeerLink, msg: SignalPayload): Promise<void> {
  let link = get();
  if (!link || (link.remoteSid && link.remoteSid !== msg.sid)) link = reopen();
  link.remoteSid ??= msg.sid;
  await link.handleSignal(msg);
}

/** Recent chat for an arriving spectator, kept under the message size limit. */
function backlog(chat: ChatLine[]): BacklogLine[] {
  const lines: BacklogLine[] = [];
  let size = 0;
  for (const l of chat.slice(-MAX_BACKLOG).reverse()) {
    const b: BacklogLine = { id: l.id, from: l.from, text: l.text, ...(l.name ? { name: l.name } : {}), ...(l.roll ? { roll: l.roll } : {}) };
    size += JSON.stringify(b).length;
    if (size > 50_000) break;
    lines.unshift(b);
  }
  return lines;
}

export function useMatch(opts: MatchOptions) {
  const code = opts.joinCode ?? opts.createCode ?? '';
  const [status, setStatusState] = useState<MatchStatus>('connecting');
  const statusRef = useRef<MatchStatus>('connecting');
  const setStatus = useCallback((s: MatchStatus) => {
    statusRef.current = s;
    setStatusState(s);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [pings, setPings] = useState<Ping[]>([]);
  const pingSeq = useRef(0);
  const lastPing = useRef(0);
  const addPing = useRef((from: Role, table: Role, x: number, y: number) => {
    const p: Ping = { id: ++pingSeq.current, from, table, x, y };
    // Keep a few at most per player, so a flood can't pile up.
    setPings((list) => [...list.filter((q) => q.from !== from).slice(-6), ...list.filter((q) => q.from === from).slice(-2), p]);
    setTimeout(() => setPings((list) => list.filter((q) => q.id !== p.id)), PING_MS);
  });
  const [game, setGame] = useReducer(gameReducer, null, () => initialGame('host', opts.name));
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteMedia, setRemoteMedia] = useState({ cam: true, mic: true });
  const [safety, setSafety] = useState<string[] | null>(null);
  const [relayLost, setRelayLost] = useState(false);
  const [spectators, setSpectators] = useState<Spectator[]>([]);

  const roleRef = useRef<Role | null>(null);
  const gameRef = useRef<GameState>(game);
  gameRef.current = game;
  const signal = useRef<SignalingClient | null>(null);
  const peer = useRef<PeerLink | null>(null);
  /** The other player's peer id, while they're in the room. */
  const otherPid = useRef<string | null>(null);
  /** Who is in the room, by peer id. */
  const roster = useRef(new Map<string, MemberRole>());
  const watching = useRef(new Map<string, { link: PeerLink; name: string | null; answering: boolean }>());
  const tracks = useRef<{ video: MediaStreamTrack | null; audio: MediaStreamTrack | null }>({ video: null, audio: null });
  const media = useRef({ cam: true, mic: true });
  const scanWaiters = useRef(new Map<number, (r: ScanReply | null) => void>());
  const scanResponder = useRef<ScanResponder | null>(null);
  /** Answering the other player's card question (one at a time). */
  const playerBusy = useRef({ answering: false });
  const nextScanId = useRef(1);
  const seated = useRef(false);
  /** Is the other player in the room (per the relay)? */
  const peerInRoom = useRef(false);

  const send = useCallback((msg: PeerMessage) => peer.current?.send(msg) ?? false, []);
  /** To every spectator. */
  const toSpectators = useCallback((msg: PeerMessage, except?: string) => {
    for (const [pid, w] of watching.current) if (pid !== except) w.link.send(msg);
  }, []);
  const systemLine = useCallback((text: string) => {
    setGame({ type: 'chat', line: { id: newMessageId(), from: 'system', text, at: Date.now() } });
  }, []);
  const refreshSpectators = useCallback(() => {
    setSpectators([...watching.current].map(([pid, w]) => ({ pid, name: w.name })));
  }, []);

  /** Identify the card at (x, y) on our camera for the other player or a spectator. */
  const answerScan = useCallback((reply: (msg: PeerMessage) => void, id: number, x: number, y: number, busy: { answering: boolean }) => {
    const responder = scanResponder.current;
    if (!responder) return reply({ t: 'scanRes', id, ok: false, reason: 'nocamera' });
    if (busy.answering) return reply({ t: 'scanRes', id, ok: false, reason: 'busy' });
    busy.answering = true;
    responder(x, y)
      .then((res) => reply({ ...res, t: 'scanRes', id }))
      .catch(() => reply({ t: 'scanRes', id, ok: false, reason: 'unrecognised' }))
      .finally(() => (busy.answering = false));
  }, []);

  // ---- incoming game messages from the other player ----
  const onPeerMessage = useCallback(
    (raw: string) => {
      const m = parseMessage(raw);
      const me = roleRef.current;
      if (!m || !me) return;
      const them = otherRole(me);
      const at = Date.now();
      switch (m.t) {
        case 'hello': {
          const first = gameRef.current.players[them].name === null;
          setGame({ type: 'name', who: them, name: m.name });
          if (first) systemLine(`${m.name} joined.`);
          else systemLine(`${m.name} is back.`);
          if (m.v !== PROTOCOL_VERSION) systemLine(`${m.name} is on a different version of the app; some things may not work.`);
          break;
        }
        case 'sync':
          if (me === 'guest') setGame({ type: 'sync', players: m.players, turn: m.turn });
          break;
        case 'player':
          setGame({ type: 'player', who: m.who, p: m.p });
          break;
        case 'start':
          // Only the host starts games.
          if (them === 'host') setGame({ type: 'start', first: m.first, at });
          break;
        case 'turn':
          setGame({ type: 'turn', turn: m.turn, at });
          break;
        case 'chat':
          setGame({ type: 'chat', line: { id: m.id, from: them, text: m.text, at } });
          break;
        case 'specChat':
          setGame({ type: 'chat', line: { id: m.id, from: 'spectator', name: m.name, text: m.text, at } });
          break;
        case 'ping':
          addPing.current(them, m.table, m.x, m.y);
          break;
        case 'roll':
          setGame({ type: 'chat', line: { id: m.id, from: them, text: describeRoll(m.roll), at, roll: m.roll } });
          break;
        case 'media':
          setRemoteMedia({ cam: m.cam, mic: m.mic });
          break;
        case 'scanReq':
          answerScan(send, m.id, m.x, m.y, playerBusy.current);
          break;
        case 'scanRes': {
          const w = scanWaiters.current.get(m.id);
          scanWaiters.current.delete(m.id);
          w?.(m);
          break;
        }
        case 'bye':
          // They pressed Leave: end the call now rather than waiting for it to time out.
          peerGone.current();
          break;
      }
    },
    [send, systemLine, answerScan],
  );

  // ---- incoming messages from a spectator (only chat and card questions count) ----
  const onSpectatorMessage = useCallback(
    (pid: string, raw: string) => {
      const w = watching.current.get(pid);
      const m = parseMessage(raw);
      if (!w || !m) return;
      switch (m.t) {
        case 'hello':
          if (w.name === null) systemLine(`${m.name} is watching.`);
          w.name = m.name;
          refreshSpectators();
          break;
        case 'chat': {
          if (!w.name) return;
          setGame({ type: 'chat', line: { id: m.id, from: 'spectator', name: w.name, text: m.text, at: Date.now() } });
          // The host passes it on to the other spectators (each player hears it directly).
          if (roleRef.current === 'host') toSpectators({ t: 'specChat', id: m.id, name: w.name, text: m.text }, pid);
          break;
        }
        case 'scanReq':
          answerScan((msg) => w.link.send(msg), m.id, m.x, m.y, w);
          break;
      }
    },
    [systemLine, refreshSpectators, toSpectators, answerScan],
  );

  // ---- connection lifecycle ----
  const closePeer = useCallback(() => {
    peer.current?.close();
    peer.current = null;
    setRemoteStream(null);
    setSafety(null);
    for (const w of scanWaiters.current.values()) w(null);
    scanWaiters.current.clear();
  }, []);

  /** The other player is gone: drop the call and wait for them to rejoin. */
  const peerGone = useRef<() => void>(() => undefined);
  peerGone.current = () => {
    if (!peer.current && statusRef.current === 'peer-left') return;
    const g = gameRef.current;
    const them = roleRef.current ? otherRole(roleRef.current) : 'guest';
    closePeer();
    setStatus('peer-left');
    systemLine(`${nameOf(g, them)} left. Waiting for them to come back…`);
  };

  const openPeer = useCallback(() => {
    closePeer();
    const me = roleRef.current!;
    setStatus('linking');
    const link = new PeerLink(me === 'guest', {
      signal: (payload) => {
        if (otherPid.current) signal.current?.send(payload, otherPid.current);
      },
      remoteStream: (s) => setRemoteStream(s),
      message: onPeerMessage,
      channelOpen: () => {
        link.send({ t: 'hello', v: PROTOCOL_VERSION, name: opts.name } satisfies PeerMessage);
        link.send({ t: 'media', ...media.current } satisfies PeerMessage);
        if (me === 'host') {
          const g = gameRef.current;
          link.send({ t: 'sync', players: { host: wire(g.players.host), guest: wire(g.players.guest) }, turn: g.turn } satisfies PeerMessage);
        }
      },
      state: (s: LinkState) => {
        if (peer.current !== link) return;
        if (s === 'connected') {
          setStatus('connected');
          void link.safetyWords().then(setSafety);
        } else if (s === 'disconnected' || s === 'failed') {
          if (!peerInRoom.current) peerGone.current();
          else setStatus('reconnecting');
        }
      },
    });
    peer.current = link;
    // Dev builds only: a handle for debugging the connection from DevTools.
    if (import.meta.env.DEV) (window as unknown as { __ahPeer?: PeerLink }).__ahPeer = link;
    void link.setTrack('video', tracks.current.video);
    void link.setTrack('audio', tracks.current.audio);
  }, [closePeer, onPeerMessage, opts.name, setStatus]);

  const closeSpectator = useCallback(
    (pid: string) => {
      const w = watching.current.get(pid);
      if (!w) return;
      w.link.close();
      watching.current.delete(pid);
      if (w.name) systemLine(`${w.name} stopped watching.`);
      refreshSpectators();
    },
    [systemLine, refreshSpectators],
  );

  /** A direct link to a spectator: we send our camera, voice and game; they only listen. */
  const openSpectator = useCallback(
    (pid: string): PeerLink => {
      const prev = watching.current.get(pid);
      prev?.link.close();
      const link = new PeerLink(
        false,
        {
          signal: (payload) => signal.current?.send(payload, pid),
          remoteStream: () => undefined,
          message: (raw) => onSpectatorMessage(pid, raw),
          channelOpen: () => {
            const me = roleRef.current;
            const g = gameRef.current;
            link.send({ t: 'hello', v: PROTOCOL_VERSION, name: opts.name } satisfies PeerMessage);
            link.send({ t: 'media', ...media.current } satisfies PeerMessage);
            if (me === 'host') {
              link.send({ t: 'sync', players: { host: wire(g.players.host), guest: wire(g.players.guest) }, turn: g.turn } satisfies PeerMessage);
              link.send({ t: 'backlog', lines: backlog(g.chat) } satisfies PeerMessage);
            }
          },
          state: (s) => {
            if ((s === 'failed' || s === 'closed') && watching.current.get(pid)?.link === link && roster.current.get(pid) !== 'spectator') closeSpectator(pid);
          },
        },
        SPECTATOR_VIDEO_KBPS,
      );
      watching.current.set(pid, { link, name: prev?.name ?? null, answering: false });
      refreshSpectators();
      void link.setTrack('video', tracks.current.video);
      void link.setTrack('audio', tracks.current.audio);
      return link;
    },
    [onSpectatorMessage, opts.name, refreshSpectators, closeSpectator],
  );

  useEffect(() => {
    let cancelled = false;
    const normalized = normalizeRoomCode(code);
    if (!normalized) {
      setStatus('error');
      setError('That room code is not valid.');
      return;
    }
    setStatus('connecting');

    const memberIn = (m: Member) => {
      roster.current.set(m.pid, m.role);
      if (m.role === 'spectator') {
        if (!watching.current.has(m.pid)) openSpectator(m.pid);
        return;
      }
      if (m.role === roleRef.current) return;
      const sameApp = otherPid.current === m.pid;
      otherPid.current = m.pid;
      peerInRoom.current = true;
      // If our call still works, they only lost the relay: keep it. A restarted app has a new
      // peer id (and a new session id, see onMessage).
      if (!sameApp || peer.current?.pc.connectionState !== 'connected') openPeer();
    };

    void deriveRoom(normalized).then((keys) => {
      if (cancelled) return;
      const listing =
        !opts.joinCode && opts.publicName !== undefined ? { name: opts.publicName, host: opts.name, code: compactRoomCode(normalized) } : undefined;
      const client = new SignalingClient(
        opts.serverUrl,
        keys,
        { create: !opts.joinCode, allowSpectators: opts.allowSpectators, name: opts.name, listing },
        {
          onJoined: (r, members) => {
            if (r === 'spectator') return; // not for players
            roleRef.current = r;
            setRole(r);
            setRelayLost(false);
            // First join: take our seat. (A relay reconnect keeps the game as it is.)
            if (!seated.current) {
              seated.current = true;
              setGame({ type: 'reset', me: r, name: opts.name });
            }
            const other = members.find((m) => m.role === otherRole(r));
            peerInRoom.current = !!other;
            for (const m of members) if (m.role === 'spectator') memberIn(m);
            if (other) {
              const sameApp = otherPid.current === other.pid;
              roster.current.set(other.pid, other.role);
              otherPid.current = other.pid;
              // Reconnecting to the relay while the call still works: keep it.
              if (!sameApp || !peer.current || peer.current.pc.connectionState !== 'connected') openPeer();
            } else if (!peer.current) {
              setStatus('waiting');
            }
          },
          onPeerJoined: memberIn,
          onPeerLeft: (m) => {
            roster.current.delete(m.pid);
            if (m.role === 'spectator') {
              closeSpectator(m.pid);
              return;
            }
            if (m.pid !== otherPid.current) return;
            peerInRoom.current = false;
            // Their relay connection dropped. If the direct call is still up, carry on; if it
            // isn't (or it dies later), they're gone.
            if (peer.current?.pc.connectionState !== 'connected') peerGone.current();
          },
          onMessage: async (msg, from) => {
            if (!isSignalPayload(msg)) return;
            const who = roster.current.get(from);
            if (who === 'spectator') {
              await feedSignal(() => watching.current.get(from)?.link ?? null, () => openSpectator(from), msg);
            } else if (who && who !== roleRef.current) {
              otherPid.current = from;
              await feedSignal(
                () => peer.current,
                () => {
                  openPeer();
                  return peer.current!;
                },
                msg,
              );
            }
          },
          onError: (reason) => {
            setStatus('error');
            setError(ERROR_TEXT[reason] ?? 'Connection error.');
          },
          onRelayLost: () => setRelayLost(true),
        },
      );
      signal.current = client;
      client.connect();
    });
    return () => {
      cancelled = true;
      peer.current?.send({ t: 'bye' });
      closePeer();
      for (const w of watching.current.values()) w.link.close();
      watching.current.clear();
      signal.current?.close();
      signal.current = null;
    };
    // One room per mount: MultiplayerApp remounts this for a new room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- local actions (applied here, then sent to the other player and the spectators) ----
  const apply = useCallback(
    (action: GameAction, msg: PeerMessage) => {
      setGame(action);
      send(msg);
      toSpectators(msg);
    },
    [send, toSpectators],
  );

  const setPlayer = useCallback((who: Role, p: PlayerWire) => apply({ type: 'player', who, p }, { t: 'player', who, p }), [apply]);
  const addDamage = useCallback(
    (who: Role, n: number) => {
      const cur = gameRef.current.players[who];
      setPlayer(who, { ...wire(cur), damage: Math.max(0, Math.min(999, cur.damage + n)) });
    },
    [setPlayer],
  );
  const start = useCallback(
    (first: Role) => {
      if (roleRef.current !== 'host') return;
      apply({ type: 'start', first, at: Date.now() }, { t: 'start', first });
    },
    [apply],
  );
  const endTurn = useCallback(() => {
    const t = gameRef.current.turn;
    if (!t || t.player !== roleRef.current) return;
    const next = nextTurn(t);
    apply({ type: 'turn', turn: next, at: Date.now() }, { t: 'turn', turn: next });
  }, [apply]);
  const chat = useCallback(
    (text: string) => {
      const me = roleRef.current;
      const clean = text.trim().slice(0, 500);
      if (!me || !clean) return;
      const id = newMessageId();
      apply({ type: 'chat', line: { id, from: me, text: clean, at: Date.now() } }, { t: 'chat', id, text: clean });
    },
    [apply],
  );
  /** Roll a die (max = sides), or draw `count` different numbers from 1..max; everyone sees the result. */
  const roll = useCallback(
    (kind: Roll['kind'], max: number, count = 1) => {
      const me = roleRef.current;
      if (!me) return;
      const r: Roll = { kind, max, results: drawNumbers(kind === 'die' ? 1 : count, max) };
      const id = newMessageId();
      apply({ type: 'chat', line: { id, from: me, text: describeRoll(r), at: Date.now(), roll: r } }, { t: 'roll', id, roll: r });
    },
    [apply],
  );

  /** Point at a spot on a table (x, y: 0..1 of its video frame). Everyone sees it. */
  const pointAt = useCallback(
    (table: Role, x: number, y: number) => {
      const me = roleRef.current;
      const now = Date.now();
      if (!me || now - lastPing.current < PING_GAP_MS) return;
      lastPing.current = now;
      const cx = Math.min(1, Math.max(0, x));
      const cy = Math.min(1, Math.max(0, y));
      addPing.current(me, table, cx, cy);
      const msg: PeerMessage = { t: 'ping', table, x: cx, y: cy };
      send(msg);
      toSpectators(msg);
    },
    [send, toSpectators],
  );

  /** Our camera / mic tracks, sent to everyone now and on every (re)connect. */
  const setLocalTracks = useCallback((video: MediaStreamTrack | null, audio: MediaStreamTrack | null) => {
    tracks.current = { video, audio };
    for (const link of [peer.current, ...[...watching.current.values()].map((w) => w.link)]) {
      void link?.setTrack('video', video);
      void link?.setTrack('audio', audio);
    }
  }, []);
  const setMediaState = useCallback(
    (cam: boolean, mic: boolean) => {
      media.current = { cam, mic };
      send({ t: 'media', cam, mic });
      toSpectators({ t: 'media', cam, mic });
    },
    [send, toSpectators],
  );

  /** Ask the other player's app what card is at (x, y) (0..1) on their camera. Null on timeout. */
  const requestScan = useCallback(
    (x: number, y: number, timeoutMs = 4000): Promise<ScanReply | null> => {
      const id = nextScanId.current++;
      if (!send({ t: 'scanReq', id, x, y })) return Promise.resolve(null);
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
    },
    [send],
  );
  const setScanResponder = useCallback((fn: ScanResponder | null) => {
    scanResponder.current = fn;
  }, []);

  return {
    status,
    error,
    role,
    code: normalizeRoomCode(code),
    game,
    remoteStream,
    remoteMedia,
    safety,
    relayLost,
    spectators,
    actions: { setPlayer, addDamage, start, endTurn, chat, roll, pointAt },
    pings,
    setLocalTracks,
    setMediaState,
    requestScan,
    setScanResponder,
  };
}

export type Match = ReturnType<typeof useMatch>;
