import { useCallback, useEffect, useRef, useState } from 'react';
import { getDetector } from '../recog/detect/detectorClient';
import { loadSettings } from './useSettings';
import type { Quad } from '../recog/detect/quad';
import type { Point } from '../recog/geometry';
import { getCardIndex, getMatcher } from '../recog/match/loadMatcher';
import { recognize } from '../recog/match/recognize';
import type { CardCandidate, Confidence, IndexEntry, Matcher } from '../recog/match/types';
import { loadCardMeta, type CardMeta, type CardMetaFile } from '../data/cardMeta';
import { buildCardSearch, searchCards, type SearchItem } from '../data/cardSearch';

export interface ShownCard {
  /** Card key: card id, or "<id>:back" for a flip card's back face. */
  key: string;
  /** The printing that matched best (its image is shown). */
  entry: IndexEntry;
  meta: CardMeta | null;
}

/** Which video a scan or outline belongs to (multiplayer has two). */
export type ScanTarget = 'local' | 'remote';

export interface ScanOutline {
  quad: Quad;
  ok: boolean;
  /** Changes on every scan, so the overlay can restart its fade. */
  id: number;
  target: ScanTarget;
}

export interface ScanPoint extends Point {
  target: ScanTarget;
}

/** Another player's graveyard or banishment on their virtual tabletop, top card first; null = face down. */
export interface SeenPile {
  zone: 'graveyard' | 'banishment';
  cards: (ShownCard | null)[];
}

/** What's under a point: a card (with the matched outline), or why not. */
export type Identified = (
  | { ok: true; card: ShownCard; confidence: 'strong' | 'possible'; alternatives: ShownCard[]; quad: Quad }
  | { ok: false; reason: 'nocard' | 'unrecognised'; quad?: Quad }
) & {
  /** How it was found and how long it took, e.g. "Border search · 34 ms" (local scans). */
  how?: string;
  /** The click was on a pile of a virtual tabletop: all of it, to look through. */
  pile?: SeenPile;
};

const NO_CARD = "Couldn't find a card there. Press / to search by name.";
const UNRECOGNISED = "Couldn't recognise that card. Try again with less glare, or press / to search by name.";

export interface ScanState {
  /** Loading the detector (OpenCV) and card data. */
  ready: boolean;
  loadError: string | null;
  /** Where a scan is running (frame pixels of its target video). */
  scanning: ScanPoint | null;
  current: ShownCard | null;
  confidence: Confidence | null;
  /** Other likely cards when the match wasn't confident ("Did you mean…"). */
  alternatives: ShownCard[];
  outline: ScanOutline | null;
  history: ShownCard[];
  message: string | null;
  /** How the last scan found its card ("Border search · 34 ms"), for comparing methods. */
  lastScan: string | null;
  /** The pile the last click was on (another player's virtual tabletop), until the next click. */
  pile: SeenPile | null;
}

const HISTORY = 8;
const keyOf = (e: IndexEntry) => (e.side ? `${e.c}:back` : e.c);

export function useClickScan() {
  const [state, setState] = useState<ScanState>({
    ready: false,
    loadError: null,
    scanning: null,
    current: null,
    confidence: null,
    alternatives: [],
    outline: null,
    history: [],
    message: null,
    lastScan: null,
    pile: null,
  });
  const matcher = useRef<Matcher | null>(null);
  const meta = useRef<CardMetaFile | null>(null);
  const searchItems = useRef<SearchItem[]>([]);
  const byEdition = useRef(new Map<string, IndexEntry>());
  const championItems = useRef<SearchItem[]>([]);
  const busy = useRef(false);
  const outlineId = useRef(0);

  useEffect(() => {
    Promise.all([getDetector().ready, getMatcher(), loadCardMeta(), getCardIndex()])
      .then(([, m, md, index]) => {
        matcher.current = m;
        meta.current = md;
        searchItems.current = buildCardSearch(index.entries);
        byEdition.current = new Map(index.entries.map((e) => [e.e, e]));
        championItems.current = searchItems.current
          .filter((i) => md.cards[i.key]?.ty.includes('CHAMPION'))
          .sort((a, b) => a.norm.localeCompare(b.norm));
        setState((s) => ({ ...s, ready: true }));
      })
      .catch((err: Error) => setState((s) => ({ ...s, loadError: err.message })));
  }, []);

  const toShown = (entry: IndexEntry): ShownCard => ({ key: keyOf(entry), entry, meta: meta.current?.cards[keyOf(entry)] ?? null });

  /** Cards whose name matches `query` (for looking a card up when a scan can't find it). */
  const search = useCallback((query: string): ShownCard[] => searchCards(searchItems.current, query).map((i) => toShown(i.entry)), []);
  /** Champions whose name matches `query`; an empty query lists them all, A–Z. */
  const searchChampions = useCallback(
    (query: string): ShownCard[] =>
      (query.trim() ? searchCards(championItems.current, query, 50) : championItems.current).map((i) => toShown(i.entry)),
    [],
  );
  const fromCandidate = (c: CardCandidate) => toShown(c.editions[0].entry);

  /**
   * Show a card without scanning: from history, or a "Did you mean…" pick (`correction`),
   * which also takes the wrongly matched card out of the history.
   */
  const show = useCallback((card: ShownCard, correction = false) => {
    setState((s) => {
      const wrong = correction ? s.current?.key : undefined;
      return {
        ...s,
        current: card,
        confidence: 'strong',
        alternatives: [],
        history: [card, ...s.history.filter((h) => h.key !== card.key && h.key !== wrong)].slice(0, HISTORY),
        message: null,
      };
    });
  }, []);

  /** A card by edition id (from our own index only). */
  const cardByEdition = useCallback((edition: string): ShownCard | null => {
    const e = byEdition.current.get(edition);
    return e ? toShown(e) : null;
  }, []);
  /** A card by card key ("<id>" or "<id>:back"), shown with its search printing. */
  const cardByKey = useCallback((key: string): ShownCard | null => {
    const item = searchItems.current.find((i) => i.key === key);
    return item ? toShown(item.entry) : null;
  }, []);

  /** What card is under `point` (frame pixels) in a video's current frame. No state changes. */
  const identify = useCallback(async (video: HTMLVideoElement, point: Point): Promise<Identified> => {
    if (!matcher.current) throw new Error('Card recognition is still loading.');
    const t0 = performance.now();
    const wanted = loadSettings().detection;
    let res = await getDetector().locate(await createImageBitmap(video), point, wanted);
    let rec = recognize(matcher.current, res.quads, res.images);
    const borderFound = res.method === 'border';
    // The border search can land on the wrong shape (a card printed without a black border,
    // glare on a sleeve): unless it named the card with confidence, look again the classic
    // way and keep the more certain answer.
    if (res.method === 'border' && rec?.result.confidence !== 'strong') {
      const res2 = await getDetector().locate(await createImageBitmap(video), point, 'classic');
      const rec2 = recognize(matcher.current, res2.quads, res2.images);
      if (moreCertain(rec2, rec)) {
        res = res2;
        rec = rec2;
      }
    }
    const ms = Math.round(performance.now() - t0);
    const how =
      res.method === 'border'
        ? `Border search · ${ms} ms`
        : wanted !== 'border'
          ? `Classic · ${ms} ms`
          : borderFound
            ? `Classic (more certain than the border search) · ${ms} ms`
            : `Classic (the border search found nothing) · ${ms} ms`;
    if (!rec) return { ok: false, reason: 'nocard', how };
    const { candidates, confidence } = rec.result;
    if (confidence === 'none' || !candidates.length) return { ok: false, reason: 'unrecognised', quad: rec.quad, how };
    return {
      ok: true,
      card: fromCandidate(candidates[0]),
      confidence,
      alternatives: confidence === 'possible' ? candidates.slice(1, 4).map(fromCandidate) : [],
      quad: rec.quad,
      how,
    };
  }, []);

  /** Show what a scan found (or say why it didn't), with its outline on the target video. */
  const present = useCallback((result: Identified, target: ScanTarget) => {
    const id = ++outlineId.current;
    setState((s) => {
      const pile = result.pile ?? null;
      if (!result.ok) {
        return {
          ...s,
          scanning: null,
          outline: result.quad ? { quad: result.quad, ok: false, id, target } : null,
          // A pile whose top card is face down: no card to name, but the pile can be looked through.
          message: pile ? null : result.reason === 'nocard' ? NO_CARD : UNRECOGNISED,
          lastScan: result.how ?? null,
          pile,
        };
      }
      const card = result.card;
      return {
        ...s,
        scanning: null,
        current: card,
        confidence: result.confidence,
        alternatives: result.alternatives,
        outline: { quad: result.quad, ok: true, id, target },
        history: [card, ...s.history.filter((h) => h.key !== card.key)].slice(0, HISTORY),
        message: null,
        lastScan: result.how ?? null,
        pile,
      };
    });
  }, []);

  /**
   * Identify and show the card under `point` (video frame pixels). `viaPeer` (multiplayer, the
   * opponent's video) asks the opponent's app first, which looks at its full-quality camera;
   * if it returns nothing, the received video is scanned here instead.
   */
  const scan = useCallback(
    async (video: HTMLVideoElement, point: Point, target: ScanTarget = 'local', viaPeer?: () => Promise<Identified | null>) => {
      if (busy.current || !matcher.current) return;
      if (point.x < 0 || point.y < 0 || point.x > video.videoWidth || point.y > video.videoHeight) return;
      busy.current = true;
      setState((s) => ({ ...s, scanning: { ...point, target }, message: null }));
      try {
        const remote = viaPeer ? await viaPeer() : null;
        present(remote ?? (await identify(video, point)), target);
      } catch (err) {
        setState((s) => ({ ...s, scanning: null, message: `Scan failed: ${(err as Error).message}` }));
      } finally {
        busy.current = false;
      }
    },
    [identify, present],
  );

  const dismissMessage = useCallback(() => setState((s) => ({ ...s, message: null })), []);
  const clear = useCallback(() => setState((s) => ({ ...s, current: null, alternatives: [], outline: null, confidence: null, pile: null })), []);

  return { state, scan, identify, show, search, searchChampions, cardByEdition, cardByKey, clear, dismissMessage };
}

const RANK = { strong: 2, possible: 1, none: 0 } as const;
/** Is recognition `a` more certain than `b`? */
function moreCertain(a: ReturnType<typeof recognize>, b: ReturnType<typeof recognize>): boolean {
  return RANK[a?.result.confidence ?? 'none'] > RANK[b?.result.confidence ?? 'none'];
}
