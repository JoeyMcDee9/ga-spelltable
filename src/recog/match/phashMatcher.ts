import type { RawImage } from '../detect/pipeline';
import { fingerprint, fingerprintInsideBorder, FINGERPRINT_VERSION, type Fingerprint } from './fingerprint';
import { fromHex, popcount32, rotate180, type Hash64 } from './phash';
import type { CardCandidate, CardIndexFile, Confidence, EditionMatch, IndexEntry, Matcher, MatchResult } from './types';

/** Weight of the whole-card hash relative to the art hash. */
export const FULL_WEIGHT = 0.5;
/** Editions within this distance of a card's best edition are listed with it. */
const EDITION_SLACK = 4;

/** Thresholds on the combined distance (0..96). Calibrated with scripts/eval-match.ts. */
export const THRESHOLDS = {
  /** At or below: confident if the runner-up card is clearly worse. */
  strong: 18,
  /** Runner-up must be at least this much worse for "strong". */
  margin: 6,
  /** Above: treat as no match. */
  none: 24,
};

export function confidenceFor(best: number, runnerUp: number | undefined): Confidence {
  if (best > THRESHOLDS.none) return 'none';
  if (best <= THRESHOLDS.strong && (runnerUp === undefined || runnerUp - best >= THRESHOLDS.margin)) return 'strong';
  return 'possible';
}

/** An extra reference for a printing: the fingerprint of a real scan of it (see refs/). */
export interface FingerprintRef {
  e: string;
  art: string;
  full: string;
}

/**
 * Fingerprint matcher over the card index, plus optional extra references (scans of cards,
 * matched like another image of their printing; references to printings not in the index
 * are ignored).
 */
export function createPhashMatcher(index: CardIndexFile, extra: readonly FingerprintRef[] = []): Matcher {
  if (index.algo !== FINGERPRINT_VERSION) throw new Error(`index algo ${index.algo} is not ${FINGERPRINT_VERSION}`);
  const byId = new Map(index.entries.map((e) => [e.e, e]));
  const rows: { entry: IndexEntry; art: string; full: string }[] = index.entries.map((e) => ({ entry: e, art: e.art as string, full: e.full as string }));
  for (const r of extra) {
    const entry = byId.get(r.e);
    if (entry) rows.push({ entry, art: r.art, full: r.full });
  }
  const n = rows.length;
  const art = new Uint32Array(n * 2);
  const full = new Uint32Array(n * 2);
  rows.forEach((row, i) => {
    const a = fromHex(row.art);
    const f = fromHex(row.full);
    art[2 * i] = a[0];
    art[2 * i + 1] = a[1];
    full[2 * i] = f[0];
    full[2 * i + 1] = f[1];
  });

  const score = (i: number, a: Hash64, f: Hash64) =>
    popcount32((art[2 * i] ^ a[0]) >>> 0) +
    popcount32((art[2 * i + 1] ^ a[1]) >>> 0) +
    FULL_WEIGHT * (popcount32((full[2 * i] ^ f[0]) >>> 0) + popcount32((full[2 * i + 1] ^ f[1]) >>> 0));

  return {
    algo: FINGERPRINT_VERSION,
    size: index.entries.length,
    match(card: RawImage, maxCards = 5): MatchResult {
      const t0 = performance.now();
      // Upright and upside down, each read both as a whole card and as a capture
      // cropped at the inner frame (black border invisible on a dark surface).
      const flipped = rotate180(card);
      const probes: { fp: Fingerprint; rotated: boolean }[] = [
        { fp: fingerprint(card), rotated: false },
        { fp: fingerprintInsideBorder(card), rotated: false },
        { fp: fingerprint(flipped), rotated: true },
        { fp: fingerprintInsideBorder(flipped), rotated: true },
      ];
      const dist = new Float32Array(n);
      let rotatedBest = false;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        let d = Infinity;
        let rot = false;
        for (const p of probes) {
          const s = score(i, p.fp.art, p.fp.full);
          if (s < d) {
            d = s;
            rot = p.rotated;
          }
        }
        dist[i] = d;
        if (d < best) {
          best = d;
          rotatedBest = rot;
        }
      }
      // Group editions by card (front and back faces are separate cards).
      const byCard = new Map<string, EditionMatch[]>();
      for (let i = 0; i < n; i++) {
        const e = rows[i].entry;
        const key = e.side ? `${e.c}:back` : e.c;
        let list = byCard.get(key);
        if (!list) byCard.set(key, (list = []));
        // A printing with extra references has several rows: keep its best.
        const same = i >= index.entries.length ? list.find((m) => m.entry === e) : undefined;
        if (!same) list.push({ entry: e, distance: dist[i] });
        else if (dist[i] < same.distance) same.distance = dist[i];
      }
      const cards: CardCandidate[] = [];
      for (const [cardId, list] of byCard) {
        list.sort((a, b) => a.distance - b.distance);
        const d = list[0].distance;
        cards.push({ cardId, name: list[0].entry.n, distance: d, editions: list.filter((m) => m.distance <= d + EDITION_SLACK) });
      }
      cards.sort((a, b) => a.distance - b.distance);
      const top = cards.slice(0, maxCards);
      return {
        candidates: top,
        confidence: top.length ? confidenceFor(top[0].distance, cards[1]?.distance) : 'none',
        rotated: rotatedBest,
        ms: performance.now() - t0,
      };
    },
  };
}
