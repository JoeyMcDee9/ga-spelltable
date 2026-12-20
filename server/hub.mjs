// Archived Historia signaling relay: the room rules, independent of how sockets are served.
// server/signal.mjs runs it on Node (ws); server/worker.mjs runs it on Cloudflare (a Durable
// Object). Both hand it each connection's text messages and closes.
//
// Players (and spectators) meet here to set up their direct (peer-to-peer) WebRTC
// connections. The server only ever sees:
//   - a room id: SHA-256 of the room code (it never learns the code itself, unless the host
//     lists the room publicly; see below), and
//   - sealed blobs: AES-GCM encrypted with a key derived from the code.
// It forwards blobs between the people in a room and tells everyone when someone comes or
// goes. Video, voice, chat and game data never pass through it.
//
// Everyone in a room has a peer id (pid) that their app picks and keeps across reconnects.
// A room has two player seats (host, guest) and up to MAX_SPECTATORS spectators, if the host
// allowed them. Every relayed blob is addressed to one pid.
//
// Client → server:
//   {t:'join', room:<64 hex>, pid, create?:boolean, spectate?:boolean, allowSpectators?:boolean,
//    name?:string, listing?:{name, host, code}}
//   {t:'relay', to:<pid>, data:<string>}
//   {t:'watch'}                    (lobby: get the public room list, and updates)
//   {t:'claim', id, watch?:boolean} (lobby: "I want to join / watch public room <id>")
// Server → client:
//   {t:'joined', role:'host'|'guest'|'spectator', members:[{pid, role}]}   (everyone else)
//   {t:'peer-joined', pid, role}  {t:'peer-left', pid, role}  {t:'relay', from:<pid>, data}
//   {t:'error', reason:'full'|'no-room'|'taken'|'no-spectators'|'bad-request'|'rate-limit'|'expired'}
//   {t:'rooms', rooms:[{id, name, host, guest, since, open, watchers, watchable}]}
//   {t:'claimed', id, code}  {t:'claim-failed', id, reason:'gone'|'full'|'no-spectators'}
//
// Public rooms: a host can list its room in the lobby by sending a listing with its join. A
// listing holds the room code, which the server hands to whoever claims it, so for public
// rooms the server does learn the code (the calls are still encrypted end to end, and the
// safety words still show whether anyone is in the middle). Private rooms send no listing
// and the server never sees their code. A room is listed while its host is in it: as open
// (a seat free) or, if it allows spectators, as watchable.
const MAX_MESSAGE = 64 * 1024;
const MAX_PER_SECOND = 60;
/** Connections from one address (a household or a shared network can have several players). */
const MAX_PER_IP = 32;
const MAX_CONNECTIONS = 5000;
const LONELY_ROOM_MS = 30 * 60 * 1000;
const MAX_LISTINGS = 200;
const MAX_ROOM_NAME = 40;
const MAX_HOST_NAME = 24;
const LIST_DEBOUNCE_MS = 150;
export const MAX_SPECTATORS = 4;
/** How often the host should call tick(). */
export const TICK_MS = 30 * 1000;

/** Names from clients: no control or direction-override characters, single spaces, capped. */
export function cleanName(v, max) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;
const PID_RE = /^[a-z0-9]{8,32}$/;

/** 8 random URL-safe characters (Web Crypto: there in Node 20+ and in Workers). */
function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * What the hub needs from a socket.
 * @typedef {{ send(text: string): void, close(code: number, reason: string): void }} Transport
 * @typedef {{
 *   t: Transport, ip: string, open: boolean,
 *   pid?: string, role?: string, roomId: string | null, name?: string,
 *   window: {start: number, count: number},
 * }} Conn
 * @typedef {{
 *   members: Map<string, Conn>,
 *   seats: {host: string | null, guest: string | null},
 *   allowSpectators: boolean,
 *   lonelySince: number | null,
 *   listing: {id: string, name: string, host: string, code: string, since: number} | null,
 * }} Room
 */

/**
 * The relay's state and rules. For each new socket call connect(); it returns the handlers to
 * call with that socket's text messages and when it closes, or null if the socket should be
 * turned away (too many connections). Call tick() every TICK_MS.
 */
export function createHub() {
  /** @type {Map<string, Room>} */
  const rooms = new Map();
  /** Listing id → room id. */
  const listings = new Map();
  /** Lobby connections that want the room list. @type {Set<Conn>} */
  const watchers = new Set();
  /** @type {Set<Conn>} */
  const conns = new Set();
  /** Open connections per address. */
  const perIp = new Map();

  /** @param {Conn} c */
  const send = (c, msg) => {
    if (!c.open) return;
    try {
      c.t.send(JSON.stringify(msg));
    } catch {
      /* closing */
    }
  };
  /** @param {Conn} c */
  const fail = (c, reason) => {
    send(c, { t: 'error', reason });
    try {
      c.t.close(4000, reason);
    } catch {
      /* already closed */
    }
    gone(c);
  };
  /** @param {Room} room @param {'host'|'guest'} seat */
  const seated = (room, seat) => !!room.seats[seat] && room.members.has(room.seats[seat]);
  /** @param {Room} room */
  const spectatorCount = (room) => [...room.members.values()].filter((m) => m.role === 'spectator').length;
  /** @param {Room} room */
  const playerCount = (room) => (seated(room, 'host') ? 1 : 0) + (seated(room, 'guest') ? 1 : 0);
  /** @param {Room} room */
  const isOpen = (room) => !!room.listing && seated(room, 'host') && !seated(room, 'guest');
  /** @param {Room} room */
  const isWatchable = (room) => !!room.listing && seated(room, 'host') && room.allowSpectators && spectatorCount(room) < MAX_SPECTATORS;

  const publicRooms = () => {
    const out = [];
    for (const room of rooms.values()) {
      if (!room.listing || !seated(room, 'host')) continue;
      const open = isOpen(room);
      const watchable = isWatchable(room);
      if (!open && !watchable) continue;
      const guest = seated(room, 'guest') ? (room.members.get(room.seats.guest).name ?? 'Player 2') : null;
      out.push({ id: room.listing.id, name: room.listing.name, host: room.listing.host, guest, since: room.listing.since, open, watchers: spectatorCount(room), watchable });
    }
    return out.sort((a, b) => Number(b.open) - Number(a.open) || b.since - a.since);
  };
  let listTimer = null;
  const listChanged = () => {
    if (listTimer || watchers.size === 0) return;
    listTimer = setTimeout(() => {
      listTimer = null;
      const msg = { t: 'rooms', rooms: publicRooms() };
      for (const w of watchers) send(w, msg);
    }, LIST_DEBOUNCE_MS);
  };
  const dropRoom = (id) => {
    const room = rooms.get(id);
    if (room?.listing) listings.delete(room.listing.id);
    rooms.delete(id);
    listChanged();
  };
  const makeListing = (raw) => {
    if (!raw || typeof raw !== 'object') return null;
    const code = typeof raw.code === 'string' ? raw.code : '';
    if (!CODE_RE.test(code)) return null;
    if (listings.size >= MAX_LISTINGS) return null;
    const hostName = cleanName(raw.host, MAX_HOST_NAME) || 'Player';
    const name = cleanName(raw.name, MAX_ROOM_NAME) || `${hostName}'s room`;
    let id;
    do id = randomId();
    while (listings.has(id));
    return { id, name, host: hostName, code, since: Date.now() };
  };
  /** @param {Room} room */
  const touchLonely = (room) => {
    room.lonelySince = playerCount(room) < 2 ? (room.lonelySince ?? Date.now()) : null;
  };

  /** @param {Conn} ws */
  const leave = (ws, notify = true) => {
    const id = ws.roomId;
    if (!id) return;
    ws.roomId = null;
    const room = rooms.get(id);
    if (!room || room.members.get(ws.pid) !== ws) return;
    room.members.delete(ws.pid);
    if (room.members.size === 0) {
      dropRoom(id);
      return;
    }
    touchLonely(room);
    if (notify) for (const other of room.members.values()) send(other, { t: 'peer-left', pid: ws.pid, role: ws.role });
    listChanged();
  };

  /** @param {Conn} ws @param {string | null} raw  null for a binary message */
  const onMessage = (ws, raw) => {
    if (!ws.open) return;
    // Simple flood guard.
    const now = Date.now();
    if (now - ws.window.start > 1000) ws.window = { start: now, count: 0 };
    if (++ws.window.count > MAX_PER_SECOND) return fail(ws, 'rate-limit');
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return fail(ws, 'bad-request');

    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return fail(ws, 'bad-request');
    }

    if (msg?.t === 'join') {
      if (ws.roomId || typeof msg.room !== 'string' || !/^[0-9a-f]{64}$/.test(msg.room)) return fail(ws, 'bad-request');
      if (typeof msg.pid !== 'string' || !PID_RE.test(msg.pid)) return fail(ws, 'bad-request');
      const spectate = msg.spectate === true;
      let room = rooms.get(msg.room);
      if (msg.create && !spectate) {
        // A fresh code colliding with a live room is astronomically unlikely; refuse rather than mix.
        if (room) return fail(ws, 'taken');
        room = { members: new Map(), seats: { host: msg.pid, guest: null }, allowSpectators: msg.allowSpectators === true, lonelySince: now, listing: null };
        rooms.set(msg.room, room);
      } else if (!room) {
        return fail(ws, 'no-room');
      }

      // The same app reconnecting (same pid) takes over its old connection quietly.
      const old = room.members.get(msg.pid);
      let role;
      if (old) {
        role = old.role;
        if (spectate !== (role === 'spectator')) return fail(ws, 'bad-request');
        old.roomId = null;
        room.members.delete(msg.pid);
        try {
          old.t.close(4001, 'replaced');
        } catch {
          /* already closed */
        }
        gone(old);
      } else if (spectate) {
        if (!room.allowSpectators) return fail(ws, 'no-spectators');
        if (spectatorCount(room) >= MAX_SPECTATORS) return fail(ws, 'full');
        role = 'spectator';
      } else if (room.seats.host === msg.pid || !seated(room, 'host')) {
        // Whoever made the room is the host. Someone joining while the host seat is empty (the
        // host's app restarted and is coming back) takes it.
        role = 'host';
      } else if (room.seats.guest === msg.pid || !seated(room, 'guest')) {
        role = 'guest';
      } else {
        return fail(ws, 'full');
      }
      if (role !== 'spectator') room.seats[role] = msg.pid;

      ws.pid = msg.pid;
      ws.role = role;
      ws.roomId = msg.room;
      ws.name = cleanName(msg.name, MAX_HOST_NAME) || undefined;
      const others = [...room.members.values()].map((m) => ({ pid: m.pid, role: m.role }));
      room.members.set(ws.pid, ws);
      touchLonely(room);
      // The host of a public room lists it (also when re-making it after the server lost it).
      if (role === 'host' && msg.listing && !room.listing) {
        room.listing = makeListing(msg.listing);
        if (room.listing) listings.set(room.listing.id, msg.room);
      }
      send(ws, { t: 'joined', role, members: others });
      if (!old) for (const other of room.members.values()) if (other !== ws) send(other, { t: 'peer-joined', pid: ws.pid, role });
      listChanged();
      return;
    }

    if (msg?.t === 'watch') {
      if (ws.roomId) return fail(ws, 'bad-request');
      watchers.add(ws);
      send(ws, { t: 'rooms', rooms: publicRooms() });
      return;
    }

    if (msg?.t === 'claim') {
      if (ws.roomId || typeof msg.id !== 'string' || msg.id.length > 20) return fail(ws, 'bad-request');
      const roomId = listings.get(msg.id);
      const room = roomId && rooms.get(roomId);
      if (!room || !room.listing || !seated(room, 'host')) return send(ws, { t: 'claim-failed', id: msg.id, reason: 'gone' });
      if (msg.watch === true) {
        if (!room.allowSpectators) return send(ws, { t: 'claim-failed', id: msg.id, reason: 'no-spectators' });
        if (!isWatchable(room)) return send(ws, { t: 'claim-failed', id: msg.id, reason: 'full' });
      } else if (!isOpen(room)) {
        return send(ws, { t: 'claim-failed', id: msg.id, reason: 'full' });
      }
      send(ws, { t: 'claimed', id: msg.id, code: room.listing.code });
      return;
    }

    if (msg?.t === 'relay') {
      if (!ws.roomId || typeof msg.data !== 'string' || typeof msg.to !== 'string') return fail(ws, 'bad-request');
      const room = rooms.get(ws.roomId);
      const target = room?.members.get(msg.to);
      if (!target || target === ws) return;
      // Spectators only talk to the players, not to each other.
      if (ws.role === 'spectator' && target.role === 'spectator') return;
      send(target, { t: 'relay', from: ws.pid, data: msg.data });
      return;
    }

    fail(ws, 'bad-request');
  };

  /** A socket went away (or was turned away by us): forget it. @param {Conn} c */
  const gone = (c) => {
    if (!c.open) return;
    c.open = false;
    conns.delete(c);
    watchers.delete(c);
    const n = (perIp.get(c.ip) ?? 1) - 1;
    if (n > 0) perIp.set(c.ip, n);
    else perIp.delete(c.ip);
    leave(c);
  };

  return {
    rooms,
    listings,
    /** @param {Transport} t @param {string} ip */
    connect(t, ip = '') {
      if (conns.size >= MAX_CONNECTIONS || (perIp.get(ip) ?? 0) >= MAX_PER_IP) return null;
      /** @type {Conn} */
      const c = { t, ip, open: true, roomId: null, window: { start: Date.now(), count: 0 } };
      conns.add(c);
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      return {
        /** @param {string | null} text */
        message: (text) => onMessage(c, text),
        close: () => gone(c),
      };
    },
    /** Close rooms that went without two players for a long time. */
    tick() {
      const now = Date.now();
      for (const [id, room] of rooms) {
        if (room.lonelySince && now - room.lonelySince > LONELY_ROOM_MS) {
          for (const c of [...room.members.values()]) fail(c, 'expired');
          dropRoom(id);
        }
      }
    },
    stop() {
      if (listTimer) clearTimeout(listTimer);
      listTimer = null;
    },
  };
}
