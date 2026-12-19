import { describe, expect, it } from 'vitest';
import { deriveRoom, open, safetyWords, seal } from './crypto';
import { generateRoomCode, normalizeRoomCode } from './roomCode';

describe('room codes', () => {
  it('generates valid, distinct codes', () => {
    const codes = new Set(Array.from({ length: 200 }, generateRoomCode));
    expect(codes.size).toBe(200);
    for (const c of codes) {
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(normalizeRoomCode(c)).toBe(c);
    }
  });

  it('forgives case, spaces and look-alike letters', () => {
    expect(normalizeRoomCode(' k7qf m2xd 9pra ')).toBe('K7QF-M2XD-9PRA');
    expect(normalizeRoomCode('O0IL-0000-0000')).toBe('0011-0000-0000');
  });

  it('rejects wrong lengths and letters outside the alphabet', () => {
    expect(normalizeRoomCode('K7QF-M2XD-9PR')).toBeNull();
    expect(normalizeRoomCode('K7QF-M2XD-9PRAA')).toBeNull();
    expect(normalizeRoomCode('K7QF-M2XD-9PRU')).toBeNull();
    expect(normalizeRoomCode('')).toBeNull();
  });
});

describe('signaling crypto', () => {
  it('derives the same room id from the same code, different ones otherwise', async () => {
    const a = await deriveRoom('K7QF-M2XD-9PRA');
    const b = await deriveRoom('K7QF-M2XD-9PRA');
    const c = await deriveRoom('K7QF-M2XD-9PRB');
    expect(a.roomId).toMatch(/^[0-9a-f]{64}$/);
    expect(a.roomId).toBe(b.roomId);
    expect(a.roomId).not.toBe(c.roomId);
  });

  it('round-trips a sealed message, with a fresh IV every time', async () => {
    const keys = await deriveRoom('K7QF-M2XD-9PRA');
    const msg = { description: { type: 'offer', sdp: 'v=0...' } };
    const s1 = await seal(keys, msg);
    const s2 = await seal(keys, msg);
    expect(s1).not.toBe(s2);
    expect(s1).not.toContain('offer');
    expect(await open(keys, s1)).toEqual(msg);
    expect(await open(await deriveRoom('K7QF-M2XD-9PRA'), s2)).toEqual(msg);
  });

  it('refuses messages sealed with another code or tampered with', async () => {
    const keys = await deriveRoom('K7QF-M2XD-9PRA');
    const other = await deriveRoom('K7QF-M2XD-9PRB');
    const sealed = await seal(keys, { hello: 1 });
    expect(await open(other, sealed)).toBeNull();
    const bytes = atob(sealed);
    const flipped = btoa(bytes.slice(0, 20) + String.fromCharCode(bytes.charCodeAt(20) ^ 1) + bytes.slice(21));
    expect(await open(keys, flipped)).toBeNull();
    expect(await open(keys, 'not base64 at all!')).toBeNull();
    expect(await open(keys, '')).toBeNull();
  });

  it('gives both sides the same safety words, whichever side computes them', async () => {
    const sdpA = 'v=0\r\na=fingerprint:sha-256 AA:BB:CC\r\n';
    const sdpB = 'v=0\r\na=fingerprint:sha-256 11:22:33\r\n';
    const fromA = await safetyWords(sdpA, sdpB);
    const fromB = await safetyWords(sdpB, sdpA);
    expect(fromA).toHaveLength(4);
    expect(fromA).toEqual(fromB);
    expect(await safetyWords(sdpA, 'v=0\r\na=fingerprint:sha-256 11:22:34\r\n')).not.toEqual(fromA);
    expect(await safetyWords('v=0', sdpB)).toBeNull();
  });
});
