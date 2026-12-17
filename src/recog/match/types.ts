import type { RawImage } from '../detect/pipeline';

/** One printed edition (or the back face of a flip card) in the match index. */
export interface IndexEntry {
  /** Edition UUID. */
  e: string;
  /** Card UUID (shared by all editions of a card). */
  c: string;
  /** Card name. */
  n: string;
  /** Card slug (for links). */
  slug: string;
  /** Set prefix, e.g. "DOA Alter". */
  s: string;
  /** Set name. */
  sn: string;
  /** Collector number. */
  num: string;
  /** Rarity (API code). */
  r: number;
  /** Set language, e.g. "EN". */
  lang: string;
  /** Image path on the API host, e.g. /cards/images/abc.jpg. */
  img: string;
  /** "back" for the back face of a flip card. */
  side?: 'back';
  /** Fingerprint fields; which ones depend on the index `algo`. */
  [hash: string]: unknown;
}

export interface CardIndexFile {
  version: 1;
  /** Fingerprint algorithm; selects the Matcher implementation. */
  algo: string;
  builtAt: string;
  source: string;
  count: number;
  entries: IndexEntry[];
}

export interface EditionMatch {
  entry: IndexEntry;
  distance: number;
}

export interface CardCandidate {
  cardId: string;
  name: string;
  /** Best (lowest) distance among this card's editions. */
  distance: number;
  /** AI matcher only: cosine similarity of the best edition (1 = identical). */
  similarity?: number;
  /** Editions close to the best distance, best first. */
  editions: EditionMatch[];
}

export type Confidence = 'strong' | 'possible' | 'none';

export interface MatchResult {
  candidates: CardCandidate[];
  confidence: Confidence;
  /** True if the best match was found with the scan rotated 180°. */
  rotated: boolean;
  ms: number;
  /** With AI assist on: which matcher the result comes from ('both' = they agreed). */
  decidedBy?: 'fingerprint' | 'ai' | 'both';
}

/**
 * Identifies a flattened 500x700 card image against an index. Implementations:
 * perceptual hashing now; an image-embedding model (ONNX Runtime Web) later.
 */
export interface Matcher {
  readonly algo: string;
  readonly size: number;
  match(card: RawImage, maxCards?: number): MatchResult;
}
