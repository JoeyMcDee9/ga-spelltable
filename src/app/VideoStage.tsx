import { useEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import type { Quad } from '../recog/detect/quad';
import { containTransform, screenToVideo, videoToScreen, type CoverTransform, type Point } from '../recog/geometry';
import type { ScanOutline } from './useClickScan';

interface Props {
  stream: MediaStream | null;
  mirrored: boolean;
  showOutlines: boolean;
  outline: ScanOutline | null;
  scanning: Point | null;
  /** A click on the video, in video frame pixels. */
  onPick: (video: HTMLVideoElement, point: Point) => void;
  /** Gets the <video> element (multiplayer answers the opponent's scan requests from it). */
  videoRef?: MutableRefObject<HTMLVideoElement | null>;
}

/** The live camera, letterboxed to fit, with click-to-scan and scan feedback drawn over it. */
export function VideoStage({ stream, mirrored, showOutlines, outline, scanning, onPick, videoRef }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [frame, setFrame] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.srcObject = stream;
    if (stream) void v.play().catch(() => undefined);
  }, [stream]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const t: CoverTransform = containTransform(frame.w, frame.h, view.w, view.h, mirrored);
  const toScreen = (q: Quad) => q.map((p) => videoToScreen(p, t)).map((p) => `${p.x},${p.y}`).join(' ');

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const r = e.currentTarget.getBoundingClientRect();
    onPick(v, screenToVideo({ x: e.clientX - r.left, y: e.clientY - r.top }, t));
  };

  const scanAt = scanning && videoToScreen(scanning, t);
  return (
    <div className="stage" ref={box} onClick={onClick}>
      <video
        ref={(el) => {
          video.current = el;
          if (videoRef) videoRef.current = el;
        }}
        className={mirrored ? 'mirrored' : undefined}
        muted
        playsInline
        onLoadedMetadata={(e) => setFrame({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        onResize={(e) => setFrame({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
      />
      <svg className="overlay" width={view.w} height={view.h}>
        {showOutlines && outline && <polygon key={outline.id} className={`outline ${outline.ok ? 'ok' : 'bad'}`} points={toScreen(outline.quad)} />}
        {scanAt && <circle className="scanning" cx={scanAt.x} cy={scanAt.y} r={22} />}
      </svg>
    </div>
  );
}
