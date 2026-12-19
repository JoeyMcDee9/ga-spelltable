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
  /** Right-click on the video (multiplayer pointing), in video frame pixels. */
  onPoint?: (video: HTMLVideoElement, point: Point) => void;
  /** Markers to draw, at x, y = 0..1 of the video frame. */
  markers?: StageMarker[];
}

export interface StageMarker {
  id: number;
  x: number;
  y: number;
  label: string;
  /** CSS class for colour (e.g. 'p1' / 'p2'). */
  tone: string;
}

/** The live camera, letterboxed to fit, with click-to-scan and scan feedback drawn over it. */
export function VideoStage({ stream, mirrored, showOutlines, outline, scanning, onPick, videoRef, onPoint, markers }: Props) {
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

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!onPoint) return;
    e.preventDefault();
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const r = e.currentTarget.getBoundingClientRect();
    const p = screenToVideo({ x: e.clientX - r.left, y: e.clientY - r.top }, t);
    if (p.x < 0 || p.y < 0 || p.x > v.videoWidth || p.y > v.videoHeight) return; // on the letterbox
    onPoint(v, p);
  };

  const scanAt = scanning && videoToScreen(scanning, t);
  return (
    <div className="stage" ref={box} onClick={onClick} onContextMenu={onContextMenu}>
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
        {frame.w > 0 &&
          markers?.map((m) => {
            const at = videoToScreen({ x: m.x * frame.w, y: m.y * frame.h }, t);
            return (
              <g key={m.id} className={`ping ${m.tone}`} transform={`translate(${at.x} ${at.y})`}>
                <circle className="ping-wave" r={10} />
                <circle className="ping-wave late" r={10} />
                <circle className="ping-ring" r={15} />
                <circle className="ping-dot" r={6} />
                <text className="ping-label" y={-23} textAnchor="middle">
                  {m.label}
                </text>
              </g>
            );
          })}
      </svg>
    </div>
  );
}
