import { useEffect, useRef, useState } from 'react';
import { IMAGE_HOST } from '../recog/match/loadMatcher';
import type { CardLookup } from './deckList';
import { DEFAULT_BACK, STREAM_H, STREAM_W } from './layout';
import type { TableSide } from './table';
import { drawPublicView } from './tableCanvas';

/** Frames a second: cards move by hand, so this is plenty and keeps the video light. */
const FPS = 15;

/**
 * The tabletop as a camera: the other player's view of `side`, drawn on a canvas, as a
 * MediaStream to send in place of a webcam. Null when `enabled` is false.
 */
export function useTableStream(enabled: boolean, side: TableSide, lookup: CardLookup | null, sleeve: string | null): MediaStream | null {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const sideRef = useRef(side);
  sideRef.current = side;
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  const sleeveImg = useRef<HTMLImageElement | null>(null);
  const images = useRef(new Map<string, HTMLImageElement>());

  useEffect(() => {
    // The sleeve, else the official card back (else, offline, the app's own drawn back).
    sleeveImg.current = null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => (sleeveImg.current = img);
    img.src = sleeve ?? DEFAULT_BACK;
  }, [sleeve]);

  useEffect(() => {
    if (!enabled) {
      setStream(null);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = STREAM_W;
    canvas.height = STREAM_H;
    const ctx = canvas.getContext('2d')!;
    // Card pictures from the API (which allows other sites to draw them), loaded once each.
    const face = (edition: string) => {
      let img = images.current.get(edition);
      if (!img) {
        const e = lookupRef.current?.byEdition.get(edition);
        if (!e) return null;
        img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = IMAGE_HOST + e.img;
        images.current.set(edition, img);
      }
      return img.complete && img.naturalWidth ? img : null;
    };
    const paint = () => drawPublicView(ctx, sideRef.current, { face, back: sleeveImg.current });
    paint();
    const s = canvas.captureStream(FPS);
    // Card text over smooth motion: when the connection is slow, drop frames, keep it sharp.
    const track = s.getVideoTracks()[0];
    if (track) track.contentHint = 'detail';
    setStream(s);
    const timer = setInterval(paint, 1000 / FPS);
    return () => {
      clearInterval(timer);
      s.getTracks().forEach((t) => t.stop());
    };
  }, [enabled]);

  return stream;
}
