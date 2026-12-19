/**
 * End-to-end encryption for signaling. Both players know the room code; the relay server
 * doesn't. From the code we derive:
 *   roomId = SHA-256("ah-room:v1:" + code)          what the server sees (it can't reverse it)
 *   key    = PBKDF2(code, "ah-signal-v1", 200k)    AES-GCM-256 key sealing every signaling message
 * So the server can't read the offers / answers / ICE candidates, nor swap in its own (which
 * would let it sit in the middle of the WebRTC encryption). The media itself is encrypted by
 * WebRTC (DTLS-SRTP), keyed by the certificates these sealed messages carry.
 */
import { compactRoomCode } from './roomCode';

export interface RoomKeys {
  roomId: string;
  key: CryptoKey;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
export const PBKDF2_ITERATIONS = 200_000;

export async function deriveRoom(code: string): Promise<RoomKeys> {
  const secret = compactRoomCode(code);
  const roomId = toHex(await crypto.subtle.digest('SHA-256', enc.encode(`ah-room:v1:${secret}`)));
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('ah-signal-v1'), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { roomId, key };
}

/** Encrypt a JSON value: base64(iv ‖ ciphertext). The room id is bound in as associated data. */
export async function seal(keys: RoomKeys, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = enc.encode(JSON.stringify(value));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(keys.roomId) }, keys.key, data));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toBase64(out);
}

/** Decrypt what seal() made; null if it was tampered with or sealed with another code. */
export async function open(keys: RoomKeys, blob: string): Promise<unknown | null> {
  try {
    const bytes = fromBase64(blob);
    if (bytes.length < 12 + 16) return null;
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(keys.roomId) },
      keys.key,
      bytes.slice(12),
    );
    return JSON.parse(dec.decode(pt));
  } catch {
    return null;
  }
}

/**
 * Safety words: both players see the same four words only if their connection uses the
 * certificates they each actually made. Built from both DTLS fingerprints in the SDP.
 */
export async function safetyWords(localSdp: string, remoteSdp: string): Promise<string[] | null> {
  const fp = (sdp: string) => /a=fingerprint:\S+ ([0-9A-Fa-f:]+)/.exec(sdp)?.[1]?.toUpperCase() ?? null;
  const a = fp(localSdp);
  const b = fp(remoteSdp);
  if (!a || !b) return null;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode([a, b].sort().join('|'))));
  return [...hash.slice(0, 4)].map((byte) => WORDS[byte & 63]);
}

const WORDS = [
  'apple', 'arrow', 'badge', 'basil', 'beach', 'bison', 'blade', 'bloom', 'brick', 'cabin', 'candle', 'cedar',
  'cliff', 'cloud', 'comet', 'coral', 'crane', 'crown', 'daisy', 'delta', 'ember', 'falcon', 'fern', 'flame',
  'forest', 'frost', 'garnet', 'glacier', 'grape', 'harbor', 'hazel', 'island', 'ivory', 'jade', 'kettle', 'lantern',
  'lemon', 'lotus', 'maple', 'meadow', 'mint', 'moon', 'nectar', 'oak', 'ocean', 'olive', 'orbit', 'pearl',
  'pepper', 'pine', 'planet', 'quartz', 'raven', 'river', 'saffron', 'shell', 'spark', 'stone', 'thistle', 'tiger',
  'tulip', 'velvet', 'willow', 'zephyr',
];

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
