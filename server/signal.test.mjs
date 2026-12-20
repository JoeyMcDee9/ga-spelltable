import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createSignalServer } from './signal.mjs';

const ROOM = 'a'.repeat(64);
let server;

beforeEach(async () => {
  server = await createSignalServer({ port: 0, host: '127.0.0.1' });
});
afterEach(async () => {
  await server.close();
});

/** A test client that queues everything the server sends. */
function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const w = waiters.shift();
    if (w) w(msg);
    else inbox.push(msg);
  });
  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  return {
    ws,
    closed,
    ready: new Promise((r) => ws.on('open', r)),
    send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    next: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise((r) => waiters.push(r))),
  };
}

let pidSeq = 0;
const newPid = () => `pid${String(++pidSeq).padStart(6, '0')}`;

async function joined(create, room = ROOM, extra = {}) {
  const c = client();
  await c.ready;
  c.pid = extra.pid ?? newPid();
  c.send({ t: 'join', room, create, pid: c.pid, ...extra });
  return c;
}

describe('signaling relay', () => {
  it('answers health checks', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/health`);
    expect(await res.text()).toBe('ok');
  });

  it('pairs a host and a guest and relays addressed blobs both ways', async () => {
    const host = await joined(true);
    expect(await host.next()).toEqual({ t: 'joined', role: 'host', members: [] });
    const guest = await joined(false);
    expect(await guest.next()).toEqual({ t: 'joined', role: 'guest', members: [{ pid: host.pid, role: 'host' }] });
    expect(await host.next()).toEqual({ t: 'peer-joined', pid: guest.pid, role: 'guest' });

    guest.send({ t: 'relay', to: host.pid, data: 'sealed-1' });
    expect(await host.next()).toEqual({ t: 'relay', from: guest.pid, data: 'sealed-1' });
    host.send({ t: 'relay', to: guest.pid, data: 'sealed-2' });
    expect(await guest.next()).toEqual({ t: 'relay', from: host.pid, data: 'sealed-2' });
  });

  it('turns away a third player, a join to a missing room, and a duplicate create', async () => {
    const host = await joined(true);
    await host.next();
    const guest = await joined(false);
    await guest.next();
    const third = await joined(false);
    expect(await third.next()).toEqual({ t: 'error', reason: 'full' });
    const lost = await joined(false, 'b'.repeat(64));
    expect(await lost.next()).toEqual({ t: 'error', reason: 'no-room' });
    const dup = await joined(true);
    expect(await dup.next()).toEqual({ t: 'error', reason: 'taken' });
  });

  it('rejects bad requests', async () => {
    const bad = client();
    await bad.ready;
    bad.send({ t: 'join', room: 'not-a-hash', create: true, pid: newPid() });
    expect(await bad.next()).toEqual({ t: 'error', reason: 'bad-request' });
    const nopid = client();
    await nopid.ready;
    nopid.send({ t: 'join', room: ROOM, create: true });
    expect(await nopid.next()).toEqual({ t: 'error', reason: 'bad-request' });
    const junk = client();
    await junk.ready;
    junk.send('{not json');
    expect(await junk.next()).toEqual({ t: 'error', reason: 'bad-request' });
    const early = client();
    await early.ready;
    early.send({ t: 'relay', to: 'pid000001', data: 'x' });
    expect(await early.next()).toEqual({ t: 'error', reason: 'bad-request' });
  });

  it('tells the others when someone leaves, gives a returning host the host seat, and forgets empty rooms', async () => {
    const host = await joined(true);
    await host.next();
    const guest = await joined(false);
    await guest.next();
    await host.next();

    host.ws.close();
    expect(await guest.next()).toEqual({ t: 'peer-left', pid: host.pid, role: 'host' });
    const back = await joined(false);
    expect(await back.next()).toEqual({ t: 'joined', role: 'host', members: [{ pid: guest.pid, role: 'guest' }] });
    expect(await guest.next()).toEqual({ t: 'peer-joined', pid: back.pid, role: 'host' });

    back.ws.close();
    guest.ws.close();
    await guest.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(server.rooms.size).toBe(0);
  });

  it('lets the same app (same pid) reconnect quietly, keeping its seat', async () => {
    const host = await joined(true);
    await host.next();
    const guest = await joined(false);
    await guest.next();
    await host.next();
    const again = await joined(false, ROOM, { pid: guest.pid });
    expect(await again.next()).toEqual({ t: 'joined', role: 'guest', members: [{ pid: host.pid, role: 'host' }] });
    expect(await guest.closed).toBe(4001);
    host.send({ t: 'relay', to: guest.pid, data: 'still-you' });
    expect(await again.next()).toEqual({ t: 'relay', from: host.pid, data: 'still-you' });
  });
});

describe('spectators', () => {
  it('lets spectators in only when allowed, up to the limit, and only to talk to players', async () => {
    const closed = await joined(true, 'e'.repeat(64));
    await closed.next();
    const nope = await joined(false, 'e'.repeat(64), { spectate: true });
    expect(await nope.next()).toEqual({ t: 'error', reason: 'no-spectators' });

    const host = await joined(true, ROOM, { allowSpectators: true });
    await host.next();
    const guest = await joined(false);
    await guest.next();
    await host.next();
    const watchers = [];
    for (let i = 0; i < 4; i++) {
      const s = await joined(false, ROOM, { spectate: true });
      expect((await s.next()).role).toBe('spectator');
      expect(await host.next()).toEqual({ t: 'peer-joined', pid: s.pid, role: 'spectator' });
      expect(await guest.next()).toEqual({ t: 'peer-joined', pid: s.pid, role: 'spectator' });
      watchers.push(s);
    }
    const fifth = await joined(false, ROOM, { spectate: true });
    expect(await fifth.next()).toEqual({ t: 'error', reason: 'full' });

    // Spectator ↔ player relays work; spectator ↔ spectator ones are dropped.
    const [s1, s2] = watchers;
    s1.send({ t: 'relay', to: s2.pid, data: 'psst' });
    s1.send({ t: 'relay', to: guest.pid, data: 'hi guest' });
    expect(await guest.next()).toEqual({ t: 'relay', from: s1.pid, data: 'hi guest' });
    host.send({ t: 'relay', to: s2.pid, data: 'for s2' });
    let m;
    do m = await s2.next();
    while (m.t === 'peer-joined'); // the later spectators arriving
    expect(m).toEqual({ t: 'relay', from: host.pid, data: 'for s2' });
    // A player can't sneak in as a spectator: a third player is still turned away.
    const third = await joined(false);
    expect(await third.next()).toEqual({ t: 'error', reason: 'full' });
  });
});

describe('public room lobby', () => {
  const CODE = 'K7QFM2XD9PRA';
  async function watcher() {
    const w = client();
    await w.ready;
    w.send({ t: 'watch' });
    return w;
  }
  /** Next room list from a watcher (lists are debounced, so skip stale ones until `pred`). */
  async function listUntil(w, pred) {
    for (;;) {
      const m = await w.next();
      if (m.t === 'rooms' && pred(m.rooms)) return m.rooms;
    }
  }
  async function host(listing, room = ROOM, extra = {}) {
    const c = await joined(true, room, { listing, name: listing?.host, ...extra });
    expect((await c.next()).t).toBe('joined');
    return c;
  }
  const claim = async (id, watch) => {
    const b = client();
    await b.ready;
    b.send({ t: 'claim', id, watch });
    const m = await b.next();
    b.ws.close();
    return m;
  };

  it('lists a public room, hands its code to a claimer, and hides it while full', async () => {
    const w = await watcher();
    expect(await listUntil(w, () => true)).toEqual([]);
    const h = await host({ name: '  Friday   night\u202e game ', host: 'Alice', code: CODE });
    const [room] = await listUntil(w, (r) => r.length === 1);
    expect(room).toMatchObject({ name: 'Friday night game', host: 'Alice', guest: null, open: true, watchable: false });
    expect(room).not.toHaveProperty('code');
    expect(await claim(room.id)).toEqual({ t: 'claimed', id: room.id, code: CODE });

    const g = await joined(false, ROOM, { name: 'Bob' });
    expect((await g.next()).t).toBe('joined');
    await listUntil(w, (r) => r.length === 0);
    expect(await claim(room.id)).toMatchObject({ t: 'claim-failed', reason: 'full' });
    expect(await claim(room.id, true)).toMatchObject({ t: 'claim-failed', reason: 'no-spectators' });

    // Guest leaves: listed again. Host leaves: gone for good.
    g.ws.close();
    await listUntil(w, (r) => r.length === 1 && r[0].id === room.id);
    h.ws.close();
    await listUntil(w, (r) => r.length === 0);
    expect(await claim(room.id)).toMatchObject({ t: 'claim-failed', reason: 'gone' });
    expect(server.listings.size).toBe(0);
  });

  it('keeps a game that allows spectators listed as watchable, with names and a watcher count', async () => {
    const w = await watcher();
    await listUntil(w, () => true);
    await host({ name: 'Finals', host: 'Alice', code: CODE }, ROOM, { allowSpectators: true });
    const g = await joined(false, ROOM, { name: 'Bob' });
    await g.next();
    const [room] = await listUntil(w, (r) => r.length === 1 && r[0].guest === 'Bob');
    expect(room).toMatchObject({ open: false, watchable: true, watchers: 0 });
    expect(await claim(room.id)).toMatchObject({ t: 'claim-failed', reason: 'full' });
    expect(await claim(room.id, true)).toEqual({ t: 'claimed', id: room.id, code: CODE });
    const s = await joined(false, ROOM, { spectate: true, name: 'Carol' });
    await s.next();
    await listUntil(w, (r) => r[0]?.watchers === 1);
  });

  it('keeps private rooms (and bad listings) out of the list, and names nameless rooms', async () => {
    const w = await watcher();
    await listUntil(w, () => true);
    await host(undefined, 'b'.repeat(64));
    await host({ name: 'x', host: 'Eve', code: 'not-a-code' }, 'c'.repeat(64));
    await host({ name: '', host: 'Bob', code: CODE }, 'd'.repeat(64));
    const rooms = await listUntil(w, (r) => r.length > 0);
    await new Promise((r) => setTimeout(r, 300));
    expect(rooms).toEqual([expect.objectContaining({ name: "Bob's room", host: 'Bob' })]);
  });

  it('refuses to watch the list from inside a room', async () => {
    const h = await host(undefined);
    h.send({ t: 'watch' });
    expect(await h.next()).toEqual({ t: 'error', reason: 'bad-request' });
  });
});
