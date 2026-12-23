import type { Identified, ShownCard } from '../app/useClickScan';
import type { Quad } from '../recog/detect/quad';
import type { ScanReply } from './useMatch';

/**
 * Another player's answer to "what card is here?", as a scan result for this screen (video
 * `w` × `h` pixels). Null when it says nothing useful, so the received video is scanned instead.
 */
export function identifiedFromReply(r: ScanReply | null, w: number, h: number, cardByEdition: (edition: string) => ShownCard | null): Identified | null {
  if (!r) return null;
  const pile = r.pile && { zone: r.pile.zone, cards: r.pile.cards.map((e) => (e === null ? null : cardByEdition(e))) };
  if (!r.ok) {
    if (r.reason === 'nocard' || r.reason === 'unrecognised') return { ok: false, reason: r.reason, ...(pile && { pile }) };
    return null;
  }
  const card = cardByEdition(r.edition);
  if (!card) return null;
  return {
    ok: true,
    card,
    confidence: r.confidence,
    alternatives: r.alts.map(cardByEdition).filter((c): c is ShownCard => !!c),
    quad: r.quad.map(([x, y]) => ({ x: x * w, y: y * h })) as Quad,
    ...(pile && { pile }),
  };
}
