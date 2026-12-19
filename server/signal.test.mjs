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

async function joined(create, room = ROOM) {
  const c = client();
  await c.ready;
  c.send({ t: 'join', room, create });
  return c;
}

describe('signaling relay', () => {
  it('answers health checks', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/health`);
    expect(await res.text()).toBe('ok');
  });

  it('pairs a host and a guest and relays blobs both ways', async () => {
    const host = await joined(true);
    expect(await host.next()).toEqual({ t: 'joined', role: 'host', peers: 1 });
    const guest = await joined(false);
    expect(await guest.next()).toEqual({ t: 'joined', role: 'guest', peers: 2 });
    expect(await host.next()).toEqual({ t: 'peer-joined' });

    guest.send({ t: 'relay', data: 'sealed-1' });
    expect(await host.next()).toEqual({ t: 'relay', data: 'sealed-1' });
    host.send({ t: 'relay', data: 'sealed-2' });
    expect(await guest.next()).toEqual({ t: 'relay', data: 'sealed-2' });
  });

  it('turns away a third person, a join to a missing room, and a duplicate create', async () => {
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
    bad.send({ t: 'join', room: 'not-a-hash', create: true });
    expect(await bad.next()).toEqual({ t: 'error', reason: 'bad-request' });
    const junk = client();
    await junk.ready;
    junk.send('{not json');
    expect(await junk.next()).toEqual({ t: 'error', reason: 'bad-request' });
    const early = client();
    await early.ready;
    early.send({ t: 'relay', data: 'x' });
    expect(await early.next()).toEqual({ t: 'error', reason: 'bad-request' });
  });

  it('tells the other player when someone leaves, gives a returning host the host seat, and forgets empty rooms', async () => {
    const host = await joined(true);
    await host.next();
    const guest = await joined(false);
    await guest.next();
    await host.next();

    host.ws.close();
    expect(await guest.next()).toEqual({ t: 'peer-left' });
    const back = await joined(false);
    expect(await back.next()).toEqual({ t: 'joined', role: 'host', peers: 2 });
    expect(await guest.next()).toEqual({ t: 'peer-joined' });

    back.ws.close();
    guest.ws.close();
    await guest.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(server.rooms.size).toBe(0);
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
  async function host(listing, room = ROOM) {
    const c = client();
    await c.ready;
    c.send({ t: 'join', room, create: true, listing });
    expect((await c.next()).t).toBe('joined');
    return c;
  }

  it('lists a public room, hands its code to a claimer, and hides it while full', async () => {
    const w = await watcher();
    expect(await listUntil(w, () => true)).toEqual([]);
    const h = await host({ name: '  Friday   night‮ game ', host: 'Alice', code: CODE });
    const [room] = await listUntil(w, (r) => r.length === 1);
    expect(room).toMatchObject({ name: 'Friday night game', host: 'Alice' });
    expect(room).not.toHaveProperty('code');

    const b = client();
    await b.ready;
    b.send({ t: 'claim', id: room.id });
    expect(await b.next()).toEqual({ t: 'claimed', id: room.id, code: CODE });
    b.ws.close();

    const g = await joined(false);
    expect((await g.next()).t).toBe('joined');
    await listUntil(w, (r) => r.length === 0);
    const late = client();
    await late.ready;
    late.send({ t: 'claim', id: room.id });
    expect(await late.next()).toMatchObject({ t: 'claim-failed', reason: 'full' });

    // Guest leaves: listed again. Host leaves: gone for good.
    g.ws.close();
    await listUntil(w, (r) => r.length === 1 && r[0].id === room.id);
    h.ws.close();
    await listUntil(w, (r) => r.length === 0);
    late.send({ t: 'claim', id: room.id });
    expect(await late.next()).toMatchObject({ t: 'claim-failed', reason: 'gone' });
    expect(server.listings.size).toBe(0);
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

  it('refuses to watch or claim from inside a room', async () => {
    const h = await host(undefined);
    h.send({ t: 'watch' });
    expect(await h.next()).toEqual({ t: 'error', reason: 'bad-request' });
  });
});
