/**
 * Room codes: 12 Crockford base32 characters (about 60 bits), shown as XXXX-XXXX-XXXX.
 * The code is the room's secret: it names the room (hashed) and encrypts the signaling.
 * Crockford's alphabet has no I, L, O or U, and typing O / I / L is forgiven (read as 0 / 1 / 1).
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;

export function generateRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  // 256 is a multiple of 32, so taking the low 5 bits is unbiased.
  return format([...bytes].map((b) => ALPHABET[b & 31]).join(''));
}

/** "k7qf m2xd 9pra" → "K7QF-M2XD-9PRA"; null if it isn't a valid code. */
export function normalizeRoomCode(input: string): string | null {
  const compact = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (compact.length !== LENGTH || [...compact].some((c) => !ALPHABET.includes(c))) return null;
  return format(compact);
}

/** The code without dashes: what keys and room ids are derived from. */
export function compactRoomCode(code: string): string {
  return code.replace(/-/g, '');
}

function format(compact: string): string {
  return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}`;
}
