import { useCallback, useEffect, useRef, useState } from 'react';
import { getDetector } from '../recog/detect/detectorClient';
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

export interface ScanOutline {
  quad: Quad;
  ok: boolean;
  /** Changes on every scan, so the overlay can restart its fade. */
  id: number;
}

export interface ScanState {
  /** Loading the detector (OpenCV) and card data. */
  ready: boolean;
  loadError: string | null;
  /** Where a scan is running (frame pixels). */
  scanning: Point | null;
  current: ShownCard | null;
  confidence: Confidence | null;
  /** Other likely cards when the match wasn't confident ("Did you mean…"). */
  alternatives: ShownCard[];
  outline: ScanOutline | null;
  history: ShownCard[];
  message: string | null;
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
  });
  const matcher = useRef<Matcher | null>(null);
  const meta = useRef<CardMetaFile | null>(null);
  const searchItems = useRef<SearchItem[]>([]);
  const championItems = useRef<SearchItem[]>([]);
  const busy = useRef(false);
  const outlineId = useRef(0);

  useEffect(() => {
    Promise.all([getDetector().ready, getMatcher(), loadCardMeta(), getCardIndex()])
      .then(([, m, md, index]) => {
        matcher.current = m;
        meta.current = md;
        searchItems.current = buildCardSearch(index.entries);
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

  /** Identify the card under `point` (video frame pixels) in the video's current frame. */
  const scan = useCallback(async (video: HTMLVideoElement, point: Point) => {
    if (busy.current || !matcher.current) return;
    if (point.x < 0 || point.y < 0 || point.x > video.videoWidth || point.y > video.videoHeight) return;
    busy.current = true;
    setState((s) => ({ ...s, scanning: point, message: null }));
    try {
      const frame = await createImageBitmap(video);
      const { quads, images } = await getDetector().locate(frame, point);
      const rec = recognize(matcher.current, quads, images);
      const id = ++outlineId.current;
      if (!rec) {
        setState((s) => ({ ...s, scanning: null, outline: null, message: "Couldn't find a card there. Press / to search by name." }));
        return;
      }
      const { candidates, confidence } = rec.result;
      if (confidence === 'none' || !candidates.length) {
        setState((s) => ({ ...s, scanning: null, outline: { quad: rec.quad, ok: false, id }, message: "Couldn't recognise that card. Try again with less glare, or press / to search by name." }));
        return;
      }
      const card = fromCandidate(candidates[0]);
      setState((s) => ({
        ...s,
        scanning: null,
        current: card,
        confidence,
        alternatives: confidence === 'possible' ? candidates.slice(1, 4).map(fromCandidate) : [],
        outline: { quad: rec.quad, ok: true, id },
        history: [card, ...s.history.filter((h) => h.key !== card.key)].slice(0, HISTORY),
        message: null,
      }));
    } catch (err) {
      setState((s) => ({ ...s, scanning: null, message: `Scan failed: ${(err as Error).message}` }));
    } finally {
      busy.current = false;
    }
  }, []);

  const dismissMessage = useCallback(() => setState((s) => ({ ...s, message: null })), []);
  const clear = useCallback(() => setState((s) => ({ ...s, current: null, alternatives: [], outline: null, confidence: null })), []);

  return { state, scan, show, search, searchChampions, clear, dismissMessage };
}
