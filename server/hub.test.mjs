import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHub } from './hub.mjs';

const ROOM = 'b'.repeat(64);

/** A fake socket: records what the hub sends and whether it closed it. */
function sock(hub, ip = '1.2.3.4') {
  const s = { out: [], closed: null };
  s.conn = hub.connect({ send: (t) => s.out.push(JSON.parse(t)), close: (code) => (s.closed = code) }, ip);
  s.send = (m) => s.conn.message(JSON.stringify(m));
  return s;
}

afterEach(() => vi.useRealTimers());

describe('relay core', () => {
  it('turns away a 33rd connection from one address, but not from another', () => {
    const hub = createHub();
    const many = Array.from({ length: 32 }, () => sock(hub));
    expect(many.every((s) => s.conn)).toBe(true);
    expect(sock(hub).conn).toBeNull();
    expect(sock(hub, '5.6.7.8').conn).not.toBeNull();
    many[0].conn.close();
    expect(sock(hub).conn).not.toBeNull();
  });

  it('refuses binary and oversized messages', () => {
    const hub = createHub();
    const a = sock(hub);
    a.conn.message(null);
    expect(a.closed).toBe(4000);
    const b = sock(hub);
    b.conn.message('x'.repeat(64 * 1024 + 1));
    expect(b.out).toEqual([{ t: 'error', reason: 'bad-request' }]);
  });

  it('closes a room that has waited 30 minutes for a second player', () => {
    vi.useFakeTimers();
    const hub = createHub();
    const host = sock(hub);
    host.send({ t: 'join', room: ROOM, create: true, pid: 'hostpid01' });
    vi.advanceTimersByTime(29 * 60 * 1000);
    hub.tick();
    expect(hub.rooms.size).toBe(1);
    vi.advanceTimersByTime(2 * 60 * 1000);
    hub.tick();
    expect(hub.rooms.size).toBe(0);
    expect(host.out.at(-1)).toEqual({ t: 'error', reason: 'expired' });
    expect(host.closed).toBe(4000);
    hub.stop();
  });

  it('forgets a member whose socket closes', () => {
    const hub = createHub();
    const host = sock(hub);
    host.send({ t: 'join', room: ROOM, create: true, pid: 'hostpid01' });
    const guest = sock(hub);
    guest.send({ t: 'join', room: ROOM, create: false, pid: 'guestpid1' });
    guest.conn.close();
    expect(host.out.at(-1)).toEqual({ t: 'peer-left', pid: 'guestpid1', role: 'guest' });
    host.conn.close();
    expect(hub.rooms.size).toBe(0);
    hub.stop();
  });
});
