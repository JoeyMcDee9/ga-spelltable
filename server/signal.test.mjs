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
