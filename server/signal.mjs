// Archived Historia signaling relay.
//
// Two players meet here to set up their direct (peer-to-peer) WebRTC connection. The server
// only ever sees:
//   - a room id: SHA-256 of the room code (it never learns the code itself), and
//   - sealed blobs: AES-GCM encrypted with a key derived from the code.
// It forwards blobs between the two people in a room and tells each when the other comes or
// goes. Video, voice, chat and game data never pass through it.
//
//   node server/signal.mjs            (PORT env var, default 8787)
//   GET /health → "ok"                WebSocket at /ws
//
// Client → server:  {t:'join', room:<64 hex>, create:boolean, listing?:{name, host, code}}
//                   {t:'relay', data:<string>}
//                   {t:'watch'}               (lobby: get the public room list, and updates)
//                   {t:'claim', id}           (lobby: "I want to join public room <id>")
// Server → client:  {t:'joined', role:'host'|'guest', peers:n}  {t:'peer-joined'}  {t:'peer-left'}
//                   {t:'relay', data}  {t:'error', reason:'full'|'no-room'|'taken'|'bad-request'|'rate-limit'}
//                   {t:'rooms', rooms:[{id, name, host, since}]}
//                   {t:'claimed', id, code}  {t:'claim-failed', id, reason:'gone'|'full'}
//
// Public rooms: a host can list its room in the lobby by sending a listing with its join. A
// listing holds the room code, which the server hands to whoever claims it, so for public
// rooms the server does learn the code (the call itself is still encrypted end to end, and
// the safety words still show whether anyone is in the middle). Private rooms send no
// listing and the server never sees their code. A room is listed only while its host is in
// it alone.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const MAX_MESSAGE = 64 * 1024;
const MAX_PER_SECOND = 60;
const LONELY_ROOM_MS = 30 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const MAX_LISTINGS = 200;
const MAX_ROOM_NAME = 40;
const MAX_HOST_NAME = 24;
const LIST_DEBOUNCE_MS = 150;

/** Names from clients: no control or direction-override characters, single spaces, capped. */
export function cleanName(v, max) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** Start a relay. Resolves once listening; `port: 0` picks a free port (tests). */
export function createSignalServer({ port = 8787, host } = {}) {
  /** @type {Map<string, {members: Set<import('ws').WebSocket>, host: import('ws').WebSocket | null, lonelySince: number | null, listing?: {id: string, name: string, host: string, code: string, since: number} | null}>} */
  const rooms = new Map();
  /** Listing id → room id. */
  const listings = new Map();
  /** Lobby connections that want the room list. */
  const watchers = new Set();

  /** A room shows in the lobby only while its host is in it alone. */
  const isOpen = (room) => !!room.listing && room.members.size === 1 && !!room.host && room.members.has(room.host);
  const publicRooms = () => {
    const out = [];
    for (const room of rooms.values()) {
      if (isOpen(room)) out.push({ id: room.listing.id, name: room.listing.name, host: room.listing.host, since: room.listing.since });
    }
    return out.sort((a, b) => b.since - a.since);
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
    const host = cleanName(raw.host, MAX_HOST_NAME) || 'Player';
    const name = cleanName(raw.name, MAX_ROOM_NAME) || `${host}'s room`;
    let id;
    do id = randomBytes(6).toString('base64url');
    while (listings.has(id));
    return { id, name, host, code, since: Date.now() };
  };

  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE });

  const send = (ws, msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const fail = (ws, reason) => {
    send(ws, { t: 'error', reason });
    ws.close(4000, reason);
  };

  const leave = (ws) => {
    const id = ws.roomId;
    if (!id) return;
    ws.roomId = null;
    const room = rooms.get(id);
    if (!room) return;
    room.members.delete(ws);
    if (room.members.size === 0) {
      dropRoom(id);
      return;
    }
    room.lonelySince = Date.now();
    for (const other of room.members) send(other, { t: 'peer-left' });
    listChanged();
  };

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.roomId = null;
    ws.window = { start: Date.now(), count: 0 };
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('close', () => watchers.delete(ws));

    ws.on('message', (raw, isBinary) => {
      // Simple flood guard.
      const now = Date.now();
      if (now - ws.window.start > 1000) ws.window = { start: now, count: 0 };
      if (++ws.window.count > MAX_PER_SECOND) return fail(ws, 'rate-limit');

      let msg;
      try {
        if (isBinary) throw new Error('binary');
        msg = JSON.parse(raw.toString());
      } catch {
        return fail(ws, 'bad-request');
      }

      if (msg?.t === 'join') {
        if (ws.roomId || typeof msg.room !== 'string' || !/^[0-9a-f]{64}$/.test(msg.room)) return fail(ws, 'bad-request');
        let room = rooms.get(msg.room);
        if (msg.create) {
          // A fresh code colliding with a live room is astronomically unlikely; refuse rather than mix.
          if (room) return fail(ws, 'taken');
          room = { members: new Set(), host: ws, lonelySince: now };
          rooms.set(msg.room, room);
        } else {
          if (!room) return fail(ws, 'no-room');
          if (room.members.size >= 2) return fail(ws, 'full');
        }
        // Whoever made the room is the host. Someone joining while the host seat is empty (the
        // host dropped and is reconnecting) takes it back; anyone else is the guest.
        let role = 'guest';
        if (room.host === ws || !room.host || !room.members.has(room.host)) {
          room.host = ws;
          role = 'host';
        }
        room.members.add(ws);
        ws.roomId = msg.room;
        room.lonelySince = room.members.size < 2 ? now : null;
        // The host of a public room lists it (also when re-making it after the server lost it).
        if (role === 'host' && msg.listing && !room.listing) {
          room.listing = makeListing(msg.listing);
          if (room.listing) listings.set(room.listing.id, msg.room);
        }
        send(ws, { t: 'joined', role, peers: room.members.size });
        for (const other of room.members) if (other !== ws) send(other, { t: 'peer-joined' });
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
        if (!room || !room.listing) return send(ws, { t: 'claim-failed', id: msg.id, reason: 'gone' });
        if (!isOpen(room)) return send(ws, { t: 'claim-failed', id: msg.id, reason: 'full' });
        send(ws, { t: 'claimed', id: msg.id, code: room.listing.code });
        return;
      }

      if (msg?.t === 'relay') {
        if (!ws.roomId || typeof msg.data !== 'string') return fail(ws, 'bad-request');
        const room = rooms.get(ws.roomId);
        if (!room) return;
        for (const other of room.members) if (other !== ws) send(other, { t: 'relay', data: msg.data });
        return;
      }

      fail(ws, 'bad-request');
    });

    ws.on('close', () => leave(ws));
    ws.on('error', () => leave(ws));
  });

  // Drop dead connections and rooms nobody joined for a long time.
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
    const now = Date.now();
    for (const [id, room] of rooms) {
      if (room.lonelySince && now - room.lonelySince > LONELY_ROOM_MS) {
        for (const ws of room.members) fail(ws, 'expired');
        dropRoom(id);
      }
    }
  }, HEARTBEAT_MS);
  timer.unref();

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      resolve({
        port: server.address().port,
        rooms,
        listings,
        close: () =>
          new Promise((done) => {
            clearInterval(timer);
            if (listTimer) clearTimeout(listTimer);
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT) || 8787;
  const { port: actual } = await createSignalServer({ port, host: process.env.HOST });
  console.log(`Archived Historia signaling relay on :${actual}  (ws path /ws, health /health)`);
}
